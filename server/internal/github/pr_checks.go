package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// maxCheckLogBytes is the longest job log read; a longer one is reported as truncated.
const maxCheckLogBytes = 8 << 20

// Steps availability values of a CheckJob.
const (
	stepsAvailable = "available"
	// stepsNeedActionsAccess means the App may not read Actions, which GitHub needs for steps and logs.
	stepsNeedActionsAccess = "needs_actions_access"
	// stepsNotWorkflowJob means the check was reported by an app other than GitHub Actions.
	stepsNotWorkflowJob = "not_a_workflow_job"
)

// JobStep is one step of a GitHub Actions job.
type JobStep struct {
	Number      int        `json:"number"`
	Name        string     `json:"name"`
	Status      string     `json:"status"`
	Conclusion  string     `json:"conclusion"`
	StartedAt   *time.Time `json:"started_at"`
	CompletedAt *time.Time `json:"completed_at"`
}

// Annotation is a message a check attached to a line of a file.
type Annotation struct {
	Path      string `json:"path"`
	StartLine int    `json:"start_line"`
	EndLine   int    `json:"end_line"`
	Level     string `json:"level"`
	Title     string `json:"title"`
	Message   string `json:"message"`
}

// CheckJob is one check run in detail: its state, the steps of the job behind it, and its
// annotations. StepsStatus says why Steps is empty when it is.
type CheckJob struct {
	ID          int64        `json:"id"`
	Status      string       `json:"status"`
	Conclusion  string       `json:"conclusion"`
	StartedAt   *time.Time   `json:"started_at"`
	CompletedAt *time.Time   `json:"completed_at"`
	StepsStatus string       `json:"steps_status"`
	Steps       []JobStep    `json:"steps"`
	Annotations []Annotation `json:"annotations"`
}

// CheckLog is the text log of a job. Available is false until GitHub has any, or when the App
// may not read it; Truncated is true when the log was too long to return.
type CheckLog struct {
	Log       string `json:"log"`
	Available bool   `json:"available"`
	Truncated bool   `json:"truncated"`
}

// maxHeadChecksAge is how long the IDs of a head's checks are trusted before a request for an
// unknown check reads them again.
const maxHeadChecksAge = 30 * time.Second

type headChecksKey struct {
	repositoryID int64
	headSHA      string
}

type headChecksEntry struct {
	ids  map[int64]bool
	read time.Time
}

// LiveChecks reads the checks of a pull request's head from GitHub now, past the cache, so the
// Checks tab can follow a run while it is going.
func (s *Service) LiveChecks(ctx context.Context, projectKey string, pullID int64) ([]Check, error) {
	_, repository, head, err := s.checkTarget(ctx, projectKey, pullID)
	if err != nil {
		return nil, err
	}
	checks, err := s.readChecks(ctx, repository, head)
	if err != nil {
		return nil, err
	}
	s.rememberHeadChecks(repository.ID, head, checks)
	return checks, nil
}

// rememberHeadChecks keeps the IDs of a head's checks so job and log requests need not read the
// whole list each time.
func (s *Service) rememberHeadChecks(repositoryID int64, head string, checks []Check) {
	ids := make(map[int64]bool, len(checks))
	for _, check := range checks {
		if check.ID > 0 {
			ids[check.ID] = true
		}
	}
	s.headChecksMu.Lock()
	defer s.headChecksMu.Unlock()
	s.headChecks[headChecksKey{repositoryID, head}] = headChecksEntry{ids: ids, read: time.Now()}
}

// hasHeadCheck reports whether a check run is one of the head's, from the remembered list when it
// holds the ID and is recent, and otherwise from a fresh read.
func (s *Service) hasHeadCheck(ctx context.Context, repository store.GitHubRepository, head string, checkID int64) (bool, error) {
	key := headChecksKey{repository.ID, head}
	s.headChecksMu.Lock()
	entry, ok := s.headChecks[key]
	s.headChecksMu.Unlock()
	if ok && entry.ids[checkID] && time.Since(entry.read) < maxHeadChecksAge {
		return true, nil
	}

	checks, err := s.readChecks(ctx, repository, head)
	if err != nil {
		return false, err
	}
	s.rememberHeadChecks(repository.ID, head, checks)
	return slices.ContainsFunc(checks, func(check Check) bool { return check.ID == checkID }), nil
}

// GetCheckJob returns one check run of the pull request's head with its steps and annotations.
func (s *Service) GetCheckJob(ctx context.Context, projectKey string, pullID, checkID int64) (CheckJob, error) {
	repository, err := s.requireHeadCheck(ctx, projectKey, pullID, checkID)
	if err != nil {
		return CheckJob{}, err
	}
	base := repositoryPath(repository.FullName)
	id := strconv.FormatInt(checkID, 10)

	var run struct {
		Status      string     `json:"status"`
		Conclusion  string     `json:"conclusion"`
		StartedAt   *time.Time `json:"started_at"`
		CompletedAt *time.Time `json:"completed_at"`
	}
	if err := s.app.getAsInstallation(ctx, repository.InstallationID, base+"/check-runs/"+id, &run); err != nil {
		return CheckJob{}, fmt.Errorf("read check run %s of %s: %w", id, repository.FullName, err)
	}
	// Annotations are final once the run completes, so a running job is not asked for them.
	var annotations []struct {
		Path      string `json:"path"`
		StartLine int    `json:"start_line"`
		EndLine   int    `json:"end_line"`
		Level     string `json:"annotation_level"`
		Title     string `json:"title"`
		Message   string `json:"message"`
	}
	if run.Status == "completed" {
		if err := s.app.getAsInstallation(ctx, repository.InstallationID, base+"/check-runs/"+id+"/annotations?per_page=100", &annotations); err != nil {
			return CheckJob{}, fmt.Errorf("read annotations of check run %s of %s: %w", id, repository.FullName, err)
		}
	}

	job := CheckJob{
		ID: checkID, Status: run.Status, Conclusion: run.Conclusion, StartedAt: run.StartedAt, CompletedAt: run.CompletedAt,
		Steps: []JobStep{}, Annotations: make([]Annotation, 0, len(annotations)),
	}
	for _, annotation := range annotations {
		job.Annotations = append(job.Annotations, Annotation{
			Path: annotation.Path, StartLine: annotation.StartLine, EndLine: annotation.EndLine,
			Level: annotation.Level, Title: annotation.Title, Message: truncateRunes(annotation.Message, maxCheckSummary),
		})
	}

	// A workflow job has the same ID as its check run. Reading it needs the App's Actions access.
	var workflowJob struct {
		Steps []JobStep `json:"steps"`
	}
	err = s.app.getAsInstallation(ctx, repository.InstallationID, base+"/actions/jobs/"+id, &workflowJob)
	var apiErr *APIError
	switch {
	case err == nil:
		job.StepsStatus = stepsAvailable
		if workflowJob.Steps != nil {
			job.Steps = workflowJob.Steps
		}
	case errors.As(err, &apiErr) && apiErr.Status == http.StatusForbidden && !rateLimited(apiErr):
		job.StepsStatus = stepsNeedActionsAccess
	case errors.As(err, &apiErr) && apiErr.Status == http.StatusNotFound:
		job.StepsStatus = stepsNotWorkflowJob
	default:
		return CheckJob{}, fmt.Errorf("read job %s of %s: %w", id, repository.FullName, err)
	}
	return job, nil
}

// GetCheckLog returns the text log of the workflow job behind a check run of the pull request's
// head, as far as GitHub has it.
func (s *Service) GetCheckLog(ctx context.Context, projectKey string, pullID, checkID int64) (CheckLog, error) {
	repository, err := s.requireHeadCheck(ctx, projectKey, pullID, checkID)
	if err != nil {
		return CheckLog{}, err
	}

	path := repositoryPath(repository.FullName) + "/actions/jobs/" + strconv.FormatInt(checkID, 10) + "/logs"
	text, err := s.app.getLogAsInstallation(ctx, repository.InstallationID, path, maxCheckLogBytes)
	var apiErr *APIError
	switch {
	case err == nil:
		return CheckLog{Log: strings.TrimPrefix(string(text), "\xef\xbb\xbf"), Available: true}, nil
	case errors.Is(err, ErrTooLarge):
		return CheckLog{Available: true, Truncated: true}, nil
	case errors.As(err, &apiErr) && (apiErr.Status == http.StatusNotFound || apiErr.Status == http.StatusForbidden && !rateLimited(apiErr)):
		return CheckLog{}, nil
	default:
		return CheckLog{}, fmt.Errorf("read log of job %d of %s: %w", checkID, repository.FullName, err)
	}
}

// checkTarget finds the pull request, its repository, and the head commit GitHub reports for it.
func (s *Service) checkTarget(ctx context.Context, projectKey string, pullID int64) (store.GitHubPullRequest, store.GitHubRepository, string, error) {
	pr, repository, err := s.pullTarget(ctx, projectKey, pullID)
	if err != nil {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, "", err
	}
	detail, err := s.pullDetail(ctx, repository, pr.Number)
	if err != nil {
		return store.GitHubPullRequest{}, store.GitHubRepository{}, "", fmt.Errorf("read pull request %s#%d: %w", repository.FullName, pr.Number, err)
	}
	return pr, repository, detail.HeadSHA, nil
}

// requireHeadCheck refuses a check run that is not one of the pull request's head checks, so the
// endpoints cannot read the jobs of other commits.
func (s *Service) requireHeadCheck(ctx context.Context, projectKey string, pullID, checkID int64) (store.GitHubRepository, error) {
	_, repository, head, err := s.checkTarget(ctx, projectKey, pullID)
	if err != nil {
		return store.GitHubRepository{}, err
	}
	found, err := s.hasHeadCheck(ctx, repository, head, checkID)
	if err != nil {
		return store.GitHubRepository{}, err
	}
	if !found {
		return store.GitHubRepository{}, store.Refuse(store.ErrNotFound, "check run %d is not on this pull request", checkID)
	}
	return repository, nil
}

// rateLimited reports whether GitHub refused a request because of its rate limits, which it
// answers with a 403 like a missing permission.
func rateLimited(err *APIError) bool {
	return strings.Contains(strings.ToLower(err.Message), "rate limit")
}
