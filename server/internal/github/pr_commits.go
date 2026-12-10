package github

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// maxCommitPages is GitHub's limit of 250 listed commits on a pull request, at 100 a page.
const maxCommitPages = 3

// PullRequestCommits lists a pull request's commits at one head, oldest first. Truncated is set
// when the pull request has more commits than GitHub lists.
type PullRequestCommits struct {
	HeadSHA   string              `json:"head_sha"`
	Truncated bool                `json:"truncated"`
	Commits   []PullRequestCommit `json:"commits"`
}

// PullRequestCommit is one commit of a pull request. Author is the GitHub account the commit is
// linked to, and is empty when GitHub links it to none; AuthorName is the name in the commit.
// ParentSHA is the commit's first parent, empty for a root commit.
type PullRequestCommit struct {
	SHA         string    `json:"sha"`
	ParentSHA   string    `json:"parent_sha"`
	Message     string    `json:"message"`
	Author      *Author   `json:"author"`
	AuthorName  string    `json:"author_name"`
	AuthoredAt  time.Time `json:"authored_at"`
	CommittedAt time.Time `json:"committed_at"`
}

// ListPullRequestCommits returns a project's pull request's commits at its stored head, from the
// cache when that head was read before.
func (s *Service) ListPullRequestCommits(ctx context.Context, projectKey string, pullID int64) (*PullRequestCommits, error) {
	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return nil, err
	}
	return s.pullCommits(ctx, repository, pr.Number, pr.HeadSHA)
}

// ListPullRequestCommitFiles returns the files one commit of a pull request changes, against the
// commit's first parent. The commit must be one of the pull request's, so the endpoint cannot
// read arbitrary commits of the repository.
func (s *Service) ListPullRequestCommitFiles(ctx context.Context, projectKey string, pullID int64, sha string) (*PullRequestFiles, error) {
	sha = strings.ToLower(sha)
	if !commitSHAPattern.MatchString(sha) {
		return nil, &store.ValidationError{Field: "sha", Message: "must be a full 40-character commit SHA"}
	}

	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return nil, err
	}
	commits, err := s.pullCommits(ctx, repository, pr.Number, pr.HeadSHA)
	if err != nil {
		return nil, err
	}
	var parent string
	found := false
	for _, commit := range commits.Commits {
		if commit.SHA == sha {
			parent, found = commit.ParentSHA, true
			break
		}
	}
	if !found {
		return nil, store.Refuse(store.ErrNotFound, "commit %s is not part of pull request %s#%d", sha, repository.FullName, pr.Number)
	}

	key := commitKey{repositoryID: repository.ID, sha: sha}
	if files, ok := s.cache.commitFiles.get(key); ok {
		return files, nil
	}
	return coalesced(ctx, &s.cache.flights, key, func(ctx context.Context) (*PullRequestFiles, error) {
		files, err := s.fetchCommitFiles(ctx, repository, sha, parent)
		if err != nil {
			return nil, err
		}
		s.cache.commitFiles.put(key, files, filesSize(files))
		return files, nil
	})
}

// pullCommits returns a pull request's commits from the cache, or reads them from GitHub.
// headSHA is the head Sparrow has stored; the commits are cached under the head GitHub reports
// as well, which is the last commit that was read.
func (s *Service) pullCommits(ctx context.Context, repository store.GitHubRepository, number int, headSHA string) (*PullRequestCommits, error) {
	key := filesKey{repositoryID: repository.ID, number: number, headSHA: headSHA}
	if commits, ok := s.cache.commits.get(key); ok {
		return commits, nil
	}

	return coalesced(ctx, &s.cache.flights, commitsFlight(key), func(ctx context.Context) (*PullRequestCommits, error) {
		commits, err := s.fetchCommits(ctx, repository, number)
		if err != nil {
			return nil, err
		}

		size := 256
		for _, commit := range commits.Commits {
			size += len(commit.Message) + len(commit.AuthorName) + 256
		}
		s.cache.commits.put(filesKey{repositoryID: repository.ID, number: number, headSHA: commits.HeadSHA}, commits, size)
		s.cache.commits.put(key, commits, size)
		return commits, nil
	})
}

// commitsFlight keeps a read of a pull request's commits from sharing a flight with a read of its
// files, which has the same key fields.
type commitsFlight filesKey

// fetchCommits reads every page of a pull request's commits.
func (s *Service) fetchCommits(ctx context.Context, repository store.GitHubRepository, number int) (*PullRequestCommits, error) {
	base := repositoryPath(repository.FullName) + "/pulls/" + strconv.Itoa(number)

	var pull struct {
		Commits int `json:"commits"`
	}
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base, &pull); err != nil {
		return nil, fmt.Errorf("read pull request %s#%d: %w", repository.FullName, number, err)
	}

	type listedCommit struct {
		SHA    string `json:"sha"`
		Commit struct {
			Message string `json:"message"`
			Author  struct {
				Name string    `json:"name"`
				Date time.Time `json:"date"`
			} `json:"author"`
			Committer struct {
				Date time.Time `json:"date"`
			} `json:"committer"`
		} `json:"commit"`
		Author *struct {
			Login     string `json:"login"`
			AvatarURL string `json:"avatar_url"`
		} `json:"author"`
		Parents []struct {
			SHA string `json:"sha"`
		} `json:"parents"`
	}
	result := &PullRequestCommits{Commits: []PullRequestCommit{}}
	for page := 1; page <= maxCommitPages; page++ {
		var listed []listedCommit
		path := base + "/commits?per_page=" + strconv.Itoa(pageSize) + "&page=" + strconv.Itoa(page)
		if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &listed); err != nil {
			return nil, fmt.Errorf("list commits of %s#%d: %w", repository.FullName, number, err)
		}

		for _, item := range listed {
			commit := PullRequestCommit{
				SHA:         item.SHA,
				Message:     item.Commit.Message,
				AuthorName:  item.Commit.Author.Name,
				AuthoredAt:  item.Commit.Author.Date,
				CommittedAt: item.Commit.Committer.Date,
			}
			if len(item.Parents) > 0 {
				commit.ParentSHA = item.Parents[0].SHA
			}
			if item.Author != nil && item.Author.Login != "" {
				commit.Author = &Author{Login: item.Author.Login, AvatarURL: item.Author.AvatarURL}
			}
			result.Commits = append(result.Commits, commit)
		}
		if len(listed) < pageSize {
			break
		}
	}
	if len(result.Commits) > 0 {
		result.HeadSHA = result.Commits[len(result.Commits)-1].SHA
	}
	result.Truncated = pull.Commits > len(result.Commits)
	return result, nil
}

// fetchCommitFiles reads every page of the files one commit changes. GitHub compares a commit
// with its first parent.
func (s *Service) fetchCommitFiles(ctx context.Context, repository store.GitHubRepository, sha, parent string) (*PullRequestFiles, error) {
	base := repositoryPath(repository.FullName) + "/commits/" + sha

	type commitPage struct {
		Files []changedFile `json:"files"`
	}
	result := &PullRequestFiles{HeadSHA: sha, MergeBaseSHA: parent, Files: []PullRequestFile{}}
	for page := 1; page <= maxFilePages; page++ {
		var listed commitPage
		path := base + "?per_page=" + strconv.Itoa(pageSize) + "&page=" + strconv.Itoa(page)
		if err := s.app.getAsInstallation(ctx, repository.InstallationID, path, &listed); err != nil {
			return nil, fmt.Errorf("list files of commit %s in %s: %w", sha, repository.FullName, err)
		}

		for _, item := range listed.Files {
			result.Files = append(result.Files, item.convert())
		}
		if len(listed.Files) < pageSize {
			return result, nil
		}
	}
	result.Truncated = true
	return result, nil
}

// filesSize estimates the bytes a list of changed files holds in the cache.
func filesSize(files *PullRequestFiles) int {
	size := 256
	for _, file := range files.Files {
		size += len(file.Path) + len(file.SHA) + 160
		if file.Patch != nil {
			size += len(*file.Patch)
		}
	}
	return size
}
