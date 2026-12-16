package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
)

const (
	maxViewedFilesPerChange = 3000
	maxViewedPathLength     = 1024
	maxViewedFileSHALength  = 128
	gitSHALength            = 40
)

// Event kinds of viewed-file changes. They are personal bookkeeping, so event lists leave them out.
const (
	eventFilesViewed   = "github.pull_request.files_viewed"
	eventFilesUnviewed = "github.pull_request.files_unviewed"
)

// personalEventKinds are events that only matter to the person who caused them. Activity feeds,
// issue history, and event streams never list them.
var personalEventKinds = []string{
	eventFilesViewed, eventFilesUnviewed,
	eventPersonalTaskSaved, eventPersonalTaskDeleted, eventPersonalListSaved, eventPersonalListDeleted,
}

// GitHubViewedFile is a file a person marked viewed in a pull request. HeadSHA is the pull
// request head when they did, and FileSHA the file's blob SHA at that head.
type GitHubViewedFile struct {
	Path     string    `json:"path"`
	FileSHA  string    `json:"file_sha"`
	HeadSHA  string    `json:"head_sha"`
	ViewedAt time.Time `json:"viewed_at"`
}

// GitHubViewedFileInput names one file to mark viewed or unviewed. FileSHA is ignored when
// marking unviewed.
type GitHubViewedFileInput struct {
	Path    string `json:"path"`
	FileSHA string `json:"file_sha"`
}

// githubActivityKinds are the events RecordGitHubPullRequestActivity records.
var githubActivityKinds = []string{"github.comment.updated", "github.comment.deleted", "github.thread.resolved", "github.thread.unresolved"}

// GetGitHubPullRequestForProject returns one pull request of the project with its reviews. It
// fails with ErrNotFound when the pull request is not linked to that project.
func (s *Store) GetGitHubPullRequestForProject(ctx context.Context, projectKey string, pullID int64) (GitHubPullRequest, error) {
	project, err := getProject(ctx, s.db, "key = ?", strings.ToUpper(strings.TrimSpace(projectKey)))
	if err != nil {
		return GitHubPullRequest{}, err
	}
	return projectPullRequest(ctx, s.db, project.ID, pullID)
}

// projectPullRequest reads a pull request and its reviews, and refuses one that belongs to
// another project.
func projectPullRequest(ctx context.Context, q querier, projectID string, pullID int64) (GitHubPullRequest, error) {
	pr, err := getPullRequest(ctx, q, pullID)
	if err != nil {
		return GitHubPullRequest{}, err
	}
	if pr.ProjectID != projectID {
		return GitHubPullRequest{}, notFound("pull request")
	}

	rows, err := q.QueryContext(ctx, `SELECT reviewer_login, state, html_url, submitted_at
		FROM github_reviews WHERE pull_request_id = ? ORDER BY submitted_at`, pullID)
	if err != nil {
		return GitHubPullRequest{}, fmt.Errorf("list reviews of pull request %d: %w", pullID, err)
	}
	defer rows.Close()

	for rows.Next() {
		var review GitHubReview
		var submitted string
		if err := rows.Scan(&review.ReviewerLogin, &review.State, &review.URL, &submitted); err != nil {
			return GitHubPullRequest{}, fmt.Errorf("read pull request review: %w", err)
		}
		if review.SubmittedAt, err = parseTime(submitted); err != nil {
			return GitHubPullRequest{}, err
		}
		pr.Reviews = append(pr.Reviews, review)
	}
	if err := rows.Err(); err != nil {
		return GitHubPullRequest{}, fmt.Errorf("list reviews of pull request %d: %w", pullID, err)
	}
	return pr, nil
}

// ListGitHubPullRequestsForIssue returns the pull requests linked to an issue, most recently
// updated first.
func (s *Store) ListGitHubPullRequestsForIssue(ctx context.Context, issueID string) ([]GitHubPullRequest, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+pullRequestColumns+pullRequestFrom+`
		WHERE pr.issue_id = ? ORDER BY pr.updated_at DESC, pr.id DESC LIMIT 50`, issueID)
	if err != nil {
		return nil, fmt.Errorf("list pull requests of issue: %w", err)
	}
	defer rows.Close()

	pulls := []GitHubPullRequest{}
	for rows.Next() {
		pr, err := scanPullRequest(rows)
		if err != nil {
			return nil, err
		}
		pulls = append(pulls, pr)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list pull requests of issue: %w", err)
	}
	return pulls, nil
}

// ListGitHubPullRequestViewedFiles returns the files a person marked viewed in a pull request,
// by path.
func (s *Store) ListGitHubPullRequestViewedFiles(ctx context.Context, pullID int64, personID string) ([]GitHubViewedFile, error) {
	return listViewedFiles(ctx, s.db, pullID, personID)
}

func listViewedFiles(ctx context.Context, q querier, pullID int64, personID string) ([]GitHubViewedFile, error) {
	rows, err := q.QueryContext(ctx, `SELECT path, file_sha, head_sha, viewed_at
		FROM github_pull_request_viewed_files WHERE pull_request_id = ? AND person_id = ? ORDER BY path`, pullID, personID)
	if err != nil {
		return nil, fmt.Errorf("list viewed files of pull request %d: %w", pullID, err)
	}
	defer rows.Close()

	files := []GitHubViewedFile{}
	for rows.Next() {
		var file GitHubViewedFile
		var viewed string
		if err := rows.Scan(&file.Path, &file.FileSHA, &file.HeadSHA, &viewed); err != nil {
			return nil, fmt.Errorf("read viewed file: %w", err)
		}
		if file.ViewedAt, err = parseTime(viewed); err != nil {
			return nil, err
		}
		files = append(files, file)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list viewed files of pull request %d: %w", pullID, err)
	}
	return files, nil
}

// SetGitHubPullRequestFilesViewed marks files of a pull request viewed or unviewed for the
// calling person, for one file or a whole folder at once, and records one event for the change.
// A viewed file keeps the pull request's current head. Only people can mark files. It returns the
// person's full list of viewed files.
func (s *Store) SetGitHubPullRequestFilesViewed(ctx context.Context, by Caller, projectKey string, pullID int64, files []GitHubViewedFileInput, viewed bool) ([]GitHubViewedFile, error) {
	files, err := validateViewedFiles(files, viewed)
	if err != nil {
		return nil, err
	}

	var result []GitHubViewedFile
	err = s.write(ctx, by, func(w *writeTx) error {
		if err := w.requireHuman("mark files viewed"); err != nil {
			return err
		}
		project, err := getProject(w.ctx, w.tx, "key = ?", strings.ToUpper(strings.TrimSpace(projectKey)))
		if err != nil {
			return err
		}
		pr, err := getPullRequest(w.ctx, w.tx, pullID)
		if err != nil {
			return err
		}
		if pr.ProjectID != project.ID {
			return notFound("pull request")
		}
		if viewed && len(pr.HeadSHA) != gitSHALength {
			return Refuse(ErrConflict, "the pull request has no known head commit yet; refresh it first")
		}

		paths := make([]string, 0, len(files))
		for _, file := range files {
			paths = append(paths, file.Path)
			if viewed {
				_, err = w.exec(`INSERT INTO github_pull_request_viewed_files (pull_request_id, person_id, path, file_sha, head_sha, viewed_at)
					VALUES (?, ?, ?, ?, ?, ?)
					ON CONFLICT (pull_request_id, person_id, path) DO UPDATE SET file_sha = excluded.file_sha,
						head_sha = excluded.head_sha, viewed_at = excluded.viewed_at`,
					pullID, w.caller.ID, file.Path, file.FileSHA, pr.HeadSHA, w.timestamp())
			} else {
				_, err = w.exec(`DELETE FROM github_pull_request_viewed_files WHERE pull_request_id = ? AND person_id = ? AND path = ?`,
					pullID, w.caller.ID, file.Path)
			}
			if err != nil {
				return fmt.Errorf("save viewed file %s of pull request %d: %w", file.Path, pullID, err)
			}
		}

		kind := eventFilesUnviewed
		if viewed {
			kind = eventFilesViewed
		}
		if err := pullRequestEvent(w, pr, kind, "", map[string]any{"paths": paths, "count": len(paths)}); err != nil {
			return err
		}

		result, err = listViewedFiles(w.ctx, w.tx, pullID, w.caller.ID)
		return err
	})
	return result, err
}

// validateViewedFiles checks the files of a viewed or unviewed change and drops repeated paths.
func validateViewedFiles(files []GitHubViewedFileInput, viewed bool) ([]GitHubViewedFileInput, error) {
	if len(files) == 0 {
		return nil, invalid("files", "must list at least one file")
	}
	if len(files) > maxViewedFilesPerChange {
		return nil, invalid("files", "must list at most %d files", maxViewedFilesPerChange)
	}

	seen := make(map[string]bool, len(files))
	checked := make([]GitHubViewedFileInput, 0, len(files))
	for _, file := range files {
		if file.Path == "" || len(file.Path) > maxViewedPathLength || strings.IndexFunc(file.Path, unicode.IsControl) >= 0 {
			return nil, invalid("files", "each path must be 1 to %d characters with no control characters", maxViewedPathLength)
		}
		if viewed && (file.FileSHA == "" || len(file.FileSHA) > maxViewedFileSHALength || strings.IndexFunc(file.FileSHA, unicode.IsControl) >= 0) {
			return nil, invalid("files", "each file_sha must be 1 to %d characters", maxViewedFileSHALength)
		}
		if seen[file.Path] {
			continue
		}
		seen[file.Path] = true
		checked = append(checked, file)
	}
	return checked, nil
}

// RecordGitHubPullRequestActivity records a comment edit or deletion, or a thread resolution, on
// a pull request Sparrow knows, so open apps refresh. kind is github.comment.updated,
// github.comment.deleted, github.thread.resolved, or github.thread.unresolved; details are
// added to the event's payload. A pull request Sparrow does not know returns ErrNotFound, and a
// delivery already applied changes nothing.
func (s *Store) RecordGitHubPullRequestActivity(ctx context.Context, deliveryID, eventName string, repositoryID int64, number int, kind, login string, details map[string]any) error {
	if !slices.Contains(githubActivityKinds, kind) {
		return invalid("kind", "must be one of %s", strings.Join(githubActivityKinds, ", "))
	}
	login, err := optionalText("github_login", login, maxGitHubText)
	if err != nil {
		return err
	}

	return s.write(ctx, Caller{ActorID: SystemActorID}, func(w *writeTx) error {
		var id int64
		err := w.tx.QueryRowContext(ctx, `SELECT id FROM github_pull_requests WHERE repository_id = ? AND number = ?`, repositoryID, number).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return notFound("pull request")
		}
		if err != nil {
			return fmt.Errorf("find pull request %d of repository %d: %w", number, repositoryID, err)
		}

		fresh, err := claimDelivery(w, deliveryID, eventName)
		if err != nil || !fresh {
			return err
		}
		pr, err := getPullRequest(ctx, w.tx, id)
		if err != nil {
			return err
		}
		return pullRequestEvent(w, pr, kind, login, details)
	})
}

// ListGitHubPullRequestNumbersByHead returns the numbers of the pull requests of a repository
// that have the commit as their head.
func (s *Store) ListGitHubPullRequestNumbersByHead(ctx context.Context, repositoryID int64, headSHA string) ([]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT number FROM github_pull_requests WHERE repository_id = ? AND head_sha = ?`, repositoryID, headSHA)
	if err != nil {
		return nil, fmt.Errorf("find pull requests with head %s: %w", headSHA, err)
	}
	defer rows.Close()

	var numbers []int64
	for rows.Next() {
		var number int64
		if err := rows.Scan(&number); err != nil {
			return nil, fmt.Errorf("read pull request number: %w", err)
		}
		numbers = append(numbers, number)
	}
	return numbers, rows.Err()
}

// RefreshGitHubPullRequest saves a pull request and its reviews as GitHub reports them now, as a
// person asked to refresh it. It records one event when the pull request's head, state, title,
// review summary, or size changed, and marks the linked issue done when it found the pull
// request merged. It returns what it recorded; Kind is "" when nothing changed.
func (s *Store) RefreshGitHubPullRequest(ctx context.Context, input GitHubPullRequestInput, reviews []GitHubReviewInput) (GitHubPullRequestChange, error) {
	if err := validatePullRequest(&input); err != nil {
		return GitHubPullRequestChange{}, err
	}
	if len(reviews) > maxReviewsPerPR {
		reviews = reviews[len(reviews)-maxReviewsPerPR:]
	}
	for i := range reviews {
		if err := validateReview(&reviews[i]); err != nil {
			return GitHubPullRequestChange{}, err
		}
	}

	var change GitHubPullRequestChange
	err := s.write(ctx, Caller{ActorID: SystemActorID}, func(w *writeTx) error {
		previous, existed, err := savePullRequest(w, input)
		if err != nil {
			return err
		}
		for _, review := range reviews {
			if err := saveReview(w, input.ID, review); err != nil {
				return err
			}
		}
		if err := summarizeReviews(w, input.ID); err != nil {
			return err
		}

		current, err := getPullRequest(w.ctx, w.tx, input.ID)
		if err != nil {
			return err
		}
		change.PullRequest = current
		if existed && !pullRequestChanged(previous, current) {
			return nil
		}

		change.Kind = "github.pull_request.updated"
		if current.State == PullRequestMerged && previous.State != PullRequestMerged {
			change.Kind = "github.pull_request.merged"
			if current.IssueID != "" {
				if err := closeIssueForMergedPullRequest(w, current); err != nil {
					return err
				}
			}
		}
		return pullRequestEvent(w, current, change.Kind, "", map[string]any{"refreshed": true, "previous_head_sha": previous.HeadSHA})
	})
	return change, err
}

// pullRequestChanged reports whether a refresh changed anything the app shows of a pull request.
func pullRequestChanged(previous, current GitHubPullRequest) bool {
	return previous.HeadSHA != current.HeadSHA || previous.State != current.State || previous.Draft != current.Draft ||
		previous.Title != current.Title || previous.ReviewState != current.ReviewState ||
		previous.Additions != current.Additions || previous.Deletions != current.Deletions || previous.ChangedFiles != current.ChangedFiles ||
		!slices.Equal(previous.RequestedReviewers, current.RequestedReviewers)
}
