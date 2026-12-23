package discord

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	suppressEmbeds   = 4
	maxPullTitle     = 100
	pullOpened       = "github.pull_request.opened"
	pullReadyForView = "github.pull_request.ready_for_review"
	pullMerged       = "github.pull_request.merged"
)

// PullRequestChanged posts a pull request's news to its project's Discord channel. It does
// nothing for changes that are not worth a message, for projects without a channel, and when
// the channel's server is no longer approved.
func (h *Bot) PullRequestChanged(ctx context.Context, change store.GitHubPullRequestChange) {
	pull := change.PullRequest
	switch change.Kind {
	case pullOpened:
		if pull.Draft {
			return
		}
	case pullReadyForView, pullMerged:
	default:
		return
	}
	channel, ok := h.announcementChannel(ctx, pull.ProjectID)
	if !ok {
		return
	}

	logins := append([]string{pull.AuthorLogin, pull.MergedByLogin}, pull.RequestedReviewers...)
	users, err := h.store.DiscordUsersForGitHubLogins(ctx, channel.GuildID, logins)
	if err != nil {
		h.logger.WarnContext(ctx, "map GitHub logins to Discord users", "repository", pull.Repository, "number", pull.Number, "error", err)
		return
	}

	announcement := pullRequestMessage(change.Kind, channel.ProjectKey, pull, users)
	body, err := json.Marshal(announcement)
	if err != nil {
		h.logger.WarnContext(ctx, "encode Discord pull request message", "repository", pull.Repository, "number", pull.Number, "error", err)
		return
	}
	if err := h.postChannelMessage(ctx, channel.ChannelID, body); err != nil {
		h.logger.WarnContext(ctx, "post Discord pull request message", "repository", pull.Repository, "number", pull.Number, "error", err)
	}
}

// Deployed posts a successful deployment to its repository's project channel. Like
// PullRequestChanged, it does nothing without a channel on an approved server.
func (h *Bot) Deployed(ctx context.Context, deployment store.GitHubDeployment) {
	channel, ok := h.announcementChannel(ctx, deployment.ProjectID)
	if !ok {
		return
	}

	users, err := h.store.DiscordUsersForGitHubLogins(ctx, channel.GuildID, []string{deployment.DeployedBy})
	if err != nil {
		h.logger.WarnContext(ctx, "map GitHub logins to Discord users", "repository", deployment.Repository, "error", err)
		return
	}

	body, err := json.Marshal(deploymentMessage(channel.ProjectKey, deployment, users))
	if err != nil {
		h.logger.WarnContext(ctx, "encode Discord deployment message", "repository", deployment.Repository, "error", err)
		return
	}
	if err := h.postChannelMessage(ctx, channel.ChannelID, body); err != nil {
		h.logger.WarnContext(ctx, "post Discord deployment message", "repository", deployment.Repository, "error", err)
	}
}

// announcementChannel is the channel a project's GitHub news goes to. ok is false without a
// project or a channel, when the channel's server is not approved, and when either cannot be read.
func (h *Bot) announcementChannel(ctx context.Context, projectID string) (store.DiscordProjectChannel, bool) {
	if projectID == "" {
		return store.DiscordProjectChannel{}, false
	}

	channel, err := h.store.DiscordChannelForProject(ctx, projectID)
	if errors.Is(err, store.ErrNotFound) {
		return channel, false
	}
	if err != nil {
		h.logger.WarnContext(ctx, "find Discord channel for GitHub news", "project", projectID, "error", err)
		return channel, false
	}
	status, err := h.guildAccess(ctx, h.guildSource(channel.GuildID, ""))
	if err != nil {
		h.logger.WarnContext(ctx, "check Discord server approval for GitHub news", "project", projectID, "error", err)
		return channel, false
	}

	return channel, status == store.DiscordGuildApproved
}

// mentioner names people in a message: a Discord mention for a GitHub login in users, the plain
// login for anyone else. pinged collects who was mentioned, so only they are pinged.
func mentioner(users map[string]string, pinged *[]string) func(login string) string {
	return func(login string) string {
		id, ok := users[strings.ToLower(login)]
		if !ok {
			return escape(login)
		}
		if !slices.Contains(*pinged, id) {
			*pinged = append(*pinged, id)
		}
		return "<@" + id + ">"
	}
}

// markdownLink is a Discord link whose text and address cannot break out of the markdown.
func markdownLink(text, address string) string {
	return fmt.Sprintf("[%s](%s)", escape(text), strings.NewReplacer("(", "%28", ")", "%29", " ", "%20").Replace(address))
}

// deploymentMessage renders a deployment announcement.
func deploymentMessage(projectKey string, deployment store.GitHubDeployment, users map[string]string) message {
	var pinged []string
	lines := []string{
		"**Deployed to " + escape(oneLine(deployment.Environment)) + " · " + escape(projectKey) + "**",
		markdownLink(deployment.Repository+"@"+deployment.SHA[:7], deployment.CommitURL) + " · " +
			markdownLink("deploy run", deployment.RunURL),
	}
	if deployment.DeployedBy != "" {
		lines = append(lines, "by "+mentioner(users, &pinged)(deployment.DeployedBy))
	}

	return message{
		Content:         shorten(strings.Join(lines, "\n"), 1850),
		Flags:           suppressEmbeds,
		AllowedMentions: allowed{Parse: []string{}, Users: pinged},
	}
}

// pullRequestMessage renders a pull request announcement. Only the people it names through users
// can be pinged; everyone else appears as plain text.
func pullRequestMessage(kind, projectKey string, pull store.GitHubPullRequest, users map[string]string) message {
	var pinged []string
	person := mentioner(users, &pinged)

	link := markdownLink(fmt.Sprintf("%s#%d %s", pull.Repository, pull.Number, shorten(oneLine(pull.Title), maxPullTitle)), pull.URL)

	var lines []string
	if kind == pullMerged {
		lines = []string{"**Pull request merged · " + escape(projectKey) + "**", link}
		merger := pull.MergedByLogin
		switch {
		case pull.AuthorLogin != "" && merger != "" && !strings.EqualFold(merger, pull.AuthorLogin):
			lines = append(lines, person(pull.AuthorLogin)+", your PR was merged by "+person(merger)+".")
		case pull.AuthorLogin != "":
			lines = append(lines, person(pull.AuthorLogin)+", your PR was merged.")
		case merger != "":
			lines = append(lines, "Merged by "+person(merger)+".")
		}
	} else {
		lines = []string{"**New pull request · " + escape(projectKey) + "**", link,
			fmt.Sprintf("%s → %s · +%d −%d", escape(oneLine(pull.HeadRef)), escape(oneLine(pull.BaseRef)), pull.Additions, pull.Deletions),
			"by " + person(pull.AuthorLogin)}
		if len(pull.RequestedReviewers) > 0 {
			reviewers := make([]string, 0, len(pull.RequestedReviewers))
			for _, login := range pull.RequestedReviewers {
				reviewers = append(reviewers, person(login))
			}
			lines = append(lines, "Review requested from "+strings.Join(reviewers, ", "))
		}
	}

	return message{
		Content:         shorten(strings.Join(lines, "\n"), 1850),
		Flags:           suppressEmbeds,
		AllowedMentions: allowed{Parse: []string{}, Users: pinged},
	}
}
