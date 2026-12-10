package github

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

var (
	firstCommit  = strings.Repeat("1", 40)
	secondCommit = strings.Repeat("2", 40)
)

// commitsRoutes sets the pull request's commits, each the parent of the next, the first branching
// from the merge base. total is the commit count GitHub reports on the pull request.
func (h *harness) commitsRoutes(head string, shas []string, total int) {
	h.fake.set("GET /repos/acme/widgets/pulls/3", map[string]any{"commits": total, "changed_files": 1, "head": map[string]any{"sha": head}, "base": map[string]any{"sha": baseOid}})
	var commits []any
	parent := mergeBase
	for i, sha := range shas {
		commit := map[string]any{
			"sha": sha,
			"commit": map[string]any{
				"message":   fmt.Sprintf("Change %d\n\nWhy it changed.", i+1),
				"author":    map[string]any{"name": "Ada Lovelace", "date": "2026-12-01T10:00:00Z"},
				"committer": map[string]any{"date": "2026-12-01T11:00:00Z"},
			},
			"author":  map[string]any{"login": "ada", "avatar_url": "https://avatars.example/ada"},
			"parents": []any{map[string]any{"sha": parent}},
		}
		if i == 1 {
			commit["author"] = nil
		}
		commits = append(commits, commit)
		parent = sha
	}
	h.fake.set("GET /repos/acme/widgets/pulls/3/commits?per_page=100&page=1", commits)
}

func TestPullRequestCommitsMapGitHubsFieldsAndCache(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.commitsRoutes(longHead, []string{firstCommit, longHead}, 2)

	commits, err := h.service.ListPullRequestCommits(context.Background(), "WP", pull.ID)
	if err != nil {
		t.Fatalf("ListPullRequestCommits: %v", err)
	}
	if len(commits.Commits) != 2 || commits.Truncated || commits.HeadSHA != longHead {
		t.Fatalf("got %d commits, truncated %t, head %q", len(commits.Commits), commits.Truncated, commits.HeadSHA)
	}
	first, second := commits.Commits[0], commits.Commits[1]
	if first.SHA != firstCommit || first.ParentSHA != mergeBase || first.Message != "Change 1\n\nWhy it changed." ||
		first.Author == nil || first.Author.Login != "ada" || first.AuthorName != "Ada Lovelace" || first.AuthoredAt.IsZero() || first.CommittedAt.IsZero() {
		t.Errorf("first commit = %+v", first)
	}
	if second.ParentSHA != firstCommit || second.Author != nil || second.AuthorName != "Ada Lovelace" {
		t.Errorf("commit without a linked account = %+v", second)
	}

	before := h.fake.count("GET /repos/acme/widgets/pulls/3/commits")
	if _, err := h.service.ListPullRequestCommits(context.Background(), "WP", pull.ID); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/pulls/3/commits") != before {
		t.Fatal("the second read of the same head asked GitHub again")
	}
}

func TestPullRequestCommitsAreTruncatedPastGitHubsLimit(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.commitsRoutes(longHead, []string{firstCommit, longHead}, 300)

	commits, err := h.service.ListPullRequestCommits(context.Background(), "WP", pull.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !commits.Truncated {
		t.Fatal("a pull request with more commits than GitHub lists is not marked truncated")
	}
}

func TestPullRequestCommitFilesReadOnlyThePullRequestsCommits(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.commitsRoutes(longHead, []string{firstCommit, longHead}, 2)
	ctx := context.Background()

	var page1 []any
	for i := range 100 {
		page1 = append(page1, map[string]any{"filename": fmt.Sprintf("src/file%03d.go", i), "status": "modified", "sha": fmt.Sprintf("blob%03d", i), "additions": 1, "deletions": 1, "patch": "@@ -1 +1 @@\n-a\n+b"})
	}
	h.fake.set("GET /repos/acme/widgets/commits/"+firstCommit+"?per_page=100&page=1", map[string]any{"files": page1})
	h.fake.set("GET /repos/acme/widgets/commits/"+firstCommit+"?per_page=100&page=2", map[string]any{"files": []any{
		map[string]any{"filename": "bin/logo.png", "status": "added", "sha": "blobpng", "additions": 0, "deletions": 0},
	}})

	files, err := h.service.ListPullRequestCommitFiles(ctx, "WP", pull.ID, strings.ToUpper(firstCommit))
	if err != nil {
		t.Fatalf("ListPullRequestCommitFiles: %v", err)
	}
	if len(files.Files) != 101 || files.Truncated || files.HeadSHA != firstCommit || files.MergeBaseSHA != mergeBase {
		t.Fatalf("got %d files, truncated %t, head %q, base %q", len(files.Files), files.Truncated, files.HeadSHA, files.MergeBaseSHA)
	}
	if !files.Files[100].Binary {
		t.Errorf("binary file = %+v", files.Files[100])
	}

	before := h.fake.count("GET /repos/acme/widgets/commits/")
	if _, err := h.service.ListPullRequestCommitFiles(ctx, "WP", pull.ID, firstCommit); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/commits/") != before {
		t.Fatal("the same commit's files were read from GitHub twice")
	}

	if _, err := h.service.ListPullRequestCommitFiles(ctx, "WP", pull.ID, newHead); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("commit outside the pull request: error = %v, want not found", err)
	}
	var validation *store.ValidationError
	if _, err := h.service.ListPullRequestCommitFiles(ctx, "WP", pull.ID, "main"); !errors.As(err, &validation) || validation.Field != "sha" {
		t.Errorf("short sha: error = %v, want a sha validation error", err)
	}
}

func TestFileContentReadsAPullRequestCommitAndItsParent(t *testing.T) {
	h := newHarness(t, true)
	pull := h.reviewPull()
	h.filesRoutes(longHead, 250)
	h.commitsRoutes(longHead, []string{firstCommit, longHead}, 2)
	ctx := context.Background()

	h.fake.set("GET /repos/acme/widgets/contents/src/a.go?ref="+firstCommit, rawAnswer("package first\n"))
	if got, err := h.service.GetPullRequestFileContent(ctx, "WP", pull.ID, h.owner.ID, firstCommit, "src/a.go"); err != nil || got.Content != "package first\n" {
		t.Fatalf("commit content = %+v, %v", got, err)
	}

	_, err := h.service.GetPullRequestFileContent(ctx, "WP", pull.ID, h.owner.ID, secondCommit, "src/a.go")
	var validation *store.ValidationError
	if !errors.As(err, &validation) || validation.Field != "ref" {
		t.Fatalf("commit outside the pull request: error = %v, want ref refused", err)
	}
}
