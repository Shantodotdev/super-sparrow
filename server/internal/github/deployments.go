package github

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	// rolloutPrefix starts the name of a GitHub Actions job that deploys: "Roll out to staging" is a
	// deployment to staging. GitHub reports each job as a check run of the same name.
	rolloutPrefix  = "Roll out to "
	maxEnvironment = 40
	shaLength      = 40
)

// announceDeployment tells the notifier about a check run that is a successful deployment job, once
// per delivery. Every other check run is left alone, as is one for a repository Sparrow does not
// know.
func (s *Service) announceDeployment(ctx context.Context, deliveryID string, body []byte) error {
	var payload struct {
		Action     string            `json:"action"`
		Repository repositoryPayload `json:"repository"`
		Sender     *user             `json:"sender"`
		CheckRun   struct {
			Name       string `json:"name"`
			Conclusion string `json:"conclusion"`
			HeadSHA    string `json:"head_sha"`
			HTMLURL    string `json:"html_url"`
		} `json:"check_run"`
	}
	if err := decode("check_run", body, &payload); err != nil {
		return err
	}

	run := payload.CheckRun
	environment, deploys := strings.CutPrefix(run.Name, rolloutPrefix)
	if !deploys || environment == "" || len(environment) > maxEnvironment ||
		payload.Action != "completed" || run.Conclusion != "success" || payload.Repository.ID == 0 {
		return nil
	}
	// The links go into a Discord message, so only a full commit SHA and a GitHub link pass.
	if _, err := hex.DecodeString(run.HeadSHA); err != nil || len(run.HeadSHA) != shaLength ||
		!strings.HasPrefix(run.HTMLURL, "https://github.com/") {
		return invalidDelivery("check_run")
	}

	repository, fresh, err := s.store.ClaimGitHubDeployment(ctx, deliveryID, payload.Repository.ID)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("record deployment of %s: %w", payload.Repository.FullName, err)
	}
	if !fresh || s.notifier == nil {
		return nil
	}

	deployment := store.GitHubDeployment{
		Repository:  repository.FullName,
		Environment: environment,
		SHA:         run.HeadSHA,
		CommitURL:   repository.URL + "/commit/" + run.HeadSHA,
		RunURL:      run.HTMLURL,
		DeployedBy:  payload.Sender.login(),
		ProjectID:   repository.ProjectID,
	}
	s.inBackground(ctx, func(ctx context.Context) { s.notifier.Deployed(ctx, deployment) })
	return nil
}
