package store

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

const reviewHeadSHA = "0123456789abcdef0123456789abcdef01234567"

// reviewedPull links a repository to project WP and stores pull request 100 with a full head SHA.
func (tm *team) reviewedPull(t *testing.T) (Project, GitHubPullRequest) {
	t.Helper()
	repo := ghRepo(10, "app")
	project := tm.linkedRepo(t, "WP", repo)
	input := ghPull(repo, 100, 1, "feat/wp-1-review")
	input.HeadSHA = reviewHeadSHA

	change := got(tm.store.ApplyGitHubPullRequest(tm.ctx, "d1", input, GitHubAction{Name: "opened", Sender: "octocat"})).must(t)
	return project, change.PullRequest
}

func TestGetGitHubPullRequestForProjectChecksTheProject(t *testing.T) {
	tm := newTeam(t)
	_, pr := tm.reviewedPull(t)
	tm.project(t, "OT")

	found := got(tm.store.GetGitHubPullRequestForProject(tm.ctx, "wp", pr.ID)).must(t)
	if found.ID != pr.ID || found.HeadSHA != reviewHeadSHA || found.Reviews == nil {
		t.Fatalf("pull request = %+v", found)
	}

	_, err := tm.store.GetGitHubPullRequestForProject(tm.ctx, "OT", pr.ID)
	wantErr(t, err, ErrNotFound)
	_, err = tm.store.GetGitHubPullRequestForProject(tm.ctx, "WP", 999)
	wantErr(t, err, ErrNotFound)
	_, err = tm.store.GetGitHubPullRequestForProject(tm.ctx, "NOPE", pr.ID)
	wantErr(t, err, ErrNotFound)
}

func TestViewedFilesRoundTripPerPerson(t *testing.T) {
	tm := newTeam(t)
	_, pr := tm.reviewedPull(t)

	files := []GitHubViewedFileInput{{Path: "src/a.go", FileSHA: "blob-a"}, {Path: "src/b.go", FileSHA: "blob-b"}, {Path: "src/a.go", FileSHA: "blob-a"}}
	saved := got(tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", pr.ID, files, true)).must(t)
	if len(saved) != 2 || saved[0].Path != "src/a.go" || saved[0].FileSHA != "blob-a" || saved[0].HeadSHA != reviewHeadSHA || saved[0].ViewedAt.IsZero() {
		t.Fatalf("viewed files = %+v", saved)
	}

	// Another person's list is separate.
	if other := got(tm.store.ListGitHubPullRequestViewedFiles(tm.ctx, pr.ID, tm.owner.ActorID)).must(t); len(other) != 0 {
		t.Fatalf("owner's viewed files = %+v", other)
	}

	// Marking a file again replaces its SHA; unmarking removes only the named file.
	saved = got(tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", pr.ID, []GitHubViewedFileInput{{Path: "src/a.go", FileSHA: "blob-a2"}}, true)).must(t)
	if len(saved) != 2 || saved[0].FileSHA != "blob-a2" {
		t.Fatalf("after update = %+v", saved)
	}
	saved = got(tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", pr.ID, []GitHubViewedFileInput{{Path: "src/a.go"}}, false)).must(t)
	if len(saved) != 1 || saved[0].Path != "src/b.go" {
		t.Fatalf("after unview = %+v", saved)
	}

	var kinds []string
	rows, err := tm.store.db.QueryContext(tm.ctx, `SELECT kind FROM events WHERE target_type = 'pull_request' AND target_id = '100' AND kind LIKE '%viewed' ORDER BY sequence`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var kind string
		if err := rows.Scan(&kind); err != nil {
			t.Fatal(err)
		}
		kinds = append(kinds, kind)
	}
	want := []string{"github.pull_request.files_viewed", "github.pull_request.files_viewed", "github.pull_request.files_unviewed"}
	if !slices.Equal(kinds, want) {
		t.Fatalf("recorded events = %v, want %v", kinds, want)
	}
}

func TestViewedFileEventsStayOutOfEventLists(t *testing.T) {
	tm := newTeam(t)
	_, pr := tm.reviewedPull(t)
	got(tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", pr.ID, []GitHubViewedFileInput{{Path: "a.go", FileSHA: "blob"}}, true)).must(t)

	for name, filter := range map[string]EventFilter{
		"all":    {Limit: 200},
		"target": {TargetType: TargetPullRequest, TargetID: "100", Limit: 200},
		"issue":  {IssueID: "anything", Limit: 200},
		"actor":  {ActorID: tm.member.ActorID, Limit: 200},
	} {
		for _, kind := range eventKinds(got(tm.store.ListEvents(tm.ctx, filter)).must(t)) {
			if strings.HasSuffix(kind, "viewed") {
				t.Errorf("%s list shows %s", name, kind)
			}
		}
	}
}

func TestViewedFilesNeedAPersonAndAKnownPullRequest(t *testing.T) {
	tm := newTeam(t)
	_, pr := tm.reviewedPull(t)
	tm.project(t, "OT")
	one := []GitHubViewedFileInput{{Path: "a.go", FileSHA: "blob"}}

	_, err := tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.agent, "WP", pr.ID, one, true)
	wantErr(t, err, ErrForbidden)
	_, err = tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "OT", pr.ID, one, true)
	wantErr(t, err, ErrNotFound)
	_, err = tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", 999, one, true)
	wantErr(t, err, ErrNotFound)

	for name, files := range map[string][]GitHubViewedFileInput{
		"empty":        nil,
		"empty path":   {{Path: "", FileSHA: "blob"}},
		"control path": {{Path: "a\x00b", FileSHA: "blob"}},
		"long path":    {{Path: strings.Repeat("a", 1025), FileSHA: "blob"}},
		"no sha":       {{Path: "a.go"}},
	} {
		_, err := tm.store.SetGitHubPullRequestFilesViewed(tm.ctx, tm.member, "WP", pr.ID, files, true)
		var invalid *ValidationError
		if !errors.As(err, &invalid) {
			t.Errorf("%s: error = %v, want a validation error", name, err)
		}
	}

	if saved := got(tm.store.ListGitHubPullRequestViewedFiles(tm.ctx, pr.ID, tm.agent.ActorID)).must(t); len(saved) != 0 {
		t.Fatalf("agent viewed files = %+v", saved)
	}
}

func TestRecordGitHubPullRequestActivity(t *testing.T) {
	tm := newTeam(t)
	_, pr := tm.reviewedPull(t)

	err := tm.store.RecordGitHubPullRequestActivity(tm.ctx, "d2", "pull_request_review_thread", 10, 1, "github.thread.resolved", "maxm", map[string]any{"thread_id": "T1"})
	if err != nil {
		t.Fatal(err)
	}
	// A repeated delivery changes nothing.
	if err := tm.store.RecordGitHubPullRequestActivity(tm.ctx, "d2", "pull_request_review_thread", 10, 1, "github.thread.resolved", "maxm", nil); err != nil {
		t.Fatal(err)
	}

	events := tm.eventsOf(t, TargetPullRequest, "100")
	wantKinds(t, events, "github.pull_request.opened", "github.thread.resolved")
	payload := eventPayload(t, events[1])
	if payload["head_sha"] != reviewHeadSHA || payload["thread_id"] != "T1" || payload["github_login"] != "maxm" || payload["pull_request_id"] != float64(pr.ID) {
		t.Errorf("payload = %s", events[1].Payload)
	}
	if events[1].ActorID != SystemActorID {
		t.Errorf("actor = %s, want the system", events[1].ActorID)
	}

	err = tm.store.RecordGitHubPullRequestActivity(tm.ctx, "d3", "issue_comment", 10, 77, "github.comment.deleted", "maxm", nil)
	wantErr(t, err, ErrNotFound)
	err = tm.store.RecordGitHubPullRequestActivity(tm.ctx, "d4", "issue_comment", 10, 1, "github.comment.created", "maxm", nil)
	var invalid *ValidationError
	if !errors.As(err, &invalid) {
		t.Errorf("unknown kind error = %v", err)
	}
}

func TestListGitHubPullRequestsForIssueAndByHead(t *testing.T) {
	tm := newTeam(t)
	repo := ghRepo(10, "app")
	project := tm.linkedRepo(t, "WP", repo)
	issue := tm.issue(t, project.ID, "Review me")
	input := ghPull(repo, 100, 1, "feat/wp-1-review")
	input.HeadSHA = reviewHeadSHA
	got(tm.store.ApplyGitHubPullRequest(tm.ctx, "d1", input, GitHubAction{Name: "opened", Sender: "octocat"})).must(t)

	linked := got(tm.store.ListGitHubPullRequestsForIssue(tm.ctx, issue.ID)).must(t)
	if len(linked) != 1 || linked[0].ID != 100 || linked[0].IssueKey != "WP-1" {
		t.Fatalf("linked = %+v", linked)
	}
	if none := got(tm.store.ListGitHubPullRequestsForIssue(tm.ctx, "other")).must(t); len(none) != 0 {
		t.Fatalf("pull requests of another issue = %+v", none)
	}

	numbers := got(tm.store.ListGitHubPullRequestNumbersByHead(tm.ctx, 10, reviewHeadSHA)).must(t)
	if !slices.Equal(numbers, []int64{1}) {
		t.Fatalf("numbers = %v", numbers)
	}
	if none := got(tm.store.ListGitHubPullRequestNumbersByHead(tm.ctx, 10, "other")).must(t); len(none) != 0 {
		t.Fatalf("numbers for another head = %v", none)
	}
}
