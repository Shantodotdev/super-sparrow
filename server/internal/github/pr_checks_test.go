package github

import (
	"context"
	"errors"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	checkRunPath    = "GET /repos/acme/widgets/check-runs/9001"
	annotationsPath = checkRunPath + "/annotations?per_page=100"
	jobPath         = "GET /repos/acme/widgets/actions/jobs/9001"
	logPath         = jobPath + "/logs"
)

func (h *harness) checkRoutes() store.GitHubPullRequest {
	pull := h.reviewPull()
	var calls atomic.Int32
	h.fake.graphql = paginatedGraphQL(&calls)
	h.detailRoutes()
	h.fake.set(checkRunPath, map[string]any{
		"status": "completed", "conclusion": "failure",
		"started_at": "2026-03-01T08:00:00Z", "completed_at": "2026-03-01T08:01:30Z",
	})
	h.fake.set(annotationsPath, []any{map[string]any{
		"path": "src/a.go", "start_line": 3, "end_line": 4, "annotation_level": "failure", "title": "Bad type", "message": "no good",
	}})
	return pull
}

func TestLiveChecksReadsTheChecksPastTheCache(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	checks, err := h.service.LiveChecks(ctx, "WP", pull.ID)
	if err != nil || len(checks) != 2 || checks[0].ID != 9001 {
		t.Fatalf("checks = %+v, %v", checks, err)
	}
	before := h.fake.count("GET /repos/acme/widgets/commits/")
	if _, err := h.service.LiveChecks(ctx, "WP", pull.ID); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/commits/") == before {
		t.Fatal("the checks came from the cache")
	}
}

func TestCheckJobReportsStepsAnnotationsAndWhyStepsAreMissing(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	h.fake.set(jobPath, map[string]any{"steps": []any{
		map[string]any{"number": 1, "name": "Set up job", "status": "completed", "conclusion": "success", "started_at": "2026-03-01T08:00:00Z", "completed_at": "2026-03-01T08:00:01Z"},
		map[string]any{"number": 2, "name": "Run tests", "status": "in_progress", "conclusion": nil, "started_at": "2026-03-01T08:00:01Z", "completed_at": nil},
	}})
	job, err := h.service.GetCheckJob(ctx, "WP", pull.ID, 9001)
	if err != nil {
		t.Fatalf("GetCheckJob: %v", err)
	}
	if job.Status != "completed" || job.Conclusion != "failure" || job.StepsStatus != stepsAvailable || len(job.Steps) != 2 {
		t.Fatalf("job = %+v", job)
	}
	if job.Steps[1].Name != "Run tests" || job.Steps[1].CompletedAt != nil || job.Steps[0].CompletedAt == nil {
		t.Fatalf("steps = %+v", job.Steps)
	}
	if len(job.Annotations) != 1 || job.Annotations[0].Path != "src/a.go" || job.Annotations[0].Level != "failure" || job.Annotations[0].StartLine != 3 {
		t.Fatalf("annotations = %+v", job.Annotations)
	}

	h.fake.set(jobPath, failureAnswer{status: 403, message: "Resource not accessible by integration"})
	job, err = h.service.GetCheckJob(ctx, "WP", pull.ID, 9001)
	if err != nil || job.StepsStatus != stepsNeedActionsAccess || len(job.Steps) != 0 {
		t.Fatalf("forbidden job = %+v, %v", job, err)
	}

	h.fake.set(jobPath, failureAnswer{status: 404, message: "Not Found"})
	job, err = h.service.GetCheckJob(ctx, "WP", pull.ID, 9001)
	if err != nil || job.StepsStatus != stepsNotWorkflowJob {
		t.Fatalf("other app's job = %+v, %v", job, err)
	}
}

func TestCheckEndpointsRefuseChecksOfOtherRuns(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	_, err := h.service.GetCheckJob(ctx, "WP", pull.ID, 31337)
	if !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("job error = %v, want not found", err)
	}
	_, err = h.service.GetCheckLog(ctx, "WP", pull.ID, 31337)
	if !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("log error = %v, want not found", err)
	}
}

func TestCheckLogReturnsTheTextAndSaysWhenThereIsNone(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	h.fake.set(logPath, rawAnswer("\xef\xbb\xbf2026-03-01T08:00:00.1Z ##[group]Run tests\n2026-03-01T08:00:00.2Z ok\n"))
	log, err := h.service.GetCheckLog(ctx, "WP", pull.ID, 9001)
	if err != nil || !log.Available || log.Truncated || !strings.HasPrefix(log.Log, "2026-03-01T08:00:00.1Z") {
		t.Fatalf("log = %+v, %v", log, err)
	}

	h.fake.set(logPath, failureAnswer{status: 404, message: "Not Found"})
	log, err = h.service.GetCheckLog(ctx, "WP", pull.ID, 9001)
	if err != nil || log.Available || log.Log != "" {
		t.Fatalf("missing log = %+v, %v", log, err)
	}

	h.fake.set(logPath, rawAnswer(strings.Repeat("x", maxCheckLogBytes+1)))
	log, err = h.service.GetCheckLog(ctx, "WP", pull.ID, 9001)
	if err != nil || !log.Truncated || log.Log != "" {
		t.Fatalf("long log = %+v, %v", log, err)
	}
}

func TestCheckJobDoesNotMistakeARateLimitForMissingAccess(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	h.fake.set(jobPath, failureAnswer{status: 403, message: "API rate limit exceeded for installation"})
	if _, err := h.service.GetCheckJob(ctx, "WP", pull.ID, 9001); err == nil {
		t.Fatal("a rate limit was reported as a job without steps")
	}
	h.fake.set(logPath, failureAnswer{status: 403, message: "You have exceeded a secondary rate limit"})
	if _, err := h.service.GetCheckLog(ctx, "WP", pull.ID, 9001); err == nil {
		t.Fatal("a rate limit was reported as a log that is not available")
	}
}

func TestCheckJobSkipsAnnotationsWhileRunningAndRemembersTheHeadsChecks(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()
	ctx := context.Background()

	h.fake.set(checkRunPath, map[string]any{"status": "in_progress", "started_at": "2026-03-01T08:00:00Z"})
	h.fake.set(jobPath, map[string]any{"steps": nil})
	job, err := h.service.GetCheckJob(ctx, "WP", pull.ID, 9001)
	if err != nil || len(job.Annotations) != 0 || job.Steps == nil || job.StepsStatus != stepsAvailable {
		t.Fatalf("running job = %+v, %v", job, err)
	}
	if h.fake.requested(annotationsPath) {
		t.Fatal("a running job's annotations were read")
	}

	before := h.fake.count("GET /repos/acme/widgets/commits/")
	if _, err := h.service.GetCheckJob(ctx, "WP", pull.ID, 9001); err != nil {
		t.Fatal(err)
	}
	if h.fake.count("GET /repos/acme/widgets/commits/") != before {
		t.Fatal("the head's checks were read again for a check already known")
	}
}

func TestChecksReadEveryPageOfCheckRuns(t *testing.T) {
	h := newHarness(t, true)
	pull := h.checkRoutes()

	runs := make([]any, 100)
	for i := range runs {
		runs[i] = map[string]any{"id": 100 + i, "name": "job", "status": "completed", "conclusion": "success"}
	}
	base := "GET /repos/acme/widgets/commits/" + longHead + "/check-runs?per_page=100"
	h.fake.set(base, map[string]any{"check_runs": runs})
	h.fake.set(base+"&page=2", map[string]any{"check_runs": []any{map[string]any{"id": 9999, "name": "last", "status": "completed", "conclusion": "success"}}})

	checks, err := h.service.LiveChecks(context.Background(), "WP", pull.ID)
	if err != nil || len(checks) != 102 || checks[100].ID != 9999 {
		t.Fatalf("checks = %d, %v", len(checks), err)
	}
}
