package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

var (
	longHead  = strings.Repeat("a", 40)
	newHead   = strings.Repeat("b", 40)
	baseOid   = strings.Repeat("c", 40)
	mergeBase = strings.Repeat("d", 40)
)

// reviewPull installs the repository and delivers pull request 3 with a full-length head SHA. It
// waits for the pre-warming the delivery starts, so tests count only their own requests.
func (h *harness) reviewPull() store.GitHubPullRequest {
	h.t.Helper()
	h.install()
	pull := pullObject("open", false)
	pull["head"] = map[string]any{"ref": "feat/wp-1-meta", "sha": longHead}
	h.deliver("pull_request", "d-open", pullEvent("opened", pull))
	h.service.Wait()
	return h.pulls("open")[0]
}

func (h *harness) comparePath(head string) string {
	return "GET /repos/acme/widgets/compare/" + baseOid + "..." + head + "?per_page=1"
}

func comparison(sha string) map[string]any {
	return map[string]any{"merge_base_commit": map[string]any{"sha": sha}}
}

func commentNode(id int, body string) map[string]any {
	return map[string]any{
		"databaseId": id, "id": fmt.Sprintf("C_%d", id), "diffHunk": "@@ -1,6 +1,6 @@\n a\n b\n c\n d\n-e\n+f", "author": map[string]any{"login": "rev", "name": "Rev Reviewer", "avatarUrl": "https://avatars.example/rev"},
		"body": body, "createdAt": baseTime.Format(time.RFC3339), "updatedAt": baseTime.Format(time.RFC3339), "url": fmt.Sprintf("https://github.com/acme/widgets/pull/3#discussion_r%d", id),
	}
}

func threadNode(id int, resolved bool, comments []any, more bool) map[string]any {
	return map[string]any{
		"id": fmt.Sprintf("T%d", id), "path": "src/a.go", "line": id + 1, "startLine": nil, "originalLine": id + 1, "diffSide": "RIGHT", "startDiffSide": nil,
		"subjectType": "LINE", "isResolved": resolved, "isOutdated": false,
		"comments": map[string]any{"pageInfo": map[string]any{"hasNextPage": more, "endCursor": "k1"}, "nodes": comments},
	}
}

func page(more bool, cursor string, nodes []any) map[string]any {
	return map[string]any{"pageInfo": map[string]any{"hasNextPage": more, "endCursor": cursor}, "nodes": nodes}
}

// paginatedGraphQL answers the detail query with 130 threads on two pages, the first thread with
// 105 comments on two pages, 101 conversation comments on two pages, and two reviews.
func paginatedGraphQL(calls *atomic.Int32) func(string, map[string]any) any {
	return func(query string, variables map[string]any) any {
		calls.Add(1)
		answer := func(data any) any { return map[string]any{"data": data} }
		pullData := func(fields map[string]any) any {
			return answer(map[string]any{"repository": map[string]any{"pullRequest": fields}})
		}

		switch {
		case strings.Contains(query, "node(id"):
			if variables["id"] != "T0" || variables["after"] != "k1" {
				return map[string]any{"errors": []any{map[string]any{"message": "unexpected thread page"}}}
			}
			var comments []any
			for i := 100; i < 105; i++ {
				comments = append(comments, commentNode(1000+i, "more"))
			}
			return answer(map[string]any{"node": map[string]any{"comments": page(false, "", comments)}})
		case strings.Contains(query, "reviewThreads(first: 100, after"):
			var threads []any
			for i := 100; i < 130; i++ {
				threads = append(threads, threadNode(i, i%2 == 0, []any{commentNode(i, "later thread")}, false))
			}
			return pullData(map[string]any{"reviewThreads": page(false, "", threads)})
		case strings.Contains(query, "comments(first: 100, after"):
			return pullData(map[string]any{"comments": page(false, "", []any{commentNode(5000, "last")})})
		case strings.Contains(query, "mergeCommitAllowed"):
			var threads, first, conversation []any
			for i := range 100 {
				first = append(first, commentNode(1000+i, "first"))
			}
			threads = append(threads, threadNode(0, false, first, true))
			for i := 1; i < 100; i++ {
				threads = append(threads, threadNode(i, i%2 == 0, []any{commentNode(i, "thread")}, false))
			}
			for i := range 100 {
				conversation = append(conversation, commentNode(4000+i, "talk"))
			}
			return answer(map[string]any{"repository": map[string]any{
				"mergeCommitAllowed": true, "squashMergeAllowed": false, "rebaseMergeAllowed": true,
				"pullRequest": map[string]any{
					"body": "Adds **meta** comments.", "baseRefOid": baseOid, "headRefOid": longHead, "mergeable": "CONFLICTING", "mergeStateStatus": "BLOCKED",
					"reviewThreads": page(true, "t1", threads),
					"comments":      page(true, "c1", conversation),
					"reviews": page(false, "", []any{
						map[string]any{"databaseId": 77, "author": map[string]any{"login": "olive"}, "state": "APPROVED", "body": "Looks good", "submittedAt": baseTime.Format(time.RFC3339), "url": "https://github.com/acme/widgets/pull/3#pullrequestreview-77"},
						map[string]any{"databaseId": 78, "author": nil, "state": "PENDING", "body": "", "submittedAt": nil, "url": ""},
					}),
				},
			}})
		}
		return map[string]any{"errors": []any{map[string]any{"message": "unexpected query"}}}
	}
}

func (h *harness) detailRoutes() {
	h.fake.set(h.comparePath(longHead), comparison(mergeBase))
	h.fake.set("GET /repos/acme/widgets/commits/"+longHead+"/check-runs?per_page=100", map[string]any{"check_runs": []any{
		map[string]any{
			"id": 9001, "name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/acme/widgets/runs/1",
			"started_at": "2026-03-01T08:00:00Z", "completed_at": "2026-03-01T08:01:30Z",
			"app": map[string]any{"name": "GitHub Actions"}, "check_suite": map[string]any{"id": 77},
			"output": map[string]any{"title": "Built", "summary": strings.Repeat("x", maxCheckSummary+10)},
		},
	}})
	h.fake.set("GET /repos/acme/widgets/actions/runs?per_page=100&head_sha="+longHead, map[string]any{"workflow_runs": []any{
		map[string]any{"name": "CI", "html_url": "https://github.com/acme/widgets/actions/runs/9", "check_suite_id": 77},
	}})
	h.fake.set("GET /repos/acme/widgets/commits/"+longHead+"/status", map[string]any{"statuses": []any{
		map[string]any{"context": "ci/legacy", "state": "pending", "target_url": "https://ci.example/1"},
	}})
}

func TestPullRequestDetailFollowsEveryPageAndMapsGitHubsFields(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	var calls atomic.Int32
	h.fake.graphql = paginatedGraphQL(&calls)
	h.detailRoutes()

	view, err := h.service.GetPullRequestDetail(context.Background(), "WP", pull.ID, h.owner.ID)
	if err != nil {
		t.Fatalf("GetPullRequestDetail: %v", err)
	}
	detail := view.Detail

	if len(detail.Threads) != 130 || detail.Threads[129].ID != "T129" || detail.Threads[100].ID != "T100" {
		t.Fatalf("got %d threads, want 130 across two pages", len(detail.Threads))
	}
	if first := detail.Threads[0]; len(first.Comments) != 105 || first.Side != "RIGHT" || first.SubjectType != "line" || first.Line == nil || *first.Line != 1 || first.StartLine != nil || first.StartSide != nil {
		t.Fatalf("first thread = %+v with %d comments", first, len(first.Comments))
	}
	if len(detail.Comments) != 101 || detail.Comments[100].ID != 5000 || detail.Comments[0].AuthorLogin != "rev" || detail.Comments[0].AuthorName != "Rev Reviewer" || detail.Threads[0].DiffHunk != " c\n d\n-e\n+f" || detail.Comments[0].AuthorAvatarURL == "" || detail.Comments[0].NodeID != "C_4000" {
		t.Fatalf("conversation comments = %d", len(detail.Comments))
	}
	if len(detail.Reviews) != 1 || detail.Reviews[0].State != "approved" || detail.Reviews[0].ID != 77 || detail.Reviews[0].AuthorLogin != "olive" {
		t.Fatalf("reviews = %+v, want the submitted review only", detail.Reviews)
	}
	if detail.Mergeable != "conflicting" || detail.MergeState != "blocked" || !slices.Equal(detail.MergeMethods, []string{"merge", "rebase"}) {
		t.Fatalf("merge fields = %q %q %v", detail.Mergeable, detail.MergeState, detail.MergeMethods)
	}
	if detail.Body != "Adds **meta** comments." || detail.BaseSHA != baseOid || detail.HeadSHA != longHead || detail.MergeBaseSHA != mergeBase {
		t.Fatalf("detail = %+v", detail)
	}
	if len(detail.Checks) != 2 {
		t.Fatalf("checks = %+v", detail.Checks)
	}
	build, legacy := detail.Checks[0], detail.Checks[1]
	if build.Name != "build" || build.Status != "completed" || build.Conclusion != "success" || build.HTMLURL != "https://github.com/acme/widgets/runs/1" {
		t.Fatalf("build = %+v", build)
	}
	if build.Source != "GitHub Actions" || build.SuiteID != 77 || build.Workflow != "CI" || build.RunURL != "https://github.com/acme/widgets/actions/runs/9" {
		t.Fatalf("build workflow = %+v", build)
	}
	if build.StartedAt == nil || build.CompletedAt == nil || build.CompletedAt.Sub(*build.StartedAt) != 90*time.Second {
		t.Fatalf("build times = %v %v", build.StartedAt, build.CompletedAt)
	}
	if build.Title != "Built" || len([]rune(build.Summary)) != maxCheckSummary+1 || !strings.HasSuffix(build.Summary, "…") {
		t.Fatalf("build output = %q (%d)", build.Title, len([]rune(build.Summary)))
	}
	if legacy.Name != "ci/legacy" || legacy.Status != "in_progress" || legacy.HTMLURL != "https://ci.example/1" || legacy.Source != "Commit status" || legacy.SuiteID != 0 || legacy.Workflow != "" {
		t.Fatalf("legacy = %+v", legacy)
	}
	if view.PullRequest.ID != pull.ID || view.ViewedFiles == nil {
		t.Fatalf("view = %+v", view)
	}
	if got := calls.Load(); got != 4 {
		t.Fatalf("GraphQL calls = %d, want the detail query plus three pages", got)
	}
}

func TestPullRequestDetailIsCachedUntilAWebhookEvictsIt(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	var calls atomic.Int32
	h.fake.graphql = paginatedGraphQL(&calls)
	h.detailRoutes()
	read := func() {
		t.Helper()
		if _, err := h.service.GetPullRequestDetail(context.Background(), "WP", pull.ID, h.owner.ID); err != nil {
			t.Fatalf("GetPullRequestDetail: %v", err)
		}
	}

	read()
	read()
	if calls.Load() != 4 {
		t.Fatalf("GraphQL calls = %d after two reads, want the second served from the cache", calls.Load())
	}

	headedPull := func() map[string]any {
		pull := pullObject("open", false)
		pull["head"] = map[string]any{"ref": "feat/wp-1-meta", "sha": longHead}
		return pull
	}
	deliveries := map[string]any{
		"pull_request_review": map[string]any{
			"action": "submitted", "review": map[string]any{"id": 90, "user": map[string]any{"login": "olive"}, "state": "approved", "html_url": "https://github.com/acme/widgets/pull/3#r", "submitted_at": baseTime.Format(time.RFC3339)},
			"pull_request": headedPull(), "repository": repositoryObject(), "installation": map[string]any{"id": installationID},
		},
		"pull_request_review_comment": map[string]any{
			"action": "edited", "comment": map[string]any{"id": 5, "user": map[string]any{"login": "olive"}, "html_url": "https://github.com/acme/widgets/pull/3#discussion_r5", "body": "x", "path": "src/a.go"},
			"pull_request": map[string]any{"number": 3}, "repository": repositoryObject(), "sender": map[string]any{"login": "olive"},
		},
		"issue_comment": map[string]any{
			"action": "deleted", "issue": map[string]any{"number": 3, "pull_request": map[string]any{}},
			"comment":    map[string]any{"id": 6, "user": map[string]any{"login": "olive"}, "html_url": "https://github.com/acme/widgets/pull/3#issuecomment-6", "body": "x"},
			"repository": repositoryObject(), "sender": map[string]any{"login": "olive"},
		},
		"pull_request_review_thread": map[string]any{
			"action": "resolved", "thread": map[string]any{"node_id": "T1"}, "pull_request": map[string]any{"number": 3},
			"repository": repositoryObject(), "sender": map[string]any{"login": "olive"},
		},
		"check_run": map[string]any{"repository": repositoryObject(), "check_run": map[string]any{"head_sha": longHead}},
		"status":    map[string]any{"repository": repositoryObject(), "sha": longHead},
	}
	h.fake.set("GET /repos/acme/widgets/commits/"+longHead+"/check-runs?per_page=100", map[string]any{"check_runs": []any{}})
	h.fake.set("GET /repos/acme/widgets/commits/"+longHead+"/status", map[string]any{"state": "success", "total_count": 0})

	want := calls.Load()
	for _, event := range []string{"pull_request_review", "pull_request_review_comment", "issue_comment", "pull_request_review_thread", "check_run", "status"} {
		h.deliver(event, "e-"+event, deliveries[event])
		read()
		want += 4
		if calls.Load() != want {
			t.Fatalf("after a %s delivery GraphQL calls = %d, want %d: the cache was not evicted", event, calls.Load(), want)
		}
	}
}

func TestPullRequestDetailReadsAreCoalescedAndSurviveCancellation(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	var calls atomic.Int32
	release := make(chan struct{})
	paged := paginatedGraphQL(&calls)
	h.fake.graphql = func(query string, variables map[string]any) any {
		if strings.Contains(query, "mergeCommitAllowed") {
			<-release
		}
		return paged(query, variables)
	}
	h.detailRoutes()

	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			if _, err := h.service.GetPullRequestDetail(context.Background(), "WP", pull.ID, h.owner.ID); err != nil {
				t.Errorf("GetPullRequestDetail: %v", err)
			}
		})
	}
	time.Sleep(100 * time.Millisecond)

	// One caller giving up must not fail the read the others share.
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := h.service.GetPullRequestDetail(canceled, "WP", pull.ID, h.owner.ID); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled read error = %v", err)
	}
	close(release)
	wg.Wait()

	if calls.Load() != 4 {
		t.Fatalf("GraphQL calls = %d for five simultaneous reads, want one shared read of 4 queries", calls.Load())
	}
}

func TestPullRequestDetailNeedsTheAppAndAnInstalledRepository(t *testing.T) {
	h := newHarness(t, false)
	h.install()
	h.deliver("pull_request", "d-open", pullEvent("opened", pullObject("open", false)))
	_, err := h.service.GetPullRequestDetail(context.Background(), "WP", h.pulls("open")[0].ID, h.owner.ID)
	if !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("error = %v, want not found without the App", err)
	}

	h = newHarness(t, true)
	h.install()
	h.deliver("pull_request", "d-open", pullEvent("opened", pullObject("open", false)))
	h.service.Wait()
	_, err = h.service.GetPullRequestDetail(context.Background(), "OTHER", h.pulls("open")[0].ID, h.owner.ID)
	if !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("error = %v, want not found for a project without the pull request", err)
	}
}

// filesRoutes sets 250 changed files over three pages and no commits, among them a binary file, a file whose patch GitHub left out, and a rename.
func (h *harness) filesRoutes(head string, changed int) {
	h.fake.set("GET /repos/acme/widgets/pulls/3", map[string]any{"changed_files": changed, "head": map[string]any{"sha": head}, "base": map[string]any{"sha": baseOid}})
	h.fake.set(h.comparePath(head), comparison(mergeBase))
	h.fake.set("GET /repos/acme/widgets/pulls/3/commits?per_page=100&page=1", []any{})
	for page := 1; page <= 3; page++ {
		count := 100
		if page == 3 {
			count = 50
		}
		var files []any
		for i := range count {
			n := (page-1)*100 + i
			file := map[string]any{"filename": fmt.Sprintf("src/file%03d.go", n), "status": "modified", "sha": fmt.Sprintf("blob%03d", n), "additions": 2, "deletions": 1, "patch": "@@ -1 +1 @@\n-a\n+b"}
			switch n {
			case 1:
				delete(file, "patch")
				file["additions"], file["deletions"] = 0, 0
			case 2:
				delete(file, "patch")
				file["additions"], file["deletions"] = 4000, 3000
			case 3:
				file["status"], file["previous_filename"] = "renamed", "old/file003.go"
			}
			files = append(files, file)
		}
		h.fake.set(fmt.Sprintf("GET /repos/acme/widgets/pulls/3/files?per_page=100&page=%d", page), files)
	}
}

func TestPullRequestFilesFollowEveryPageAndCache(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(longHead, 250)

	files, err := h.service.ListPullRequestFiles(context.Background(), "WP", pull.ID)
	if err != nil {
		t.Fatalf("ListPullRequestFiles: %v", err)
	}
	if len(files.Files) != 250 || files.Truncated || files.HeadSHA != longHead || files.MergeBaseSHA != mergeBase {
		t.Fatalf("got %d files, truncated %t, head %q, merge base %q", len(files.Files), files.Truncated, files.HeadSHA, files.MergeBaseSHA)
	}
	binary, missing, renamed, plain := files.Files[1], files.Files[2], files.Files[3], files.Files[0]
	if !binary.Binary || binary.PatchMissing || binary.Patch != nil {
		t.Errorf("binary file = %+v", binary)
	}
	if missing.Binary || !missing.PatchMissing || missing.Patch != nil || missing.Additions != 4000 {
		t.Errorf("file without a patch = %+v", missing)
	}
	if renamed.PreviousPath == nil || *renamed.PreviousPath != "old/file003.go" || renamed.Status != "renamed" {
		t.Errorf("renamed file = %+v", renamed)
	}
	if plain.PreviousPath != nil || plain.Patch == nil || plain.SHA != "blob000" || plain.Binary || plain.PatchMissing {
		t.Errorf("plain file = %+v", plain)
	}

	before := h.fake.count("GET /repos/acme/widgets/pulls/3/files")
	if _, err := h.service.ListPullRequestFiles(context.Background(), "WP", pull.ID); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/pulls/3/files") != before {
		t.Fatal("the second read of the same head asked GitHub again")
	}
}

func TestPullRequestFilesAreTruncatedPastGitHubsLimit(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(longHead, 3400)

	files, err := h.service.ListPullRequestFiles(context.Background(), "WP", pull.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !files.Truncated || len(files.Files) != 250 {
		t.Fatalf("truncated %t with %d files", files.Truncated, len(files.Files))
	}
}

func TestPullRequestFilesAreKeyedByTheHeadThatWasRead(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(newHead, 250)

	files, err := h.service.ListPullRequestFiles(context.Background(), "WP", pull.ID)
	if err != nil {
		t.Fatal(err)
	}
	if files.HeadSHA != newHead {
		t.Fatalf("head = %q, want the head GitHub reported", files.HeadSHA)
	}
}

func TestFileContentChecksTheRefAndPath(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(longHead, 250)
	ctx := context.Background()

	invalid := func(field string, ref, path string) {
		t.Helper()
		_, err := h.service.GetPullRequestFileContent(ctx, "WP", pull.ID, h.owner.ID, ref, path)
		var validation *store.ValidationError
		if !errors.As(err, &validation) || validation.Field != field {
			t.Errorf("ref %q path %q: error = %v, want a %s validation error", ref, path, err, field)
		}
	}
	invalid("ref", "main", "a.go")
	invalid("ref", "", "a.go")
	invalid("ref", strings.Repeat("e", 40), "a.go")
	for _, path := range []string{"", "../secret", "a/../../b", "/etc/passwd", "a//b", "./a", "a\x00b", `a\b`, strings.Repeat("a", 1025)} {
		invalid("path", longHead, path)
	}
}

func TestFileContentReadsHeadMergeBaseAndViewedHeads(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(longHead, 250)
	ctx := context.Background()

	content := func(ref, path string) (FileContent, error) {
		return h.service.GetPullRequestFileContent(ctx, "WP", pull.ID, h.owner.ID, ref, path)
	}
	route := func(ref, path string) string { return "GET /repos/acme/widgets/contents/" + path + "?ref=" + ref }

	h.fake.set(route(longHead, "src/a.go"), rawAnswer("package a\n"))
	got, err := content(longHead, "src/a.go")
	if err != nil || got.Content != "package a\n" || got.Binary || got.TooLarge || got.Path != "src/a.go" || got.Ref != longHead {
		t.Fatalf("head content = %+v, %v", got, err)
	}

	before := h.fake.count("GET /repos/acme/widgets/contents/")
	if _, err := content(strings.ToUpper(longHead), "src/a.go"); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/contents/") != before {
		t.Fatal("the same file at the same commit was read from GitHub twice")
	}

	h.fake.set(route(mergeBase, "src/a.go"), rawAnswer("package old\n"))
	if got, err := content(mergeBase, "src/a.go"); err != nil || got.Content != "package old\n" {
		t.Fatalf("merge base content = %+v, %v", got, err)
	}

	h.fake.set(route(longHead, "bin/blob"), rawAnswer("PK\x00\x01binary"))
	h.fake.set(route(longHead, "bin/latin1"), rawAnswer("caf\xe9"))
	h.fake.set(route(longHead, "big/file"), rawAnswer(strings.Repeat("x", maxFileContentBytes+1)))
	h.fake.set(route(longHead, "big/forbidden"), failureAnswer{status: http.StatusForbidden, message: "This API returns blobs up to 1 MB in size. The requested blob is too large to fetch via the API"})
	for path, want := range map[string]FileContent{
		"bin/blob":      {Binary: true},
		"bin/latin1":    {Binary: true},
		"big/file":      {TooLarge: true},
		"big/forbidden": {TooLarge: true},
	} {
		got, err := content(longHead, path)
		if err != nil || got.Binary != want.Binary || got.TooLarge != want.TooLarge || got.Content != "" {
			t.Errorf("%s = %+v, %v", path, got, err)
		}
	}
	if _, err := content(longHead, "missing.go"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("missing file error = %v", err)
	}

	// A head the person marked files viewed at stays readable after the pull request moves on.
	if _, err := h.store.SetGitHubPullRequestFilesViewed(ctx, h.by, "WP", pull.ID, []store.GitHubViewedFileInput{{Path: "src/a.go", FileSHA: "blob000"}}, true); err != nil {
		t.Fatal(err)
	}
	moved := pullObject("open", false)
	moved["head"] = map[string]any{"ref": "feat/wp-1-meta", "sha": newHead}
	h.filesRoutes(newHead, 250)
	h.fake.set(route(newHead, "src/a.go"), rawAnswer("package new\n"))
	h.deliver("pull_request", "d-sync", pullEvent("synchronize", moved))
	h.service.Wait()

	if got, err := content(longHead, "src/a.go"); err != nil || got.Content != "package a\n" {
		t.Fatalf("viewed head content = %+v, %v", got, err)
	}
	// The old head was force-pushed away, so it is no longer one of the pull request's commits.
	h.commitsRoutes(newHead, []string{newHead}, 1)
	other := store.Actor{ID: "someone-else"}
	_, err = h.service.GetPullRequestFileContent(ctx, "WP", pull.ID, other.ID, longHead, "src/a.go")
	var validation *store.ValidationError
	if !errors.As(err, &validation) || validation.Field != "ref" {
		t.Fatalf("another person's read of the old head: error = %v, want ref refused", err)
	}
	if got, err := content(newHead, "src/a.go"); err != nil || got.Content != "package new\n" {
		t.Fatalf("new head content = %+v, %v", got, err)
	}
}

func TestSynchronizePrewarmsFilesForTheNewHead(t *testing.T) {
	h := newHarness(t, true)
	h.install()
	h.filesRoutes(longHead, 250)
	var calls atomic.Int32
	h.fake.graphql = paginatedGraphQL(&calls)
	h.detailRoutes()

	pull := pullObject("open", false)
	pull["head"] = map[string]any{"ref": "feat/wp-1-meta", "sha": longHead}
	h.deliver("pull_request", "d-open", pullEvent("opened", pull))
	h.service.Wait()

	stored := h.pulls("open")[0]
	before := h.fake.count("GET /repos/acme/widgets/pulls/3/files")
	files, err := h.service.ListPullRequestFiles(context.Background(), "WP", stored.ID)
	if err != nil || len(files.Files) != 250 {
		t.Fatalf("files = %v, %v", files, err)
	}
	if before == 0 || h.fake.count("GET /repos/acme/widgets/pulls/3/files") != before {
		t.Fatalf("file requests: %d before the read, %d after; the opened delivery should have pre-warmed them", before, h.fake.count("GET /repos/acme/widgets/pulls/3/files"))
	}
	if calls.Load() != 4 {
		t.Fatalf("GraphQL calls = %d, want the detail pre-warmed too", calls.Load())
	}
}

func TestRefreshPullRequestStoresWhatChangedAndBypassesTheCache(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	var calls atomic.Int32
	h.fake.graphql = paginatedGraphQL(&calls)
	h.detailRoutes()
	ctx := context.Background()
	if _, err := h.service.GetPullRequestDetail(ctx, "WP", pull.ID, h.owner.ID); err != nil {
		t.Fatal(err)
	}

	moved := pullObject("open", false)
	moved["head"] = map[string]any{"ref": "feat/wp-1-meta", "sha": newHead}
	moved["title"] = "Add meta comments (v2)"
	h.fake.set("GET /repos/acme/widgets/pulls/3", moved)
	h.fake.set("GET /repos/acme/widgets/pulls/3/reviews?per_page=100", []any{
		map[string]any{"id": 77, "user": map[string]any{"login": "olive"}, "state": "APPROVED", "html_url": "https://github.com/acme/widgets/pull/3#pullrequestreview-77", "submitted_at": baseTime.Format(time.RFC3339)},
	})
	h.fake.set("GET /repos/acme/widgets/commits/"+newHead+"/check-runs?per_page=100", map[string]any{"check_runs": []any{map[string]any{"status": "completed", "conclusion": "success"}}})
	h.fake.set("GET /repos/acme/widgets/commits/"+newHead+"/status", map[string]any{"state": "success", "total_count": 0})

	before := calls.Load()
	view, err := h.service.RefreshPullRequest(ctx, "WP", pull.ID, h.owner.ID)
	if err != nil {
		t.Fatalf("RefreshPullRequest: %v", err)
	}
	if calls.Load() == before {
		t.Fatal("refresh served the detail from the cache")
	}
	stored := view.PullRequest
	if stored.HeadSHA != newHead || stored.Title != "Add meta comments (v2)" || stored.ReviewState != store.ReviewApproved || stored.ChecksState != store.ChecksSuccess {
		t.Fatalf("stored pull request = %+v", stored)
	}

	kinds := h.kinds()
	if !slices.Contains(kinds, "github.pull_request.updated") {
		t.Fatalf("events %v have no refresh event", kinds)
	}
	events, err := h.store.ListEvents(ctx, store.EventFilter{TargetType: store.TargetPullRequest, TargetID: fmt.Sprint(pull.ID), Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	last := events[len(events)-1]
	if !strings.Contains(string(last.Payload), newHead) || last.ActorID != store.SystemActorID {
		t.Fatalf("last event = %s by %s", last.Payload, last.ActorID)
	}

	// Refreshing again changes nothing, so it records nothing.
	count := len(h.kinds())
	if _, err := h.service.RefreshPullRequest(ctx, "WP", pull.ID, h.owner.ID); err != nil {
		t.Fatal(err)
	}
	if len(h.kinds()) != count {
		t.Fatalf("a refresh that changed nothing recorded events: %v", h.kinds()[count:])
	}
}

func TestPullRequestActivityDeliveries(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()

	comment := map[string]any{"id": 5, "user": map[string]any{"login": "olive"}, "html_url": "https://github.com/acme/widgets/pull/3#discussion_r5", "body": "secret text", "path": "src/a.go"}
	review := func(action string) map[string]any {
		return map[string]any{"action": action, "comment": comment, "pull_request": map[string]any{"number": 3}, "repository": repositoryObject(), "sender": map[string]any{"login": "olive"}}
	}
	issue := func(action string, number int, isPull bool) map[string]any {
		issueObject := map[string]any{"number": number}
		if isPull {
			issueObject["pull_request"] = map[string]any{}
		}
		return map[string]any{"action": action, "issue": issueObject, "comment": comment, "repository": repositoryObject(), "sender": map[string]any{"login": "olive"}}
	}
	thread := func(action string) map[string]any {
		return map[string]any{"action": action, "thread": map[string]any{"node_id": "PRRT_1"}, "pull_request": map[string]any{"number": 3}, "repository": repositoryObject(), "sender": map[string]any{"login": "olive"}}
	}

	for _, delivery := range []struct {
		event, id, want string
		payload         any
	}{
		{"pull_request_review_comment", "a1", "applied", review("edited")},
		{"pull_request_review_comment", "a2", "applied", review("deleted")},
		{"issue_comment", "a3", "applied", issue("edited", 3, true)},
		{"issue_comment", "a4", "applied", issue("deleted", 3, true)},
		{"pull_request_review_thread", "a5", "applied", thread("resolved")},
		{"pull_request_review_thread", "a6", "applied", thread("unresolved")},
		{"pull_request_review_thread", "a5", "applied", thread("resolved")},
		{"pull_request_review_comment", "b1", "ignored", review("unknown")},
		{"pull_request_review_thread", "b2", "ignored", thread("created")},
		{"issue_comment", "b3", "ignored", issue("edited", 3, false)},
		{"issue_comment", "b4", "ignored", issue("edited", 77, true)},
		{"pull_request_review_thread", "b5", "ignored", map[string]any{"action": "resolved", "thread": map[string]any{"node_id": "x"}, "pull_request": map[string]any{"number": 77}, "repository": repositoryObject()}},
	} {
		if got := h.deliver(delivery.event, delivery.id, delivery.payload); got != delivery.want {
			t.Errorf("%s %s answered %q, want %q", delivery.event, delivery.id, got, delivery.want)
		}
	}

	events, err := h.store.ListEvents(context.Background(), store.EventFilter{TargetType: store.TargetPullRequest, TargetID: fmt.Sprint(pull.ID), Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, event := range events {
		kinds = append(kinds, event.Kind)
		if strings.Contains(string(event.Payload), "secret text") {
			t.Errorf("%s event carries comment text: %s", event.Kind, event.Payload)
		}
		if event.Kind != "github.pull_request.opened" && (!strings.Contains(string(event.Payload), longHead) || event.ActorID != store.SystemActorID) {
			t.Errorf("%s event = %s by %s, want the head SHA and the system as actor", event.Kind, event.Payload, event.ActorID)
		}
	}
	want := []string{"github.pull_request.opened", "github.comment.updated", "github.comment.deleted", "github.comment.updated", "github.comment.deleted", "github.thread.resolved", "github.thread.unresolved"}
	if !slices.Equal(kinds, want) {
		t.Fatalf("event kinds = %v, want %v", kinds, want)
	}
}

func TestAppPostsGraphQLAndReadsRawFiles(t *testing.T) {
	h := newHarness(t, true)
	ctx := context.Background()
	h.fake.graphql = func(query string, variables map[string]any) any {
		return map[string]any{"data": map[string]any{"echo": variables["name"]}}
	}

	var answer struct {
		Data struct {
			Echo string `json:"echo"`
		} `json:"data"`
	}
	if err := h.service.app.postAsInstallation(ctx, installationID, "/graphql", map[string]any{"query": "{ x }", "variables": map[string]any{"name": "widgets"}}, &answer); err != nil || answer.Data.Echo != "widgets" {
		t.Fatalf("postAsInstallation = %+v, %v", answer, err)
	}

	// A revoked token is replaced once for a POST as it is for a GET.
	h.fake.mu.Lock()
	h.fake.badToken = "token-1"
	h.fake.mu.Unlock()
	if err := h.service.app.postAsInstallation(ctx, installationID, "/graphql", map[string]any{"query": "{ x }", "variables": map[string]any{"name": "again"}}, &answer); err != nil || answer.Data.Echo != "again" {
		t.Fatalf("postAsInstallation after revocation = %+v, %v", answer, err)
	}

	h.fake.set("GET /repos/acme/widgets/contents/big?ref=x", rawAnswer(strings.Repeat("x", 11)))
	_, err := h.service.app.getRawAsInstallation(ctx, installationID, "/repos/acme/widgets/contents/big?ref=x", 10)
	if !errors.Is(err, ErrTooLarge) || strings.Contains(err.Error(), "token-") {
		t.Fatalf("oversized raw read error = %v", err)
	}
	raw, err := h.service.app.getRawAsInstallation(ctx, installationID, "/repos/acme/widgets/contents/big?ref=x", 11)
	if err != nil || len(raw) != 11 {
		t.Fatalf("raw read = %d bytes, %v", len(raw), err)
	}
}

func TestLRUCacheBoundsEntriesBytesAndAge(t *testing.T) {
	clock := baseTime
	now := func() time.Time { return clock }

	cache := newLRUCache[int, string](3, 100, 0, now)
	for i := range 4 {
		cache.put(i, "v", 10)
	}
	if _, ok := cache.get(0); ok {
		t.Error("the least recently used entry survived the entry limit")
	}
	cache.get(1)
	cache.put(4, "v", 10)
	if _, ok := cache.get(2); ok {
		t.Error("an entry used less recently than another survived")
	}
	if _, ok := cache.get(1); !ok {
		t.Error("a recently used entry was evicted")
	}

	cache.put(5, "big", 95)
	if len(cache.entries) != 1 || cache.bytes != 95 {
		t.Errorf("after a big entry: %d entries, %d bytes, want it alone", len(cache.entries), cache.bytes)
	}
	cache.put(6, "huge", 101)
	if _, ok := cache.get(6); ok {
		t.Error("an entry larger than the whole budget was stored")
	}

	aging := newLRUCache[int, string](10, 100, time.Minute, now)
	aging.put(1, "v", 1)
	clock = clock.Add(59 * time.Second)
	if _, ok := aging.get(1); !ok {
		t.Error("an entry expired early")
	}
	clock = clock.Add(2 * time.Second)
	if _, ok := aging.get(1); ok || aging.bytes != 0 {
		t.Error("an entry outlived its time to live")
	}
}

func TestFlightGroupSharesOneFetch(t *testing.T) {
	var jobs sync.WaitGroup
	group := flightGroup{jobs: &jobs}
	var fetches atomic.Int32
	release := make(chan struct{})

	var wg sync.WaitGroup
	results := make([]int, 4)
	for i := range results {
		wg.Go(func() {
			value, err := coalesced(context.Background(), &group, "key", func(context.Context) (int, error) {
				fetches.Add(1)
				<-release
				return 42, nil
			})
			if err != nil {
				t.Errorf("coalesced: %v", err)
			}
			results[i] = value
		})
	}
	time.Sleep(50 * time.Millisecond)
	close(release)
	wg.Wait()
	jobs.Wait()

	if fetches.Load() != 1 || !slices.Equal(results, []int{42, 42, 42, 42}) {
		t.Fatalf("%d fetches, results %v, want one fetch shared by all", fetches.Load(), results)
	}

	_, err := coalesced(context.Background(), &group, "key", func(context.Context) (int, error) { return 0, errors.New("boom") })
	if err == nil || err.Error() != "boom" {
		t.Fatalf("error = %v, want the fetch's own error", err)
	}
}
