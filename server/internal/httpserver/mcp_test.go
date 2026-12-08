package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// rpc posts one JSON-RPC request to /mcp with the agent token and returns the decoded response.
func (a *apiTeam) rpc(method string, params any) map[string]any {
	a.t.Helper()
	server := httptest.NewServer(a.handler)
	defer server.Close()
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		a.t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, server.URL+"/mcp", bytes.NewReader(body))
	if err != nil {
		a.t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+a.agent)
	request.Header.Set("Content-Type", "application/json")
	response, err := server.Client().Do(request)
	if err != nil {
		a.t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		a.t.Fatalf("%s: status %d", method, response.StatusCode)
	}

	var result map[string]any
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		a.t.Fatal(err)
	}
	if result["error"] != nil {
		a.t.Fatalf("%s: %v", method, result["error"])
	}
	return result["result"].(map[string]any)
}

// tool calls an MCP tool and returns its text output and whether it reported an error.
func (a *apiTeam) tool(name string, args map[string]any) (string, bool) {
	a.t.Helper()
	result := a.rpc("tools/call", map[string]any{"name": name, "arguments": args})
	content := result["content"].([]any)[0].(map[string]any)
	return content["text"].(string), result["isError"].(bool)
}

// mustTool calls a tool that must succeed and decodes its output into dst when given.
func (a *apiTeam) mustTool(name string, args map[string]any, dst any) {
	a.t.Helper()
	text, failed := a.tool(name, args)
	if failed {
		a.t.Fatalf("%s failed: %s", name, text)
	}
	var output any
	if err := json.Unmarshal([]byte(text), &output); err != nil {
		a.t.Fatal(err)
	}
	assertNoReviewCommitFields(a.t, output)
	if dst != nil {
		if err := json.Unmarshal([]byte(text), dst); err != nil {
			a.t.Fatalf("%s output %q: %v", name, text, err)
		}
	}
}

func TestMCPHandshakeAndToolList(t *testing.T) {
	a := newAPITeam(t)

	initialized := a.rpc("initialize", map[string]any{
		"protocolVersion": "2025-06-18", "capabilities": map[string]any{}, "clientInfo": map[string]any{"name": "test", "version": "1"},
	})
	if initialized["protocolVersion"] != "2025-06-18" || initialized["instructions"] == "" {
		t.Fatalf("initialize %+v", initialized)
	}
	if fallback := a.rpc("initialize", map[string]any{"protocolVersion": "1999-01-01"}); fallback["protocolVersion"] != "2025-11-25" {
		t.Errorf("unknown version answered with %v", fallback["protocolVersion"])
	}

	notification := a.request(http.MethodPost, "/mcp", a.agent, map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized"})
	wantStatus(t, notification, http.StatusAccepted)

	tools := a.rpc("tools/list", map[string]any{})["tools"].([]any)
	var names []string
	for _, entry := range tools {
		tool := entry.(map[string]any)
		assertNoReviewCommitFields(t, tool["inputSchema"].(map[string]any)["properties"])
		if tool["description"] == "" || tool["inputSchema"].(map[string]any)["type"] != "object" {
			t.Errorf("tool %v lacks a description or schema", tool["name"])
		}
		names = append(names, tool["name"].(string))
	}
	want := "get_issue_for_branch,get_issue,get_plan,update_plan_checklist,start_review_round,add_finding," +
		"finish_review_round,list_open_findings,set_finding_status,mark_duplicate,add_comment,list_comments,post_fix_summary,create_issue,list_projects,list_issues,update_plan,list_subissues,create_subissue,update_subissue,get_review_round,get_finding,list_review_rounds,list_labels,create_label,update_label,set_labels,list_attachments,get_attachment," +
		"update_issue,list_my_issues,add_findings,submit_review,list_pull_request_threads"
	if strings.Join(names, ",") != want {
		t.Fatalf("tools %v", names)
	}
}

func TestMCPRefusesSessionsAndOtherMethods(t *testing.T) {
	a := newAPITeam(t)

	wantStatus(t, a.request(http.MethodPost, "/mcp", a.member, map[string]any{"jsonrpc": "2.0", "id": 1, "method": "ping"}), http.StatusForbidden)
	wantStatus(t, a.request(http.MethodPost, "/mcp", "", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "ping"}), http.StatusUnauthorized)
	wantStatus(t, a.request(http.MethodGet, "/mcp", a.agent, nil), http.StatusMethodNotAllowed)

	response := a.request(http.MethodPost, "/mcp", a.agent, map[string]any{"jsonrpc": "2.0", "id": 2, "method": "resources/list"})
	var body struct {
		Error struct {
			Code int `json:"code"`
		} `json:"error"`
	}
	decode(t, response, &body)
	if body.Error.Code != -32601 {
		t.Fatalf("unknown method answered %+v, want JSON-RPC's method not found", body)
	}

	request := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":3,"method":"ping"}`))
	request.Header.Set("Authorization", "Bearer "+a.agent)
	request.Header.Set("MCP-Protocol-Version", "1999-01-01")
	recorder := httptest.NewRecorder()
	a.handler.ServeHTTP(recorder, request)
	wantStatus(t, recorder, http.StatusBadRequest)
}

func TestMCPToolsRunTheReviewLoopAsTheAgent(t *testing.T) {
	a := newAPITeam(t)
	a.project()
	a.call(http.MethodPost, "/api/projects/WP/labels", a.member, map[string]string{"name": "backend"}, http.StatusCreated, nil)

	// Find the issue and work through its plan.
	var issue issueOutputForTest
	a.mustTool("get_issue_for_branch", map[string]any{"branch": "feat/wp-1-meta"}, &issue)
	if issue.Key != "WP-1" || issue.URL != origin+"/wp-agent/issues/WP-1" || issue.Checklist != "0 of 2 items done" {
		t.Fatalf("issue for branch %+v", issue)
	}
	a.mustTool("get_issue", map[string]any{"issue_key": "wp-1"}, &issue)

	var plan struct {
		Plan      string `json:"plan"`
		Checklist []struct {
			Index int `json:"index"`
		} `json:"checklist"`
	}
	a.mustTool("get_plan", map[string]any{"issue_key": "WP-1"}, &plan)
	if len(plan.Checklist) != 2 {
		t.Fatalf("plan %+v", plan)
	}
	a.mustTool("update_plan_checklist", map[string]any{"issue_key": "WP-1", "items": []map[string]any{{"index": 0, "checked": true, "text": "Migration"}}}, nil)
	if text, failed := a.tool("update_plan_checklist", map[string]any{"issue_key": "WP-1", "items": []map[string]any{{"index": 0, "checked": true, "text": "Store"}}}); !failed || !strings.Contains(text, "it is item 1 now") {
		t.Fatalf("a tick on the wrong item answered %q", text)
	}

	// Review it.
	var round struct {
		Round int    `json:"round"`
		URL   string `json:"url"`
	}
	a.mustTool("start_review_round", map[string]any{"issue_key": "WP-1"}, &round)
	if round.Round != 1 || round.URL != origin+"/wp-agent/issues/WP-1/reviews/1" {
		t.Fatalf("round %+v", round)
	}
	var finding struct {
		Finding string             `json:"finding"`
		FoundBy actorOutputForTest `json:"found_by"`
	}
	a.mustTool("add_finding", map[string]any{
		"issue_key": "WP-1", "severity": "blocking", "title": "Race", "problem": "P", "fix": "F", "file_path": "a.go", "line": 4,
	}, &finding)
	if finding.Finding != "R1" || finding.FoundBy != (actorOutputForTest{Name: "Claude Code", Kind: "agent", Owner: "Max Member"}) {
		t.Fatalf("finding %+v", finding)
	}
	a.mustTool("add_comment", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "body": "Seen in CI."}, nil)
	a.mustTool("finish_review_round", map[string]any{"issue_key": "WP-1", "summary": "One blocking finding."}, nil)

	// The agent cannot decide; once the person decides fix, it fixes and reports.
	if text, failed := a.tool("set_finding_status", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "status": "fix"}); !failed || !strings.Contains(text, "only a person") {
		t.Fatalf("agent decision answered %q", text)
	}
	a.call(http.MethodPost, "/api/issues/WP-1/reviews/1/findings/R1/status", a.member, map[string]string{"status": "fix"}, http.StatusOK, nil)
	a.call(http.MethodPost, "/api/issues/WP-1/reviews/1/findings/R1/comments", a.member, map[string]string{"body": "Fix it in the job, not the handler."}, http.StatusCreated, nil)

	// The agent reads how the person wants it fixed, with the finding and on its own.
	var open struct {
		Findings []struct {
			Status   string                 `json:"status"`
			Comments []commentOutputForTest `json:"comments"`
		} `json:"findings"`
	}
	a.mustTool("list_open_findings", map[string]any{"issue_key": "WP-1", "statuses": []string{"fix"}}, &open)
	if len(open.Findings) != 1 || len(open.Findings[0].Comments) != 2 || open.Findings[0].Comments[1].Body != "Fix it in the job, not the handler." {
		t.Fatalf("findings to fix %+v", open)
	}
	var thread struct {
		About    string                 `json:"about"`
		Comments []commentOutputForTest `json:"comments"`
	}
	a.mustTool("list_comments", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1"}, &thread)
	if thread.About != "WP-1 round 1 R1" || len(thread.Comments) != 2 || thread.Comments[1].Author != (actorOutputForTest{Name: "Max Member", Kind: "human"}) {
		t.Fatalf("finding thread %+v", thread)
	}
	personComment := thread.Comments[1]
	a.mustTool("add_comment", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "parent_comment_id": personComment.ID, "body": "Will do."}, nil)
	a.mustTool("list_comments", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1"}, &thread)
	if reply := thread.Comments[2]; reply.ReplyTo != personComment.ID || reply.Author != (actorOutputForTest{Name: "Claude Code", Kind: "agent", Owner: "Max Member"}) {
		t.Fatalf("reply %+v", reply)
	}
	a.mustTool("list_comments", map[string]any{"issue_key": "WP-1"}, &thread)
	if thread.About != "WP-1" || len(thread.Comments) != 0 {
		t.Fatalf("issue thread %+v", thread)
	}
	a.mustTool("post_fix_summary", map[string]any{
		"issue_key": "WP-1", "summary": "Sent both from one job.", "findings": []map[string]any{{"round": 1, "finding": "R1"}},
	}, nil)
	a.mustTool("set_finding_status", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "status": "verified"}, nil)

	var followUp issueOutputForTest
	a.mustTool("create_issue", map[string]any{"project_key": "WP", "title": "Follow-up", "status": "backlog", "parent_issue_key": "WP-1", "labels": []string{"Backend"}}, &followUp)
	if followUp.Key != "WP-2" {
		t.Fatalf("created %+v", followUp)
	}

	// Every tool write was recorded as the agent.
	agent := a.agentActor()
	events, err := a.store.ListEvents(context.Background(), store.EventFilter{ActorID: agent.ID, ProjectEventsOnly: true, Limit: 200})
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, event := range events {
		kinds = append(kinds, event.Kind)
	}
	want := "issue.created,issue.checklist_changed,review_round.started,finding.added,comment.added,review_round.finished," +
		"comment.added,finding.status_changed,comment.added,finding.status_changed,issue.created"
	if strings.Join(kinds, ",") != want {
		t.Fatalf("agent events %v", kinds)
	}
}

func TestMCPWorkflowToolsRecordTheAgent(t *testing.T) {
	a := newAPITeam(t)
	created := a.project()

	// The person's issue is found through the agent's token, moved, and reviewed in single calls.
	agent := a.agentActor()
	if _, err := a.store.UpdateIssue(context.Background(), store.Caller{ActorID: agent.OwnerActorID}, created.ID, store.IssueUpdate{AssigneeActorID: store.Change(agent.OwnerActorID)}); err != nil {
		t.Fatal(err)
	}
	var mine struct {
		Issues []struct {
			Key string `json:"key"`
		} `json:"issues"`
	}
	a.mustTool("list_my_issues", map[string]any{}, &mine)
	if len(mine.Issues) != 1 || mine.Issues[0].Key != "WP-1" {
		t.Fatalf("my issues %+v", mine)
	}

	a.mustTool("update_issue", map[string]any{"issue_key": "WP-1", "status": "in_progress", "idempotency_key": "start-work"}, nil)
	var review struct {
		Round struct {
			Round int `json:"round"`
		} `json:"round"`
		Findings []string `json:"findings"`
	}
	args := map[string]any{
		"issue_key": "WP-1", "summary": "Two problems.", "idempotency_key": "whole-review",
		"findings": []map[string]any{
			{"severity": "blocking", "title": "Race", "problem": "P", "fix": "F", "file_path": "a.go", "line": 4},
			{"severity": "nit", "title": "Name", "problem": "P", "fix": "F"},
		},
	}
	a.mustTool("submit_review", args, &review)
	if review.Round.Round != 1 || strings.Join(review.Findings, ",") != "R1,R2" {
		t.Fatalf("review %+v", review)
	}
	a.mustTool("submit_review", args, &review)
	if review.Round.Round != 1 {
		t.Fatalf("a retried review answered %+v", review)
	}

	var issue struct {
		OpenFindings []struct {
			Finding string `json:"finding"`
		} `json:"open_findings"`
		Plan      string `json:"plan"`
		Checklist string `json:"checklist"`
	}
	a.mustTool("get_issue", map[string]any{"issue_key": "WP-1", "include": []string{"plan", "findings"}}, &issue)
	if len(issue.OpenFindings) != 2 || !strings.Contains(issue.Plan, "Migration") || issue.Checklist != "0 of 2 items done" {
		t.Fatalf("issue with sections %+v", issue)
	}

	events, err := a.store.ListEvents(context.Background(), store.EventFilter{ActorID: agent.ID, ProjectEventsOnly: true, Limit: 200})
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, event := range events {
		kinds = append(kinds, event.Kind)
	}
	if got, want := strings.Join(kinds, ","), "issue.created,issue.status_changed,review_round.started,finding.added,finding.added,review_round.finished"; got != want {
		t.Fatalf("agent events %s, want %s", got, want)
	}
}

func TestMCPMarksAFindingAsADuplicate(t *testing.T) {
	a := newAPITeam(t)
	a.project()

	addFinding := func(title string) {
		a.mustTool("add_finding", map[string]any{"issue_key": "WP-1", "severity": "should_fix", "title": title, "problem": "P", "fix": "F"}, nil)
	}
	a.mustTool("start_review_round", map[string]any{"issue_key": "WP-1"}, nil)
	addFinding("Race between replicas")
	a.mustTool("finish_review_round", map[string]any{"issue_key": "WP-1", "summary": "One finding."}, nil)
	a.mustTool("start_review_round", map[string]any{"issue_key": "WP-1"}, nil)
	addFinding("Two workers send the same reply")

	var marked struct {
		Finding     string `json:"finding"`
		DuplicateOf string `json:"duplicate_of"`
	}
	a.mustTool("mark_duplicate", map[string]any{"issue_key": "WP-1", "round": 2, "finding": "R1", "duplicate_of_round": 1, "duplicate_of_finding": "R1"}, &marked)
	if marked.Finding != "R1" || marked.DuplicateOf != "round 1 R1" {
		t.Fatalf("marked %+v", marked)
	}

	var open struct {
		Findings []struct {
			Round int `json:"round"`
		} `json:"findings"`
	}
	a.mustTool("list_open_findings", map[string]any{"issue_key": "WP-1"}, &open)
	if len(open.Findings) != 1 || open.Findings[0].Round != 1 {
		t.Fatalf("open findings with a duplicate %+v", open)
	}

	// The original cannot itself become a duplicate, so duplicates never chain.
	if text, failed := a.tool("mark_duplicate", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "duplicate_of_round": 2, "duplicate_of_finding": "R1"}); !failed {
		t.Fatalf("chained duplicate answered %q", text)
	}

	marked.DuplicateOf = ""
	a.mustTool("mark_duplicate", map[string]any{"issue_key": "WP-1", "round": 2, "finding": "R1", "clear": true}, &marked)
	a.mustTool("list_open_findings", map[string]any{"issue_key": "WP-1"}, &open)
	if marked.DuplicateOf != "" || len(open.Findings) != 2 {
		t.Fatalf("after clearing: %+v, open %+v", marked, open)
	}

	for _, attempt := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"issue_key": "WP-1", "round": 2, "finding": "R1"}, "duplicate_of_finding and duplicate_of_round are required"},
		{map[string]any{"issue_key": "WP-1", "round": 2, "finding": "R1", "clear": true, "duplicate_of_round": 1}, "clear cannot be given"},
		{map[string]any{"issue_key": "WP-1", "round": 2, "finding": "R1", "duplicate_of_round": 1, "duplicate_of_finding": "R9"}, "no finding R9"},
	} {
		if text, failed := a.tool("mark_duplicate", attempt.args); !failed || !strings.Contains(text, attempt.want) {
			t.Errorf("mark_duplicate(%v) = %q, want %q", attempt.args, text, attempt.want)
		}
	}
}

func TestMCPToolErrorsNameTheArgument(t *testing.T) {
	a := newAPITeam(t)
	a.project()

	for _, attempt := range []struct {
		tool string
		args map[string]any
		want string
	}{
		{"get_issue", map[string]any{}, "issue_key is required"},
		{"get_issue", map[string]any{"issue_key": "WP-1", "extra": true}, "extra is not an argument"},
		{"get_issue", map[string]any{"issue_key": 5}, "issue_key must be text"},
		{"add_finding", map[string]any{"issue_key": "WP-1", "severity": "nit", "title": "T", "problem": "P", "fix": "F"}, "no review round in progress"},
		{"start_review_round", map[string]any{"issue_key": "WP-1", "to_commit": "abc1234"}, "to_commit is not an argument"},
		{"start_review_round", map[string]any{"issue_key": "WP-1", "from_commit": "abc1234"}, "from_commit is not an argument"},
		{"start_review_round", map[string]any{"issue_key": "WP-1", "includes_uncommitted": true}, "includes_uncommitted is not an argument"},
		{"add_finding", map[string]any{"issue_key": "WP-1", "severity": "nit", "title": "T", "problem": "P", "fix": "F", "commit_sha": "abc1234"}, "commit_sha is not an argument"},
		{"set_finding_status", map[string]any{"issue_key": "WP-1", "round": 1, "finding": "R1", "status": "fixed", "fixed_in_commit": "abc1234"}, "fixed_in_commit is not an argument"},
		{"post_fix_summary", map[string]any{"issue_key": "WP-1", "summary": "S", "findings": []any{}, "commit": "abc1234"}, "commit is not an argument"},
		{"set_finding_status", map[string]any{"issue_key": "WP-1", "finding": "R1", "status": "fixed"}, "round is required"},
		{"create_issue", map[string]any{"project_key": "WP", "title": "T", "status": "someday"}, "status must be"},
		{"get_issue", map[string]any{"issue_key": "WP-99"}, "there is no issue WP-99"},
		{"create_issue", map[string]any{"project_key": "WP", "title": "T", "status": "backlog", "parent_issue_key": "WP-99"}, "parent_issue_key must be an issue of project WP"},
		{"create_issue", map[string]any{"project_key": "WP", "title": "T", "status": "backlog", "parent_issue_key": "not a key"}, "parent_issue_key must be an issue of project WP"},
		{"list_comments", map[string]any{"issue_key": "WP-1", "finding": "R1"}, "round is required with finding"},
	} {
		text, failed := a.tool(attempt.tool, attempt.args)
		if !failed || !strings.Contains(text, attempt.want) {
			t.Errorf("%s(%v) = %q (error %v), want %q", attempt.tool, attempt.args, text, failed, attempt.want)
		}
	}
}

type actorOutputForTest struct {
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Owner string `json:"owner"`
}

type commentOutputForTest struct {
	ID      string             `json:"id"`
	Author  actorOutputForTest `json:"author"`
	ReplyTo string             `json:"reply_to"`
	Body    string             `json:"body"`
}

type issueOutputForTest struct {
	Key       string `json:"key"`
	URL       string `json:"url"`
	Checklist string `json:"checklist"`
}

// agentActor returns the member's Claude Code agent.
func (a *apiTeam) agentActor() store.Actor {
	a.t.Helper()
	actors, err := a.store.ListActors(context.Background())
	if err != nil {
		a.t.Fatal(err)
	}
	for _, actor := range actors {
		if actor.Kind == store.ActorAgent {
			return actor
		}
	}
	a.t.Fatal("no agent")
	return store.Actor{}
}
