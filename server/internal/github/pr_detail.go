package github

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	// maxFileContentBytes is the largest file the reviewer reads; a larger one is reported as too large.
	maxFileContentBytes = 2 << 20
	// maxFilePages is GitHub's limit of 3,000 changed files at 100 a page.
	maxFilePages = 30
	// maxConnectionPages bounds how many pages of threads, comments, or reviews one read follows.
	maxConnectionPages = 30
	maxPathLength      = 1024
)

var commitSHAPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)

// PullRequestDetail is what the reviewer shows around a pull request's diff: its description, the
// commits it compares, whether it can merge, and the discussion on it.
type PullRequestDetail struct {
	Author       Author          `json:"author"`
	Body         string          `json:"body"`
	BaseSHA      string          `json:"base_sha"`
	HeadSHA      string          `json:"head_sha"`
	MergeBaseSHA string          `json:"merge_base_sha"`
	Mergeable    string          `json:"mergeable"`
	MergeState   string          `json:"merge_state"`
	MergeMethods []string        `json:"merge_methods"`
	Threads      []ReviewThread  `json:"threads"`
	Comments     []Comment       `json:"comments"`
	Reviews      []ReviewSummary `json:"reviews"`
	Checks       []Check         `json:"checks"`
}

// ReviewThread is a conversation on a line or file of the diff.
type ReviewThread struct {
	ID           string    `json:"id"`
	Path         string    `json:"path"`
	Line         *int      `json:"line"`
	StartLine    *int      `json:"start_line"`
	Side         string    `json:"side"`
	StartSide    *string   `json:"start_side"`
	OriginalLine *int      `json:"original_line"`
	SubjectType  string    `json:"subject_type"`
	IsResolved   bool      `json:"is_resolved"`
	IsOutdated   bool      `json:"is_outdated"`
	Comments     []Comment `json:"comments"`
	// DiffHunk is the last few lines of the diff the thread was started on.
	DiffHunk string `json:"diff_hunk"`
}

// Comment is one comment of a review thread or of the pull request's conversation.
type Comment struct {
	ID              int64     `json:"id"`
	NodeID          string    `json:"node_id"`
	AuthorLogin     string    `json:"author_login"`
	AuthorName      string    `json:"author_name"`
	AuthorAvatarURL string    `json:"author_avatar_url"`
	Body            string    `json:"body"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
	HTMLURL         string    `json:"html_url"`
}

// ReviewSummary is a submitted review.
type ReviewSummary struct {
	ID              int64     `json:"id"`
	AuthorLogin     string    `json:"author_login"`
	AuthorName      string    `json:"author_name"`
	AuthorAvatarURL string    `json:"author_avatar_url"`
	State           string    `json:"state"`
	Body            string    `json:"body"`
	SubmittedAt     time.Time `json:"submitted_at"`
	HTMLURL         string    `json:"html_url"`
}

// Author is a GitHub account as shown to people. Name is empty when the account has none, and
// for bots.
type Author struct {
	Login     string `json:"login"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
}

// Check is a check run or commit status on the pull request's head.
type Check struct {
	// ID is the check run's ID; for a GitHub Actions check it is also the workflow job's ID.
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
	HTMLURL    string `json:"html_url"`
	// Source is the app that reported the check, such as GitHub Actions.
	Source string `json:"source"`
	// SuiteID groups the checks one workflow run reported; it is 0 for commit statuses.
	SuiteID int64 `json:"suite_id"`
	// Workflow, RunURL, and Event describe the GitHub Actions run behind the check, when the
	// App may read workflow runs.
	Workflow    string     `json:"workflow"`
	RunURL      string     `json:"run_url"`
	StartedAt   *time.Time `json:"started_at"`
	CompletedAt *time.Time `json:"completed_at"`
	Title       string     `json:"title"`
	Summary     string     `json:"summary"`
}

// PullRequestFiles lists the files a pull request changes, against its merge base.
type PullRequestFiles struct {
	HeadSHA      string            `json:"head_sha"`
	MergeBaseSHA string            `json:"merge_base_sha"`
	Truncated    bool              `json:"truncated"`
	Files        []PullRequestFile `json:"files"`
}

// PullRequestFile is one changed file. Patch is nil when GitHub sent none: for a binary file, or
// with PatchMissing when the diff was too large for GitHub to include.
type PullRequestFile struct {
	Path         string  `json:"path"`
	PreviousPath *string `json:"previous_path"`
	Status       string  `json:"status"`
	SHA          string  `json:"sha"`
	Additions    int     `json:"additions"`
	Deletions    int     `json:"deletions"`
	Patch        *string `json:"patch"`
	PatchMissing bool    `json:"patch_missing"`
	Binary       bool    `json:"binary"`
}

// FileContent is a file of the repository at one commit. Content is empty for a binary or
// too large file.
type FileContent struct {
	Path     string `json:"path"`
	Ref      string `json:"ref"`
	Content  string `json:"content"`
	Binary   bool   `json:"binary"`
	TooLarge bool   `json:"too_large"`
}

// PullRequestView is a stored pull request with its live detail and the viewing person's
// viewed files.
type PullRequestView struct {
	PullRequest store.GitHubPullRequest  `json:"pull_request"`
	Detail      *PullRequestDetail       `json:"detail"`
	ViewedFiles []store.GitHubViewedFile `json:"viewed_files"`
}

// pullTarget loads a project's stored pull request and the repository to read it from. It fails
// when the GitHub App is off or is not installed on the repository.
func (s *Service) pullTarget(ctx context.Context, projectKey string, pullID int64) (store.GitHubPullRequest, store.GitHubRepository, error) {
	if err := s.requireApp(); err != nil {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, err
	}
	pr, err := s.store.GetGitHubPullRequestForProject(ctx, projectKey, pullID)
	if err != nil {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, err
	}
	repository, err := s.store.GetGitHubRepository(ctx, pr.RepositoryID)
	if err != nil {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, fmt.Errorf("load repository of pull request %d: %w", pullID, err)
	}
	if repository.InstallationID == 0 {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, store.Refuse(store.ErrConflict, "the GitHub App is not installed on %s", repository.FullName)
	}
	return pr, repository, nil
}

// GetPullRequestDetail returns a project's pull request with its detail from GitHub, cached for
// a minute or until a webhook says it changed, and the person's viewed files.
func (s *Service) GetPullRequestDetail(ctx context.Context, projectKey string, pullID int64, personID string) (PullRequestView, error) {
	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return PullRequestView{}, err
	}

	var (
		wg          sync.WaitGroup
		detail      *PullRequestDetail
		detailErr   error
		viewed      []store.GitHubViewedFile
		viewedError error
	)
	wg.Go(func() { detail, detailErr = s.pullDetail(ctx, repository, pr.Number) })
	wg.Go(func() { viewed, viewedError = s.store.ListGitHubPullRequestViewedFiles(ctx, pullID, personID) })
	wg.Wait()

	if err := errors.Join(detailErr, viewedError); err != nil {
		return PullRequestView{}, fmt.Errorf("read pull request %s#%d: %w", repository.FullName, pr.Number, err)
	}
	return PullRequestView{PullRequest: pr, Detail: detail, ViewedFiles: viewed}, nil
}

// RefreshPullRequest reads a pull request from GitHub again, bypassing the cache, saves what
// changed with an event, and returns the fresh view. The reviewer calls it right after a change
// made through `gh`, so the change shows without waiting for GitHub's webhook.
func (s *Service) RefreshPullRequest(ctx context.Context, projectKey string, pullID int64, personID string) (PullRequestView, error) {
	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return PullRequestView{}, err
	}
	s.cache.evictPullRequest(repository.ID, pr.Number)

	base := repositoryPath(repository.FullName)
	number := strconv.Itoa(pr.Number)
	var pull pullPayload
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base+"/pulls/"+number, &pull); err != nil {
		return PullRequestView{}, fmt.Errorf("refresh pull request %s#%d: %w", repository.FullName, pr.Number, err)
	}
	var submitted []reviewPayload
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base+"/pulls/"+number+"/reviews?per_page="+strconv.Itoa(pageSize), &submitted); err != nil {
		return PullRequestView{}, fmt.Errorf("refresh reviews of %s#%d: %w", repository.FullName, pr.Number, err)
	}
	reviews := make([]store.GitHubReviewInput, 0, len(submitted))
	for _, review := range submitted {
		if input, ok := review.input(); ok {
			reviews = append(reviews, input)
		}
	}

	change, err := s.store.RefreshGitHubPullRequest(ctx, pull.input(repository), reviews)
	if err != nil {
		return PullRequestView{}, err
	}
	if change.Kind != "" {
		s.notify(ctx, store.GitHubPullRequestChange{PullRequest: change.PullRequest, Kind: change.Kind})
	}
	if pr.HeadSHA != pull.Head.SHA && pull.State == "open" {
		if err := s.refreshChecks(ctx, repository.ID, pull.Head.SHA); err != nil {
			s.logger.ErrorContext(ctx, "refresh pull request checks", "repository", repository.FullName, "number", pr.Number, "error", err)
		}
	}
	return s.GetPullRequestDetail(ctx, projectKey, pullID, personID)
}

// ListPullRequestFiles returns the files a project's pull request changes at its head, from the
// cache when that head was read before.
func (s *Service) ListPullRequestFiles(ctx context.Context, projectKey string, pullID int64) (*PullRequestFiles, error) {
	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return nil, err
	}
	return s.pullFiles(ctx, repository, pr.Number, pr.HeadSHA)
}

// GetPullRequestFileContent returns a file of the pull request's repository at ref, which must be
// the pull request's merge base or head, one of its commits or their parents, or a head the
// person marked files viewed at. path is
// relative to the repository root.
func (s *Service) GetPullRequestFileContent(ctx context.Context, projectKey string, pullID int64, personID, ref, path string) (FileContent, error) {
	ref = strings.ToLower(ref)
	if !commitSHAPattern.MatchString(ref) {
		return FileContent{}, &store.ValidationError{Field: "ref", Message: "must be a full 40-character commit SHA"}
	}
	if err := validateFilePath(path); err != nil {
		return FileContent{}, err
	}

	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return FileContent{}, err
	}
	if err := s.requireReadableRef(ctx, repository, pr, personID, ref); err != nil {
		return FileContent{}, err
	}

	key := contentKey{repositoryID: repository.ID, commitSHA: ref, path: path}
	content, ok := s.cache.contents.get(key)
	if !ok {
		content, err = coalesced(ctx, &s.cache.flights, key, func(ctx context.Context) (FileContent, error) {
			content, err := s.fetchContent(ctx, repository, ref, path)
			if err != nil {
				return FileContent{}, err
			}
			s.cache.contents.put(key, content, len(content.Content)+len(path)+128)
			return content, nil
		})
		if err != nil {
			return FileContent{}, err
		}
	}
	content.Path, content.Ref = path, ref
	return content, nil
}

// validateFilePath refuses a path that is not a plain relative path inside the repository.
func validateFilePath(path string) error {
	invalid := func(message string) error { return &store.ValidationError{Field: "path", Message: message} }
	switch {
	case path == "":
		return invalid("is required")
	case len(path) > maxPathLength:
		return invalid(fmt.Sprintf("must be at most %d bytes", maxPathLength))
	case !utf8.ValidString(path) || strings.IndexFunc(path, unicode.IsControl) >= 0 || strings.Contains(path, `\`):
		return invalid("must not contain control characters or backslashes")
	case strings.HasPrefix(path, "/"):
		return invalid("must be relative to the repository root")
	}
	for _, segment := range strings.Split(path, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return invalid("must not contain empty, . or .. segments")
		}
	}
	return nil
}

// requireReadableRef refuses a ref other than the pull request's head, its merge base, one of its
// commits or their first parents, or a head the person marked files viewed at, so the endpoint
// cannot read arbitrary commits.
func (s *Service) requireReadableRef(ctx context.Context, repository store.GitHubRepository, pr store.GitHubPullRequest, personID, ref string) error {
	if ref == pr.HeadSHA {
		return nil
	}

	viewed, err := s.store.ListGitHubPullRequestViewedFiles(ctx, pr.ID, personID)
	if err != nil {
		return err
	}
	if slices.ContainsFunc(viewed, func(file store.GitHubViewedFile) bool { return file.HeadSHA == ref }) {
		return nil
	}

	files, err := s.pullFiles(ctx, repository, pr.Number, pr.HeadSHA)
	if err != nil {
		return err
	}
	if ref == files.MergeBaseSHA || ref == files.HeadSHA {
		return nil
	}

	// A commit's diff reads the commit and its parent.
	commits, err := s.pullCommits(ctx, repository, pr.Number, pr.HeadSHA)
	if err != nil {
		return err
	}
	for _, commit := range commits.Commits {
		if ref == commit.SHA || ref == commit.ParentSHA {
			return nil
		}
	}
	return &store.ValidationError{Field: "ref", Message: "must be the pull request's head, its merge base, one of its commits or their parents, or a head you viewed files at"}
}

// pullDetail returns a pull request's detail from the cache, or reads it from GitHub. Callers
// that arrive during a read share it.
func (s *Service) pullDetail(ctx context.Context, repository store.GitHubRepository, number int) (*PullRequestDetail, error) {
	key := detailKey{repositoryID: repository.ID, number: number}
	if detail, ok := s.cache.details.get(key); ok {
		return detail, nil
	}

	return coalesced(ctx, &s.cache.flights, key, func(ctx context.Context) (*PullRequestDetail, error) {
		evictions := s.cache.evictions.Load()
		detail, err := s.fetchDetail(ctx, repository, number)
		if err != nil {
			return nil, err
		}

		// A webhook that arrived while GitHub was being read may have made the answer stale.
		if s.cache.evictions.Load() == evictions {
			encoded, err := json.Marshal(detail)
			if err != nil {
				return nil, fmt.Errorf("size pull request detail: %w", err)
			}
			s.cache.details.put(key, detail, len(encoded))
		}
		return detail, nil
	})
}

// pullFiles returns a pull request's changed files from the cache, or reads them from GitHub.
// headSHA is the head Sparrow has stored; the files are cached under the head GitHub reports
// as well, which is the one that was read.
func (s *Service) pullFiles(ctx context.Context, repository store.GitHubRepository, number int, headSHA string) (*PullRequestFiles, error) {
	key := filesKey{repositoryID: repository.ID, number: number, headSHA: headSHA}
	if files, ok := s.cache.files.get(key); ok {
		return files, nil
	}

	return coalesced(ctx, &s.cache.flights, key, func(ctx context.Context) (*PullRequestFiles, error) {
		files, err := s.fetchFiles(ctx, repository, number)
		if err != nil {
			return nil, err
		}

		size := filesSize(files)
		s.cache.files.put(filesKey{repositoryID: repository.ID, number: number, headSHA: files.HeadSHA}, files, size)
		s.cache.files.put(key, files, size)
		return files, nil
	})
}

// prewarm reads the files and detail of a pull request's new head in the background, so the
// reviewer opens it from the cache. It skips the work when too many reads are already running.
func (s *Service) prewarm(ctx context.Context, repositoryID int64, number int, headSHA string) {
	if s.app == nil || headSHA == "" {
		return
	}
	select {
	case s.cache.warming <- struct{}{}:
	default:
		return
	}

	background := context.WithoutCancel(ctx)
	s.jobs.Go(func() {
		defer func() { <-s.cache.warming }()
		ctx, cancel := context.WithTimeout(background, backgroundSyncTimeout)
		defer cancel()

		repository, err := s.store.GetGitHubRepository(ctx, repositoryID)
		if err != nil || repository.InstallationID == 0 || repository.ProjectID == "" {
			return
		}
		if _, err := s.pullFiles(ctx, repository, number, headSHA); err != nil {
			s.logger.ErrorContext(ctx, "pre-warm pull request files", "repository", repository.FullName, "number", number, "error", err)
		}
		if _, err := s.pullDetail(ctx, repository, number); err != nil {
			s.logger.ErrorContext(ctx, "pre-warm pull request detail", "repository", repository.FullName, "number", number, "error", err)
		}
	})
}

// mergeBase asks GitHub for the commit a pull request branched from. GitHub's diff is against
// it, not against the base branch's tip, so the old side of a diff must be read at it.
func (s *Service) mergeBase(ctx context.Context, repository store.GitHubRepository, baseSHA, headSHA string) (string, error) {
	var comparison struct {
		MergeBaseCommit struct {
			SHA string `json:"sha"`
		} `json:"merge_base_commit"`
	}
	path := repositoryPath(repository.FullName) + "/compare/" + url.PathEscape(baseSHA) + "..." + url.PathEscape(headSHA) + "?per_page=1"
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &comparison); err != nil {
		return "", fmt.Errorf("find merge base of %s: %w", repository.FullName, err)
	}
	if comparison.MergeBaseCommit.SHA == "" {
		return "", fmt.Errorf("find merge base of %s: GitHub sent none", repository.FullName)
	}
	return comparison.MergeBaseCommit.SHA, nil
}

// fetchFiles reads a pull request's head and base, its merge base, and every page of its files.
func (s *Service) fetchFiles(ctx context.Context, repository store.GitHubRepository, number int) (*PullRequestFiles, error) {
	base := repositoryPath(repository.FullName) + "/pulls/" + strconv.Itoa(number)

	var pull struct {
		ChangedFiles int `json:"changed_files"`
		Head         struct {
			SHA string `json:"sha"`
		} `json:"head"`
		Base struct {
			SHA string `json:"sha"`
		} `json:"base"`
	}
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base, &pull); err != nil {
		return nil, fmt.Errorf("read pull request %s#%d: %w", repository.FullName, number, err)
	}
	mergeBase, err := s.mergeBase(ctx, repository, pull.Base.SHA, pull.Head.SHA)
	if err != nil {
		return nil, err
	}

	result := &PullRequestFiles{HeadSHA: pull.Head.SHA, MergeBaseSHA: mergeBase, Files: []PullRequestFile{}}
	for page := 1; page <= maxFilePages; page++ {
		var listed []changedFile
		path := base + "/files?per_page=" + strconv.Itoa(pageSize) + "&page=" + strconv.Itoa(page)
		if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &listed); err != nil {
			return nil, fmt.Errorf("list files of %s#%d: %w", repository.FullName, number, err)
		}

		for _, item := range listed {
			result.Files = append(result.Files, item.convert())
		}
		if len(listed) < pageSize {
			break
		}
	}
	result.Truncated = pull.ChangedFiles > len(result.Files)
	return result, nil
}

// changedFile is a file as GitHub lists it among a pull request's or a commit's changes.
type changedFile struct {
	Filename         string  `json:"filename"`
	PreviousFilename string  `json:"previous_filename"`
	Status           string  `json:"status"`
	SHA              string  `json:"sha"`
	Additions        int     `json:"additions"`
	Deletions        int     `json:"deletions"`
	Patch            *string `json:"patch"`
}

// convert tells a binary file, a file whose patch GitHub left out, and a rename without changes
// apart, since GitHub sends none of them a patch.
func (item changedFile) convert() PullRequestFile {
	file := PullRequestFile{Path: item.Filename, Status: item.Status, SHA: item.SHA, Additions: item.Additions, Deletions: item.Deletions}
	if item.PreviousFilename != "" {
		previous := item.PreviousFilename
		file.PreviousPath = &previous
	}
	switch {
	case item.Patch != nil:
		file.Patch = item.Patch
	case item.Additions+item.Deletions == 0 && item.Status == "renamed":
		// A rename without changes has no patch and nothing to show.
	case item.Additions+item.Deletions == 0:
		file.Binary = true
	default:
		file.PatchMissing = true
	}
	return file
}

// fetchContent reads a file at a commit. A file over the size limit comes back as too large, and
// one that is not UTF-8 text as binary, both without content.
func (s *Service) fetchContent(ctx context.Context, repository store.GitHubRepository, commitSHA, path string) (FileContent, error) {
	segments := strings.Split(path, "/")
	for i, segment := range segments {
		segments[i] = url.PathEscape(segment)
	}
	apiPath := repositoryPath(repository.FullName) + "/contents/" + strings.Join(segments, "/") + "?ref=" + url.QueryEscape(commitSHA)

	raw, err := s.app.getRawAsInstallation(ctx, repository.InstallationID, apiPath, maxFileContentBytes)
	var apiErr *APIError
	switch {
	case errors.Is(err, ErrTooLarge):
		return FileContent{TooLarge: true}, nil
	case errors.As(err, &apiErr) && apiErr.Status == http.StatusNotFound:
		return FileContent{}, store.Refuse(store.ErrNotFound, "%s does not exist at commit %s", path, commitSHA)
	case errors.As(err, &apiErr) && apiErr.Status == http.StatusForbidden && strings.Contains(strings.ToLower(apiErr.Message), "too large"):
		return FileContent{TooLarge: true}, nil
	case err != nil:
		return FileContent{}, fmt.Errorf("read %s of %s: %w", path, repository.FullName, err)
	}

	if bytes.IndexByte(raw, 0) >= 0 || !utf8.Valid(raw) {
		return FileContent{Binary: true}, nil
	}
	return FileContent{Content: string(raw)}, nil
}

type pageInfo struct {
	HasNextPage bool   `json:"hasNextPage"`
	EndCursor   string `json:"endCursor"`
}

type connection[T any] struct {
	PageInfo pageInfo `json:"pageInfo"`
	Nodes    []T      `json:"nodes"`
}

type graphQLAuthor struct {
	Login     string `json:"login"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
}

type graphQLComment struct {
	DiffHunk   string         `json:"diffHunk"`
	DatabaseID int64          `json:"databaseId"`
	ID         string         `json:"id"`
	Author     *graphQLAuthor `json:"author"`
	Body       string         `json:"body"`
	CreatedAt  time.Time      `json:"createdAt"`
	UpdatedAt  time.Time      `json:"updatedAt"`
	URL        string         `json:"url"`
}

type graphQLThread struct {
	ID            string                     `json:"id"`
	Path          string                     `json:"path"`
	Line          *int                       `json:"line"`
	StartLine     *int                       `json:"startLine"`
	OriginalLine  *int                       `json:"originalLine"`
	DiffSide      string                     `json:"diffSide"`
	StartDiffSide *string                    `json:"startDiffSide"`
	SubjectType   string                     `json:"subjectType"`
	IsResolved    bool                       `json:"isResolved"`
	IsOutdated    bool                       `json:"isOutdated"`
	Comments      connection[graphQLComment] `json:"comments"`
}

type graphQLReview struct {
	DatabaseID  int64          `json:"databaseId"`
	Author      *graphQLAuthor `json:"author"`
	State       string         `json:"state"`
	Body        string         `json:"body"`
	SubmittedAt *time.Time     `json:"submittedAt"`
	URL         string         `json:"url"`
}

// graphQLPull is the part of a pull request the detail query reads. A page query fills only the
// connection it asked for.
type graphQLPull struct {
	Author           *graphQLAuthor              `json:"author"`
	Body             string                      `json:"body"`
	BaseRefOid       string                      `json:"baseRefOid"`
	HeadRefOid       string                      `json:"headRefOid"`
	Mergeable        string                      `json:"mergeable"`
	MergeStateStatus string                      `json:"mergeStateStatus"`
	ReviewThreads    *connection[graphQLThread]  `json:"reviewThreads"`
	Comments         *connection[graphQLComment] `json:"comments"`
	Reviews          *connection[graphQLReview]  `json:"reviews"`
}

type graphQLRepository struct {
	MergeCommitAllowed bool         `json:"mergeCommitAllowed"`
	SquashMergeAllowed bool         `json:"squashMergeAllowed"`
	RebaseMergeAllowed bool         `json:"rebaseMergeAllowed"`
	PullRequest        *graphQLPull `json:"pullRequest"`
}

type graphQLAnswer struct {
	Data struct {
		Repository *graphQLRepository `json:"repository"`
		Node       *struct {
			Comments *connection[graphQLComment] `json:"comments"`
		} `json:"node"`
	} `json:"data"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

const (
	authorFields  = `author { login avatarUrl ... on User { name } }`
	commentFields = `databaseId id ` + authorFields + ` body createdAt updatedAt url`
	threadFields  = `id path line startLine originalLine diffSide startDiffSide subjectType isResolved isOutdated
		comments(first: 100) { pageInfo { hasNextPage endCursor } nodes { diffHunk ` + commentFields + ` } }`
	reviewFields = `databaseId ` + authorFields + ` state body submittedAt url`

	detailQuery = `query($owner: String!, $name: String!, $number: Int!) {
		repository(owner: $owner, name: $name) {
			mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
			pullRequest(number: $number) {
				` + authorFields + ` body baseRefOid headRefOid mergeable mergeStateStatus
				reviewThreads(first: 100) { pageInfo { hasNextPage endCursor } nodes { ` + threadFields + ` } }
				comments(first: 100) { pageInfo { hasNextPage endCursor } nodes { ` + commentFields + ` } }
				reviews(first: 100) { pageInfo { hasNextPage endCursor } nodes { ` + reviewFields + ` } }
			}
		}
	}`

	// pageQuery reads the next page of one connection of the pull request: %[1]s names it and %[2]s lists its fields.
	pageQuery = `query($owner: String!, $name: String!, $number: Int!, $after: String!) {
		repository(owner: $owner, name: $name) {
			pullRequest(number: $number) {
				%[1]s(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { %[2]s } }
			}
		}
	}`

	threadCommentsQuery = `query($id: ID!, $after: String!) {
		node(id: $id) {
			... on PullRequestReviewThread {
				comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ` + commentFields + ` } }
			}
		}
	}`
)

// graphQL sends a query as the installation and returns its answer. A GraphQL error, which GitHub
// sends with status 200, fails the call.
func (s *Service) graphQL(ctx context.Context, installationID int64, query string, variables map[string]any) (*graphQLAnswer, error) {
	var answer graphQLAnswer
	if err := s.app.postAsInstallation(ctx, installationID, "/graphql", map[string]any{"query": query, "variables": variables}, &answer); err != nil {
		return nil, err
	}
	if len(answer.Errors) > 0 {
		messages := make([]string, 0, len(answer.Errors))
		for _, failure := range answer.Errors {
			messages = append(messages, failure.Message)
		}
		return nil, fmt.Errorf("GitHub GraphQL: %s", strings.Join(messages, "; "))
	}
	return &answer, nil
}

// followConnection reads the pages after the first of a connection of the pull request, up to the
// page limit, and returns all its nodes.
func followConnection[T any](first connection[T], next func(after string) (connection[T], error)) ([]T, error) {
	nodes := first.Nodes
	info := first.PageInfo
	for page := 1; info.HasNextPage && info.EndCursor != "" && page < maxConnectionPages; page++ {
		following, err := next(info.EndCursor)
		if err != nil {
			return nil, err
		}
		nodes = append(nodes, following.Nodes...)
		info = following.PageInfo
	}
	return nodes, nil
}

// fetchDetail reads a pull request from GitHub: its description, merge state, review threads,
// conversation, and reviews in GraphQL, then its merge base and checks.
func (s *Service) fetchDetail(ctx context.Context, repository store.GitHubRepository, number int) (*PullRequestDetail, error) {
	owner, name, _ := strings.Cut(repository.FullName, "/")
	variables := map[string]any{"owner": owner, "name": name, "number": number}

	answer, err := s.graphQL(ctx, repository.InstallationID, detailQuery, variables)
	if err != nil {
		return nil, fmt.Errorf("read pull request %s#%d: %w", repository.FullName, number, err)
	}
	repo := answer.Data.Repository
	if repo == nil || repo.PullRequest == nil || repo.PullRequest.ReviewThreads == nil || repo.PullRequest.Comments == nil || repo.PullRequest.Reviews == nil {
		return nil, store.Refuse(store.ErrNotFound, "GitHub has no pull request %s#%d", repository.FullName, number)
	}
	pull := repo.PullRequest

	page := func(connectionName, fields string, after string) (*graphQLPull, error) {
		pageVariables := map[string]any{"owner": owner, "name": name, "number": number, "after": after}
		answer, err := s.graphQL(ctx, repository.InstallationID, fmt.Sprintf(pageQuery, connectionName, fields), pageVariables)
		if err != nil {
			return nil, fmt.Errorf("read %s of %s#%d: %w", connectionName, repository.FullName, number, err)
		}
		if answer.Data.Repository == nil || answer.Data.Repository.PullRequest == nil {
			return nil, store.Refuse(store.ErrNotFound, "GitHub has no pull request %s#%d", repository.FullName, number)
		}
		return answer.Data.Repository.PullRequest, nil
	}

	threads, err := followConnection(*pull.ReviewThreads, func(after string) (connection[graphQLThread], error) {
		next, err := page("reviewThreads", threadFields, after)
		if err != nil {
			return connection[graphQLThread]{}, err
		}
		if next.ReviewThreads == nil {
			return connection[graphQLThread]{}, errors.New("GitHub sent no review threads page")
		}
		return *next.ReviewThreads, nil
	})
	if err != nil {
		return nil, err
	}
	comments, err := followConnection(*pull.Comments, func(after string) (connection[graphQLComment], error) {
		next, err := page("comments", commentFields, after)
		if err != nil {
			return connection[graphQLComment]{}, err
		}
		if next.Comments == nil {
			return connection[graphQLComment]{}, errors.New("GitHub sent no comments page")
		}
		return *next.Comments, nil
	})
	if err != nil {
		return nil, err
	}
	reviews, err := followConnection(*pull.Reviews, func(after string) (connection[graphQLReview], error) {
		next, err := page("reviews", reviewFields, after)
		if err != nil {
			return connection[graphQLReview]{}, err
		}
		if next.Reviews == nil {
			return connection[graphQLReview]{}, errors.New("GitHub sent no reviews page")
		}
		return *next.Reviews, nil
	})
	if err != nil {
		return nil, err
	}

	detail := &PullRequestDetail{
		Author:       toAuthor(pull.Author),
		Body:         pull.Body,
		BaseSHA:      pull.BaseRefOid,
		HeadSHA:      pull.HeadRefOid,
		Mergeable:    mergeableState(pull.Mergeable),
		MergeState:   mergeStateName(pull.MergeStateStatus),
		MergeMethods: mergeMethods(repo),
		Threads:      make([]ReviewThread, 0, len(threads)),
		Comments:     convertComments(comments),
		Reviews:      make([]ReviewSummary, 0, len(reviews)),
		Checks:       []Check{},
	}
	for _, thread := range threads {
		converted, err := s.convertThread(ctx, repository, thread)
		if err != nil {
			return nil, err
		}
		if converted != nil {
			detail.Threads = append(detail.Threads, *converted)
		}
	}
	for _, review := range reviews {
		if review.DatabaseID == 0 || strings.EqualFold(review.State, "pending") || review.SubmittedAt == nil {
			continue
		}
		author := toAuthor(review.Author)
		detail.Reviews = append(detail.Reviews, ReviewSummary{
			ID: review.DatabaseID, AuthorLogin: author.Login, AuthorName: author.Name, AuthorAvatarURL: author.AvatarURL,
			State: strings.ToLower(review.State),
			Body:  review.Body, SubmittedAt: *review.SubmittedAt, HTMLURL: review.URL,
		})
	}

	// The merge base and the checks do not depend on each other, so they are read together.
	var (
		wg       sync.WaitGroup
		baseErr  error
		checkErr error
	)
	wg.Go(func() { detail.MergeBaseSHA, baseErr = s.mergeBase(ctx, repository, pull.BaseRefOid, pull.HeadRefOid) })
	wg.Go(func() { detail.Checks, checkErr = s.readChecks(ctx, repository, pull.HeadRefOid) })
	wg.Wait()
	if baseErr != nil {
		return nil, baseErr
	}
	if checkErr != nil {
		s.logger.ErrorContext(ctx, "read pull request checks", "repository", repository.FullName, "number", number, "error", checkErr)
		detail.Checks = []Check{}
	}
	return detail, nil
}

// convertThread converts a review thread, reading the rest of its comments when it has more than
// one page. A thread with no comments is dropped.
func (s *Service) convertThread(ctx context.Context, repository store.GitHubRepository, thread graphQLThread) (*ReviewThread, error) {
	if thread.ID == "" {
		return nil, nil
	}

	comments, err := followConnection(thread.Comments, func(after string) (connection[graphQLComment], error) {
		answer, err := s.graphQL(ctx, repository.InstallationID, threadCommentsQuery, map[string]any{"id": thread.ID, "after": after})
		if err != nil {
			return connection[graphQLComment]{}, fmt.Errorf("read comments of review thread: %w", err)
		}
		if answer.Data.Node == nil || answer.Data.Node.Comments == nil {
			return connection[graphQLComment]{}, errors.New("read comments of review thread: GitHub sent no page")
		}
		return *answer.Data.Node.Comments, nil
	})
	if err != nil {
		return nil, err
	}
	converted := convertComments(comments)
	if len(converted) == 0 {
		return nil, nil
	}

	var startSide *string
	if thread.StartDiffSide != nil {
		side := strings.ToUpper(*thread.StartDiffSide)
		startSide = &side
	}
	subject := strings.ToLower(thread.SubjectType)
	if subject != "file" {
		subject = "line"
	}
	side := strings.ToUpper(thread.DiffSide)
	if side != "LEFT" {
		side = "RIGHT"
	}
	return &ReviewThread{
		ID: thread.ID, Path: thread.Path, Line: thread.Line, StartLine: thread.StartLine, Side: side, StartSide: startSide,
		OriginalLine: thread.OriginalLine, SubjectType: subject, IsResolved: thread.IsResolved, IsOutdated: thread.IsOutdated,
		Comments: converted,
		DiffHunk: lastLines(comments[0].DiffHunk, hunkLines),
	}, nil
}

// hunkLines is how many diff lines are kept above a thread, as GitHub shows in its conversation.
const hunkLines = 4

// lastLines returns the last n lines of a diff hunk, without its @@ header.
func lastLines(hunk string, n int) string {
	lines := strings.Split(strings.TrimRight(hunk, "\n"), "\n")
	if len(lines) > 0 && strings.HasPrefix(lines[0], "@@") {
		lines = lines[1:]
	}
	return strings.Join(lines[max(len(lines)-n, 0):], "\n")
}

// toAuthor converts a GraphQL author, naming a deleted account "ghost" as GitHub does.
func toAuthor(author *graphQLAuthor) Author {
	if author == nil || author.Login == "" {
		return Author{Login: "ghost"}
	}
	return Author{Login: author.Login, Name: author.Name, AvatarURL: author.AvatarURL}
}

// convertComments converts GraphQL comments, leaving out the empty nodes GitHub sends for
// comments it cannot show.
func convertComments(comments []graphQLComment) []Comment {
	converted := make([]Comment, 0, len(comments))
	for _, comment := range comments {
		if comment.ID == "" {
			continue
		}
		author := toAuthor(comment.Author)
		converted = append(converted, Comment{
			ID: comment.DatabaseID, NodeID: comment.ID,
			AuthorLogin: author.Login, AuthorName: author.Name, AuthorAvatarURL: author.AvatarURL,
			Body: comment.Body, CreatedAt: comment.CreatedAt, UpdatedAt: comment.UpdatedAt, HTMLURL: comment.URL,
		})
	}
	return converted
}

// mergeableState names GraphQL's mergeable value as mergeable, conflicting, or unknown.
func mergeableState(value string) string {
	switch strings.ToLower(value) {
	case "mergeable":
		return "mergeable"
	case "conflicting":
		return "conflicting"
	default:
		return "unknown"
	}
}

// mergeStateName lowercases GraphQL's mergeStateStatus, and reports any value Sparrow does not
// know as unknown.
func mergeStateName(value string) string {
	state := strings.ToLower(value)
	switch state {
	case "clean", "blocked", "behind", "dirty", "draft", "has_hooks", "unknown", "unstable":
		return state
	default:
		return "unknown"
	}
}

// mergeMethods lists the ways the repository allows a pull request to be merged.
func mergeMethods(repository *graphQLRepository) []string {
	methods := []string{}
	if repository.MergeCommitAllowed {
		methods = append(methods, "merge")
	}
	if repository.SquashMergeAllowed {
		methods = append(methods, "squash")
	}
	if repository.RebaseMergeAllowed {
		methods = append(methods, "rebase")
	}
	return methods
}

// maxCheckPages bounds how many pages of check runs are read, 100 runs each.
const maxCheckPages = 5

// maxCheckSummary caps the Markdown a check run reports, since a run can send up to 64 KB.
const maxCheckSummary = 4000

// readChecks reads the check runs and commit statuses of a commit, and the workflow runs that
// name the GitHub Actions checks.
func (s *Service) readChecks(ctx context.Context, repository store.GitHubRepository, sha string) ([]Check, error) {
	base := repositoryPath(repository.FullName) + "/commits/" + url.PathEscape(sha)

	type checkRunPayload struct {
		ID          int64      `json:"id"`
		Name        string     `json:"name"`
		Status      string     `json:"status"`
		Conclusion  string     `json:"conclusion"`
		HTMLURL     string     `json:"html_url"`
		StartedAt   *time.Time `json:"started_at"`
		CompletedAt *time.Time `json:"completed_at"`
		App         *struct {
			Name string `json:"name"`
		} `json:"app"`
		CheckSuite *struct {
			ID int64 `json:"id"`
		} `json:"check_suite"`
		Output struct {
			Title   string `json:"title"`
			Summary string `json:"summary"`
		} `json:"output"`
	}
	var runs struct {
		CheckRuns []checkRunPayload `json:"check_runs"`
	}
	for page := 1; page <= maxCheckPages; page++ {
		path := base + "/check-runs?per_page=100"
		if page > 1 {
			path += "&page=" + strconv.Itoa(page)
		}
		var list struct {
			CheckRuns []checkRunPayload `json:"check_runs"`
		}
		if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &list); err != nil {
			return nil, fmt.Errorf("read check runs of %s: %w", repository.FullName, err)
		}
		runs.CheckRuns = append(runs.CheckRuns, list.CheckRuns...)
		if len(list.CheckRuns) < 100 {
			break
		}
	}
	var combined struct {
		Statuses []struct {
			Context   string `json:"context"`
			State     string `json:"state"`
			TargetURL string `json:"target_url"`
		} `json:"statuses"`
	}
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base+"/status", &combined); err != nil {
		return nil, fmt.Errorf("read commit statuses of %s: %w", repository.FullName, err)
	}
	workflows, err := s.readWorkflowRuns(ctx, repository, sha)
	if err != nil {
		return nil, err
	}

	checks := make([]Check, 0, len(runs.CheckRuns)+len(combined.Statuses))
	for _, run := range runs.CheckRuns {
		check := Check{
			ID: run.ID, Name: run.Name, Status: run.Status, Conclusion: run.Conclusion, HTMLURL: run.HTMLURL,
			StartedAt: run.StartedAt, CompletedAt: run.CompletedAt,
			Title: run.Output.Title, Summary: truncateRunes(run.Output.Summary, maxCheckSummary),
		}
		if run.App != nil {
			check.Source = run.App.Name
		}
		if run.CheckSuite != nil {
			check.SuiteID = run.CheckSuite.ID
			if workflow, ok := workflows[run.CheckSuite.ID]; ok {
				check.Workflow, check.RunURL = workflow.Name, workflow.HTMLURL
			}
		}
		checks = append(checks, check)
	}
	for _, status := range combined.Statuses {
		check := Check{Name: status.Context, Status: "completed", HTMLURL: status.TargetURL, Source: "Commit status"}
		switch status.State {
		case "success":
			check.Conclusion = "success"
		case "failure", "error":
			check.Conclusion = "failure"
		default:
			check.Status = "in_progress"
		}
		checks = append(checks, check)
	}
	return checks, nil
}

type workflowRun struct {
	Name    string `json:"name"`
	HTMLURL string `json:"html_url"`
}

// readWorkflowRuns lists the workflow runs of a commit by the check suite each belongs to. Naming
// the workflows needs the App's optional read access to Actions, so a refusal leaves the checks
// without workflow names rather than failing the read.
func (s *Service) readWorkflowRuns(ctx context.Context, repository store.GitHubRepository, sha string) (map[int64]workflowRun, error) {
	var list struct {
		WorkflowRuns []struct {
			workflowRun
			CheckSuiteID int64 `json:"check_suite_id"`
		} `json:"workflow_runs"`
	}
	path := repositoryPath(repository.FullName) + "/actions/runs?per_page=100&head_sha=" + url.QueryEscape(sha)
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &list); err != nil {
		var apiErr *APIError
		if errors.As(err, &apiErr) && (apiErr.Status == http.StatusNotFound || apiErr.Status == http.StatusForbidden && !rateLimited(apiErr)) {
			return map[int64]workflowRun{}, nil
		}
		return nil, fmt.Errorf("read workflow runs of %s: %w", repository.FullName, err)
	}

	runs := make(map[int64]workflowRun, len(list.WorkflowRuns))
	for _, run := range list.WorkflowRuns {
		runs[run.CheckSuiteID] = run.workflowRun
	}
	return runs, nil
}

// truncateRunes shortens text to at most limit characters, ending it with an ellipsis.
func truncateRunes(text string, limit int) string {
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + "…"
}

// ReviewThreads returns a stored pull request's review threads, read through the same cache as
// the reviewer, and the head commit they were read at.
func (s *Service) ReviewThreads(ctx context.Context, pr store.GitHubPullRequest) (string, []ReviewThread, error) {
	if err := s.requireApp(); err != nil {
		return "", nil, err
	}
	repository, err := s.store.GetGitHubRepository(ctx, pr.RepositoryID)
	if err != nil {
		return "", nil, fmt.Errorf("load repository of pull request %d: %w", pr.ID, err)
	}
	if repository.InstallationID == 0 {
		return "", nil, store.Refuse(store.ErrConflict, "the GitHub App is not installed on %s", repository.FullName)
	}

	detail, err := s.pullDetail(ctx, repository, pr.Number)
	if err != nil {
		return "", nil, fmt.Errorf("read review threads of %s#%d: %w", repository.FullName, pr.Number, err)
	}
	return detail.HeadSHA, detail.Threads, nil
}
