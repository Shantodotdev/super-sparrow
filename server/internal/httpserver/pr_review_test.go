package httpserver

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/github"
	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	reviewHead      = "1111111111111111111111111111111111111111"
	reviewBase      = "2222222222222222222222222222222222222222"
	reviewMergeBase = "3333333333333333333333333333333333333333"
)

// fakeGitHubAPI answers the GitHub requests the reviewer makes for pull request 3 of acme/widgets.
func fakeGitHubAPI(t *testing.T) *httptest.Server {
	t.Helper()
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		write := func(body any) { _ = json.NewEncoder(w).Encode(body) }
		route := r.Method + " " + r.URL.RequestURI()
		switch {
		case strings.HasSuffix(r.URL.Path, "/access_tokens"):
			write(map[string]any{"token": "token-1", "expires_at": time.Now().Add(time.Hour).Format(time.RFC3339)})
		case route == "POST /graphql":
			body, _ := io.ReadAll(r.Body)
			if strings.Contains(string(body), "mergeCommitAllowed") {
				write(map[string]any{"data": map[string]any{"repository": map[string]any{
					"mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": false,
					"pullRequest": map[string]any{
						"body": "Adds meta comments.", "baseRefOid": reviewBase, "headRefOid": reviewHead, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
						"reviewThreads": map[string]any{"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""}, "nodes": []any{
							map[string]any{
								"id": "PRRT_1", "path": "src/a.go", "line": 7, "startLine": nil, "originalLine": 7, "diffSide": "RIGHT", "startDiffSide": nil,
								"subjectType": "LINE", "isResolved": false, "isOutdated": false,
								"comments": map[string]any{"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""}, "nodes": []any{map[string]any{
									"databaseId": 11, "id": "C_11", "author": map[string]any{"login": "olive", "avatarUrl": "https://avatars.example/olive"},
									"body": "Handle the error.", "createdAt": "2026-05-01T12:00:00Z", "updatedAt": "2026-05-01T12:00:00Z", "url": "https://github.com/acme/widgets/pull/3#discussion_r11",
								}}},
							},
						}},
						"comments": map[string]any{"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""}, "nodes": []any{}},
						"reviews":  map[string]any{"pageInfo": map[string]any{"hasNextPage": false, "endCursor": ""}, "nodes": []any{}},
					},
				}}})
				return
			}
			http.Error(w, `{"message":"unexpected query"}`, http.StatusBadRequest)
		case strings.HasPrefix(route, "GET /repos/acme/widgets/compare/"):
			write(map[string]any{"merge_base_commit": map[string]any{"sha": reviewMergeBase}})
		case strings.HasSuffix(r.URL.Path, "/check-runs"):
			write(map[string]any{"check_runs": []any{map[string]any{"name": "build", "status": "completed", "conclusion": "success", "html_url": "https://github.com/acme/widgets/runs/1"}}})
		case strings.HasSuffix(r.URL.Path, "/status"):
			write(map[string]any{"statuses": []any{}})
		case route == "GET /repos/acme/widgets/pulls/3":
			write(map[string]any{
				"id": 5001, "number": 3, "title": "Add meta comments", "html_url": "https://github.com/acme/widgets/pull/3", "state": "open", "draft": false,
				"created_at": "2026-05-01T12:00:00Z", "updated_at": "2026-05-01T12:30:00Z", "additions": 10, "deletions": 2, "changed_files": 2,
				"user": map[string]any{"login": "maxm"}, "requested_reviewers": []any{},
				"head": map[string]any{"ref": "feat/wp-1-meta", "sha": reviewHead}, "base": map[string]any{"ref": "main", "sha": reviewBase},
			})
		case route == "GET /repos/acme/widgets/pulls/3/reviews?per_page=100":
			write([]any{map[string]any{"id": 77, "user": map[string]any{"login": "olive"}, "state": "APPROVED", "html_url": "https://github.com/acme/widgets/pull/3#pullrequestreview-77", "submitted_at": "2026-05-01T12:10:00Z"}})
		case route == "GET /repos/acme/widgets/pulls/3/files?per_page=100&page=1":
			write([]any{
				map[string]any{"filename": "src/a.go", "status": "modified", "sha": "blob-a", "additions": 3, "deletions": 1, "patch": "@@ -1 +1 @@\n-a\n+b"},
				map[string]any{"filename": "logo.png", "status": "added", "sha": "blob-logo", "additions": 0, "deletions": 0},
			})
		case route == "GET /repos/acme/widgets/pulls/3/commits?per_page=100&page=1":
			write([]any{map[string]any{
				"sha": reviewHead, "parents": []any{map[string]any{"sha": reviewMergeBase}}, "author": map[string]any{"login": "maxm", "avatar_url": "https://avatars.example/maxm"},
				"commit": map[string]any{"message": "Add meta comments", "author": map[string]any{"name": "Max M", "date": "2026-05-01T11:00:00Z"}, "committer": map[string]any{"date": "2026-05-01T11:00:00Z"}},
			}})
		case route == "GET /repos/acme/widgets/commits/"+reviewHead+"?per_page=100&page=1":
			write(map[string]any{"files": []any{
				map[string]any{"filename": "src/a.go", "status": "modified", "sha": "blob-a", "additions": 3, "deletions": 1, "patch": "@@ -1 +1 @@\n-a\n+b"},
			}})
		case strings.HasPrefix(route, "GET /repos/acme/widgets/contents/src/a.go?ref="):
			w.Header().Set("Content-Type", "text/plain")
			_, _ = io.WriteString(w, "package a\n")
		default:
			http.Error(w, `{"message":"Not Found"}`, http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

// withGitHubApp serves the API with a GitHub App that talks to the fake GitHub, installs the
// repository, links it to project WP, and delivers pull request 3 with a full head SHA. It
// returns the stored pull request.
func (a *apiTeam) withGitHubApp() store.GitHubPullRequest {
	a.t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	publicURL, _ := url.Parse(origin)

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		a.t.Fatalf("generate key: %v", err)
	}
	fake := fakeGitHubAPI(a.t)
	app, err := github.NewApp(42, "my-sparrow", key, fake.URL, fake.Client(), time.Now)
	if err != nil {
		a.t.Fatalf("NewApp: %v", err)
	}
	service, err := github.NewService(a.store, app, nil, logger)
	if err != nil {
		a.t.Fatalf("NewService: %v", err)
	}
	a.t.Cleanup(service.Wait)
	a.handler = New(Options{Logger: logger, Store: a.store, Auth: a.auth, PublicURL: publicURL, Now: time.Now, GitHubWebhookSecret: webhookSecret, GitHub: service})

	wantStatus(a.t, a.deliverSigned("installation", "d-install", installationBody("created")), http.StatusAccepted)
	a.call(http.MethodPut, "/api/github/repositories/99/project", a.owner, map[string]any{"project_key": "wp"}, http.StatusOK, nil)
	wantStatus(a.t, a.deliverSigned("pull_request", "d-open", strings.ReplaceAll(pullBody("opened", "open", false), "abc123", reviewHead)), http.StatusAccepted)
	service.Wait()

	pulls := a.pullRequestsOf(a.member, "open")
	if len(pulls) != 1 {
		a.t.Fatalf("pull requests = %+v", pulls)
	}
	return pulls[0]
}

func TestPullRequestReviewEndpointsReadFromGitHub(t *testing.T) {
	a := newAPITeam(t)
	a.project()
	pull := a.withGitHubApp()
	base := fmt.Sprintf("/api/projects/WP/pull-requests/%d", pull.ID)

	var view struct {
		PullRequest map[string]any `json:"pull_request"`
		Detail      struct {
			Body         string   `json:"body"`
			BaseSHA      string   `json:"base_sha"`
			HeadSHA      string   `json:"head_sha"`
			MergeBaseSHA string   `json:"merge_base_sha"`
			Mergeable    string   `json:"mergeable"`
			MergeState   string   `json:"merge_state"`
			MergeMethods []string `json:"merge_methods"`
			Threads      []struct {
				ID          string  `json:"id"`
				Path        string  `json:"path"`
				Line        *int    `json:"line"`
				StartLine   *int    `json:"start_line"`
				Side        string  `json:"side"`
				StartSide   *string `json:"start_side"`
				SubjectType string  `json:"subject_type"`
				IsResolved  bool    `json:"is_resolved"`
				Comments    []struct {
					ID          int64  `json:"id"`
					NodeID      string `json:"node_id"`
					AuthorLogin string `json:"author_login"`
					HTMLURL     string `json:"html_url"`
				} `json:"comments"`
			} `json:"threads"`
			Comments []any `json:"comments"`
			Reviews  []any `json:"reviews"`
			Checks   []struct {
				Name       string `json:"name"`
				Conclusion string `json:"conclusion"`
			} `json:"checks"`
		} `json:"detail"`
		ViewedFiles []any `json:"viewed_files"`
	}
	a.call(http.MethodGet, base, a.member, nil, http.StatusOK, &view)
	detail := view.Detail
	if view.PullRequest["number"] != float64(3) || view.PullRequest["issue_key"] != "WP-1" || view.ViewedFiles == nil || len(view.ViewedFiles) != 0 {
		t.Fatalf("pull request %v, viewed %v", view.PullRequest, view.ViewedFiles)
	}
	if detail.Body != "Adds meta comments." || detail.HeadSHA != reviewHead || detail.BaseSHA != reviewBase || detail.MergeBaseSHA != reviewMergeBase ||
		detail.Mergeable != "mergeable" || detail.MergeState != "clean" || strings.Join(detail.MergeMethods, ",") != "merge,squash" {
		t.Fatalf("detail = %+v", detail)
	}
	if len(detail.Threads) != 1 || detail.Threads[0].ID != "PRRT_1" || detail.Threads[0].Side != "RIGHT" || detail.Threads[0].SubjectType != "line" || detail.Threads[0].StartLine != nil ||
		detail.Threads[0].Line == nil || *detail.Threads[0].Line != 7 || len(detail.Threads[0].Comments) != 1 || detail.Threads[0].Comments[0].ID != 11 {
		t.Fatalf("threads = %+v", detail.Threads)
	}
	if len(detail.Checks) != 1 || detail.Checks[0].Conclusion != "success" || detail.Comments == nil || detail.Reviews == nil {
		t.Fatalf("checks %+v comments %v reviews %v", detail.Checks, detail.Comments, detail.Reviews)
	}
	wantStatus(t, a.request(http.MethodGet, base, a.agent, nil), http.StatusOK)
	wantStatus(t, a.request(http.MethodGet, base, "", nil), http.StatusUnauthorized)

	var files struct {
		HeadSHA      string `json:"head_sha"`
		MergeBaseSHA string `json:"merge_base_sha"`
		Truncated    bool   `json:"truncated"`
		Files        []struct {
			Path         string  `json:"path"`
			PreviousPath *string `json:"previous_path"`
			Status       string  `json:"status"`
			SHA          string  `json:"sha"`
			Additions    int     `json:"additions"`
			Patch        *string `json:"patch"`
			PatchMissing bool    `json:"patch_missing"`
			Binary       bool    `json:"binary"`
		} `json:"files"`
	}
	a.call(http.MethodGet, base+"/files", a.member, nil, http.StatusOK, &files)
	if files.HeadSHA != reviewHead || files.MergeBaseSHA != reviewMergeBase || files.Truncated || len(files.Files) != 2 {
		t.Fatalf("files = %+v", files)
	}
	if first := files.Files[0]; first.Path != "src/a.go" || first.SHA != "blob-a" || first.Patch == nil || first.PreviousPath != nil || first.Binary || first.PatchMissing {
		t.Fatalf("first file = %+v", first)
	}
	if second := files.Files[1]; !second.Binary || second.Patch != nil || second.PatchMissing {
		t.Fatalf("second file = %+v", second)
	}

	var content struct {
		Path     string `json:"path"`
		Ref      string `json:"ref"`
		Content  string `json:"content"`
		Binary   bool   `json:"binary"`
		TooLarge bool   `json:"too_large"`
	}
	a.call(http.MethodGet, base+"/file-content?ref="+reviewMergeBase+"&path=src/a.go", a.member, nil, http.StatusOK, &content)
	if content.Path != "src/a.go" || content.Ref != reviewMergeBase || content.Content != "package a\n" || content.Binary || content.TooLarge {
		t.Fatalf("content = %+v", content)
	}
	wantField(t, a.request(http.MethodGet, base+"/file-content?ref=main&path=src/a.go", a.member, nil), "ref")
	wantField(t, a.request(http.MethodGet, base+"/file-content?ref="+strings.Repeat("9", 40)+"&path=src/a.go", a.member, nil), "ref")
	wantField(t, a.request(http.MethodGet, base+"/file-content?ref="+reviewHead+"&path=../etc/passwd", a.member, nil), "path")
	wantField(t, a.request(http.MethodGet, base+"/file-content?ref="+reviewHead+"&path=/etc/passwd", a.member, nil), "path")
	wantField(t, a.request(http.MethodGet, base+"/file-content?ref="+reviewHead, a.member, nil), "path")
	wantStatus(t, a.request(http.MethodGet, base+"/file-content?ref="+reviewHead+"&path=missing.go", a.member, nil), http.StatusNotFound)

	var commits struct {
		HeadSHA string `json:"head_sha"`
		Commits []struct {
			SHA        string `json:"sha"`
			ParentSHA  string `json:"parent_sha"`
			Message    string `json:"message"`
			AuthorName string `json:"author_name"`
			Author     *struct {
				Login string `json:"login"`
			} `json:"author"`
		} `json:"commits"`
	}
	a.call(http.MethodGet, base+"/commits", a.member, nil, http.StatusOK, &commits)
	if commits.HeadSHA != reviewHead || len(commits.Commits) != 1 || commits.Commits[0].ParentSHA != reviewMergeBase ||
		commits.Commits[0].Message != "Add meta comments" || commits.Commits[0].Author == nil || commits.Commits[0].Author.Login != "maxm" {
		t.Fatalf("commits = %+v", commits)
	}
	var commitFiles struct {
		HeadSHA      string `json:"head_sha"`
		MergeBaseSHA string `json:"merge_base_sha"`
		Files        []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	a.call(http.MethodGet, base+"/commits/"+reviewHead+"/files", a.member, nil, http.StatusOK, &commitFiles)
	if commitFiles.HeadSHA != reviewHead || commitFiles.MergeBaseSHA != reviewMergeBase || len(commitFiles.Files) != 1 || commitFiles.Files[0].Path != "src/a.go" {
		t.Fatalf("commit files = %+v", commitFiles)
	}
	wantField(t, a.request(http.MethodGet, base+"/commits/main/files", a.member, nil), "sha")
	wantStatus(t, a.request(http.MethodGet, base+"/commits/"+strings.Repeat("9", 40)+"/files", a.member, nil), http.StatusNotFound)

	var refreshed struct {
		PullRequest map[string]any `json:"pull_request"`
		Detail      map[string]any `json:"detail"`
		ViewedFiles []any          `json:"viewed_files"`
	}
	a.call(http.MethodPost, base+"/refresh", a.member, nil, http.StatusOK, &refreshed)
	if refreshed.PullRequest["review_state"] != "approved" || refreshed.Detail["head_sha"] != reviewHead || refreshed.ViewedFiles == nil {
		t.Fatalf("refreshed = %+v", refreshed)
	}
	wantStatus(t, a.request(http.MethodPost, base+"/refresh", a.agent, nil), http.StatusOK)
}

func TestPullRequestReviewEndpointsRefuseWhatDoesNotBelong(t *testing.T) {
	a := newAPITeam(t)
	a.project()
	pull := a.withGitHubApp()
	a.call(http.MethodPost, "/api/projects", a.member, map[string]string{"key": "ot", "name": "Other"}, http.StatusCreated, nil)
	base := fmt.Sprintf("/api/projects/WP/pull-requests/%d", pull.ID)

	for _, path := range []string{"", "/files", "/file-content?ref=" + reviewHead + "&path=a.go", "/commits", "/commits/" + reviewHead + "/files"} {
		wantField(t, a.request(http.MethodGet, "/api/projects/WP/pull-requests/abc"+path, a.member, nil), "id")
		wantField(t, a.request(http.MethodGet, "/api/projects/WP/pull-requests/0"+path, a.member, nil), "id")
		wantStatus(t, a.request(http.MethodGet, "/api/projects/WP/pull-requests/999"+path, a.member, nil), http.StatusNotFound)
		wantStatus(t, a.request(http.MethodGet, "/api/projects/OT/pull-requests/"+fmt.Sprint(pull.ID)+path, a.member, nil), http.StatusNotFound)
		wantStatus(t, a.request(http.MethodGet, "/api/projects/NOPE/pull-requests/"+fmt.Sprint(pull.ID)+path, a.member, nil), http.StatusNotFound)
		wantStatus(t, a.request(http.MethodGet, base+path, "", nil), http.StatusUnauthorized)
	}
	wantStatus(t, a.request(http.MethodPost, "/api/projects/OT/pull-requests/"+fmt.Sprint(pull.ID)+"/refresh", a.member, nil), http.StatusNotFound)
	wantStatus(t, a.request(http.MethodPost, base+"/refresh", "", nil), http.StatusUnauthorized)
}

func TestViewedFilesAreHumanOnlyPersonalAndOutOfActivityFeeds(t *testing.T) {
	a := newAPITeam(t)
	issue := a.project()
	pull := a.withGitHubApp()
	base := fmt.Sprintf("/api/projects/WP/pull-requests/%d", pull.ID)
	viewedPath := base + "/viewed-files"
	visibleSequence, err := a.store.LatestEventSequence(context.Background())
	if err != nil {
		t.Fatal(err)
	}

	var marked struct {
		ViewedFiles []struct {
			Path     string    `json:"path"`
			FileSHA  string    `json:"file_sha"`
			HeadSHA  string    `json:"head_sha"`
			ViewedAt time.Time `json:"viewed_at"`
		} `json:"viewed_files"`
	}
	a.call(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{{"path": "src/a.go", "file_sha": "blob-a"}, {"path": "src/b.go", "file_sha": "blob-b"}}, "viewed": true}, http.StatusOK, &marked)
	if len(marked.ViewedFiles) != 2 || marked.ViewedFiles[0].Path != "src/a.go" || marked.ViewedFiles[0].FileSHA != "blob-a" || marked.ViewedFiles[0].HeadSHA != reviewHead || marked.ViewedFiles[0].ViewedAt.IsZero() {
		t.Fatalf("viewed files = %+v", marked.ViewedFiles)
	}

	a.call(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{{"path": "src/b.go"}}, "viewed": false}, http.StatusOK, &marked)
	if len(marked.ViewedFiles) != 1 || marked.ViewedFiles[0].Path != "src/a.go" {
		t.Fatalf("after unviewing = %+v", marked.ViewedFiles)
	}

	var view struct {
		ViewedFiles []map[string]any `json:"viewed_files"`
	}
	a.call(http.MethodGet, base, a.member, nil, http.StatusOK, &view)
	if len(view.ViewedFiles) != 1 || view.ViewedFiles[0]["path"] != "src/a.go" {
		t.Fatalf("member's viewed files = %v", view.ViewedFiles)
	}
	a.call(http.MethodGet, base, a.owner, nil, http.StatusOK, &view)
	if len(view.ViewedFiles) != 0 {
		t.Fatalf("owner sees the member's viewed files: %v", view.ViewedFiles)
	}

	// People only, with a valid body.
	one := map[string]any{"files": []map[string]string{{"path": "src/a.go", "file_sha": "blob-a"}}, "viewed": true}
	wantStatus(t, a.request(http.MethodPut, viewedPath, a.agent, one), http.StatusForbidden)
	wantStatus(t, a.request(http.MethodPut, viewedPath, "", one), http.StatusUnauthorized)
	wantField(t, a.request(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{{"path": "a.go", "file_sha": "x"}}}), "viewed")
	wantField(t, a.request(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{}, "viewed": true}), "files")
	wantField(t, a.request(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{{"path": "../a.go"}}, "viewed": true}), "files")
	wantField(t, a.request(http.MethodPut, viewedPath, a.member, map[string]any{"files": []map[string]string{{"path": "a.go", "file_sha": "x"}}, "viewed": true, "extra": 1}), "extra")
	wantStatus(t, a.request(http.MethodPut, "/api/projects/WP/pull-requests/999/viewed-files", a.member, one), http.StatusNotFound)
	wantField(t, a.request(http.MethodPut, "/api/projects/WP/pull-requests/abc/viewed-files", a.member, one), "id")

	// The viewed-file events are recorded, which moves the event sequence, but no feed lists them.
	if sequence, err := a.store.LatestEventSequence(context.Background()); err != nil || sequence <= visibleSequence {
		t.Fatalf("latest event sequence %d, %v: the viewed-file changes recorded no events", sequence, err)
	}
	for _, path := range []string{
		"/api/events?limit=200", "/api/events?project=WP&limit=200", "/api/events?target_type=pull_request&target_id=" + fmt.Sprint(pull.ID),
		"/api/issues/" + issue.Key + "/events",
	} {
		for _, credential := range []string{a.member, a.owner, a.agent} {
			response := a.request(http.MethodGet, path, credential, nil)
			wantStatus(t, response, http.StatusOK)
			if strings.Contains(response.Body.String(), "files_viewed") || strings.Contains(response.Body.String(), "files_unviewed") {
				t.Fatalf("%s lists a viewed-file event: %s", path, response.Body)
			}
		}
	}
}

func TestPullRequestReviewReadsNeedTheApp(t *testing.T) {
	a := newAPITeam(t)
	a.project()
	a.withOptions("")
	wantStatus(t, a.deliverSigned("installation", "d-install", installationBody("created")), http.StatusAccepted)
	a.call(http.MethodPut, "/api/github/repositories/99/project", a.owner, map[string]any{"project_key": "wp"}, http.StatusOK, nil)
	wantStatus(t, a.deliverSigned("pull_request", "d-open", strings.ReplaceAll(pullBody("opened", "open", false), "abc123", reviewHead)), http.StatusAccepted)
	pull := a.pullRequestsOf(a.member, "open")[0]
	base := fmt.Sprintf("/api/projects/WP/pull-requests/%d", pull.ID)

	for _, path := range []string{"", "/files", "/file-content?ref=" + reviewHead + "&path=a.go", "/commits", "/commits/" + reviewHead + "/files"} {
		wantStatus(t, a.request(http.MethodGet, base+path, a.member, nil), http.StatusNotFound)
	}
	wantStatus(t, a.request(http.MethodPost, base+"/refresh", a.member, nil), http.StatusNotFound)

	// Viewed files live in Sparrow's database, so they need no GitHub App.
	a.call(http.MethodPut, base+"/viewed-files", a.member, map[string]any{"files": []map[string]string{{"path": "a.go", "file_sha": "x"}}, "viewed": true}, http.StatusOK, nil)
}
