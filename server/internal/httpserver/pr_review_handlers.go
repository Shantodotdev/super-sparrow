package httpserver

import (
	"net/http"
	"strconv"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// pullRequestFromPath reads the {id} path segment as the ID of a stored pull request.
func pullRequestFromPath(r *http.Request) (int64, error) {
	value := r.PathValue("id")
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id < 1 || strconv.FormatInt(id, 10) != value {
		return 0, &store.ValidationError{Field: "id", Message: "must be a positive whole number"}
	}
	return id, nil
}

// getPullRequest returns a project's pull request with its detail from GitHub and the caller's
// viewed files.
func (s *server) getPullRequest(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	view, err := s.github.GetPullRequestDetail(r.Context(), r.PathValue("key"), id, identityFrom(r.Context()).actor.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, view)
	return nil
}

// refreshPullRequest reads a pull request from GitHub again and returns what getPullRequest does.
func (s *server) refreshPullRequest(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	view, err := s.github.RefreshPullRequest(r.Context(), r.PathValue("key"), id, identityFrom(r.Context()).actor.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, view)
	return nil
}

// listPullRequestFiles returns the files a pull request changes.
func (s *server) listPullRequestFiles(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	files, err := s.github.ListPullRequestFiles(r.Context(), r.PathValue("key"), id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, files)
	return nil
}

// listPullRequestCommits returns a pull request's commits, oldest first.
func (s *server) listPullRequestCommits(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	commits, err := s.github.ListPullRequestCommits(r.Context(), r.PathValue("key"), id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, commits)
	return nil
}

// listPullRequestCommitFiles returns the files one commit of a pull request changes.
func (s *server) listPullRequestCommitFiles(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	files, err := s.github.ListPullRequestCommitFiles(r.Context(), r.PathValue("key"), id, r.PathValue("sha"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, files)
	return nil
}

// getPullRequestFileContent returns a file of the pull request's repository at ?ref, a commit of
// the pull request, and ?path.
func (s *server) getPullRequestFileContent(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	content, err := s.github.GetPullRequestFileContent(r.Context(), r.PathValue("key"), id, identityFrom(r.Context()).actor.ID,
		r.URL.Query().Get("ref"), r.URL.Query().Get("path"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, content)
	return nil
}

// setPullRequestFilesViewed marks files of a pull request viewed or unviewed for the caller and
// returns all the files they have viewed.
func (s *server) setPullRequestFilesViewed(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}

	var body struct {
		Files  []store.GitHubViewedFileInput `json:"files"`
		Viewed *bool                         `json:"viewed"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	if body.Viewed == nil {
		return &store.ValidationError{Field: "viewed", Message: "is required: true to mark the files viewed, false to unmark them"}
	}

	files, err := s.store.SetGitHubPullRequestFilesViewed(r.Context(), identityFrom(r.Context()).caller(), r.PathValue("key"), id, body.Files, *body.Viewed)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"viewed_files": files})
	return nil
}

// checkFromPath reads the {check} path value, a check run ID.
func checkFromPath(r *http.Request) (int64, error) {
	value := r.PathValue("check")
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id < 1 || strconv.FormatInt(id, 10) != value {
		return 0, &store.ValidationError{Field: "check", Message: "must be a positive whole number"}
	}
	return id, nil
}

// getPullRequestChecks reads the pull request's checks from GitHub now, past the cache.
func (s *server) getPullRequestChecks(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	checks, err := s.github.LiveChecks(r.Context(), r.PathValue("key"), id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"checks": checks})
	return nil
}

// getPullRequestCheck returns one check run with the steps of its job and its annotations.
func (s *server) getPullRequestCheck(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	check, err := checkFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	job, err := s.github.GetCheckJob(r.Context(), r.PathValue("key"), id, check)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, job)
	return nil
}

// getPullRequestCheckLog returns the text log of the job behind one check run.
func (s *server) getPullRequestCheckLog(w http.ResponseWriter, r *http.Request) error {
	id, err := pullRequestFromPath(r)
	if err != nil {
		return err
	}
	check, err := checkFromPath(r)
	if err != nil {
		return err
	}
	if err := s.requireGitHubApp(); err != nil {
		return err
	}

	log, err := s.github.GetCheckLog(r.Context(), r.PathValue("key"), id, check)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, log)
	return nil
}
