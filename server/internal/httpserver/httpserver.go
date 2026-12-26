// Package httpserver routes HTTP requests to the API.
package httpserver

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/auth"
	"github.com/shantodotdev/super-sparrow/server/internal/discord"
	"github.com/shantodotdev/super-sparrow/server/internal/github"
	"github.com/shantodotdev/super-sparrow/server/internal/mcp"
	"github.com/shantodotdev/super-sparrow/server/internal/ratelimit"
	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

const (
	tokenRequestsPerMinute = 300
	maxBodyBytes           = 1 << 20
)

// Options holds what the HTTP handler needs.
type Options struct {
	Logger *slog.Logger
	DB     *sql.DB
	Store  *store.Store
	Auth   *auth.Service
	// PublicURL is the address people open. Its scheme decides whether the session cookie is
	// Secure, and its origin is the only one allowed to send changes with that cookie.
	PublicURL *url.URL
	// TrustedProxies are the reverse proxies whose X-Forwarded-For header is believed.
	TrustedProxies []netip.Prefix
	// Now supplies the current time for per-token rate limits; pass time.Now outside tests.
	Now func() time.Time
	// Stop is closed when the server starts shutting down, which ends open event streams so
	// shutdown does not wait for them.
	Stop <-chan struct{}
	// Version is the server's version, which MCP clients are told.
	Version string
	// WebDir is the folder of the built frontend to serve, or "" to serve none.
	WebDir string
	// ObjectOrigin is the address of the attachments bucket, such as
	// https://<account>.r2.cloudflarestorage.com, which the page's security policy allows.
	ObjectOrigin string
	// GitHubWebhookSecret checks GitHub webhook signatures; "" turns the webhook off.
	GitHubWebhookSecret string
	// GitHub applies webhook deliveries and reads from GitHub. It is required when
	// GitHubWebhookSecret is set, and nil otherwise.
	GitHub *github.Service
	// CLIDir is the folder of the signed CLI release to offer for download, or "" to offer none.
	CLIDir  string
	Discord *discord.Bot
}

type server struct {
	logger         *slog.Logger
	db             *sql.DB
	store          *store.Store
	auth           *auth.Service
	origin         string
	secureCookie   bool
	cookieName     string
	trustedProxies []netip.Prefix
	perToken       *ratelimit.Limiter
	// perPollIP limits how often one address may check on CLI sign-in requests.
	perPollIP     *ratelimit.Limiter
	stop          <-chan struct{}
	mcp           *mcp.Server
	cliDir        string
	webhookSecret string
	github        *github.Service
	discord       *discord.Bot
	mux           *http.ServeMux
}

// New returns the server's HTTP handler, with request logging and panic recovery around every
// route.
func New(opts Options) http.Handler {
	if opts.GitHubWebhookSecret != "" && opts.GitHub == nil {
		panic("httpserver: GitHubWebhookSecret needs the GitHub service")
	}

	s := &server{
		logger:         opts.Logger,
		db:             opts.DB,
		store:          opts.Store,
		auth:           opts.Auth,
		origin:         opts.PublicURL.Scheme + "://" + opts.PublicURL.Host,
		secureCookie:   opts.PublicURL.Scheme == "https",
		cookieName:     "sparrow_session",
		trustedProxies: opts.TrustedProxies,
		perToken:       ratelimit.New(tokenRequestsPerMinute, time.Minute, opts.Now),
		perPollIP:      ratelimit.New(tokenRequestsPerMinute, time.Minute, opts.Now),
		stop:           opts.Stop,
		mcp:            mcp.New(opts.Store, opts.PublicURL, opts.Logger, opts.Version),
		webhookSecret:  opts.GitHubWebhookSecret,
		github:         opts.GitHub,
		discord:        opts.Discord,
		cliDir:         opts.CLIDir,
		mux:            http.NewServeMux(),
	}
	if opts.GitHub != nil {
		s.mcp.UseGitHub(opts.GitHub)
	}
	// Over HTTPS the __Host- prefix makes browsers refuse the cookie from any other host or path.
	if s.secureCookie {
		s.cookieName = "__Host-sparrow_session"
	}

	s.mux.HandleFunc("GET /api/health", s.health)

	s.route("POST /api/auth/code", public, s.requestCode)
	s.route("POST /api/auth/verify", public, s.verifyCode)
	s.route("POST /api/auth/cli/verify", public, s.verifyCLICode)
	s.route("POST /api/auth/cli/login", public, s.startCLILogin)
	s.route("POST /api/auth/cli/login/poll", public, s.pollCLILogin)
	s.route("GET /api/auth/cli/requests/{code}", humanOnly, s.getCLILogin)
	s.route("POST /api/auth/cli/requests/{code}/approve", humanOnly, s.approveCLILogin)
	s.route("POST /api/auth/cli/requests/{code}/deny", humanOnly, s.denyCLILogin)
	s.route("POST /api/auth/sign-out", humanOnly, s.signOut)
	s.route("GET /api/me", signedIn, s.me)
	s.route("PATCH /api/me", humanOnly, s.updateProfile)
	s.route("GET /api/me/shortcuts", humanOnly, s.keyboardShortcuts)
	s.route("PATCH /api/me/shortcuts", humanOnly, s.updateKeyboardShortcut)
	s.route("GET /api/me/personal", humanOnly, s.personalWorkspace)
	s.route("POST /api/me/personal/changes", humanOnly, s.changePersonalWorkspace)
	s.route("GET /api/avatars", humanOnly, s.listProfileAvatars)

	s.route("GET /api/sessions", humanOnly, s.listSessions)
	s.route("DELETE /api/sessions", humanOnly, s.revokeAllSessions)
	s.route("DELETE /api/sessions/{id}", humanOnly, s.revokeSession)

	s.route("GET /api/discord/guilds", ownerOnly, s.listDiscordGuilds)
	s.route("POST /api/discord/guilds/{id}/approve", ownerOnly, s.approveDiscordGuild)
	s.route("POST /api/discord/guilds/{id}/revoke", ownerOnly, s.revokeDiscordGuild)
	s.route("GET /api/discord/links", ownerOnly, s.listDiscordLinks)
	s.route("DELETE /api/discord/links/{guild}/{user}", ownerOnly, s.unlinkDiscordMember)

	s.route("GET /api/github", ownerOnly, s.githubSettings)
	s.route("POST /api/github/refresh", ownerOnly, s.refreshGitHub)
	s.route("PUT /api/github/repositories/{id}/project", ownerOnly, s.linkGitHubRepository)
	s.route("POST /api/github/repositories/{id}/sync", ownerOnly, s.syncGitHubRepository)
	s.route("DELETE /api/github/channels/{key}", ownerOnly, s.removeDiscordChannel)
	s.route("GET /api/github/accounts", signedIn, s.listGitHubAccounts)

	s.route("GET /api/people", signedIn, s.listPeople)
	s.route("POST /api/people", ownerOnly, s.invitePerson)
	s.route("PUT /api/people/{id}/github", humanOnly, s.setGitHubLogin)
	s.route("POST /api/people/{id}/disable", ownerOnly, s.disablePerson)

	s.route("GET /api/tokens", humanOnly, s.listTokens)
	s.route("POST /api/tokens", humanOnly, s.createToken)
	s.route("POST /api/tokens/{id}/renew", humanOnly, s.renewToken)
	s.route("DELETE /api/tokens/{id}", humanOnly, s.revokeToken)

	s.route("GET /api/projects", signedIn, s.listProjects)
	s.route("POST /api/projects", humanOnly, s.createProject)
	s.route("GET /api/projects/{key}", signedIn, s.getProject)
	s.route("PATCH /api/projects/{key}", humanOnly, s.renameProject)
	s.route("DELETE /api/projects/{key}", ownerOnly, s.deleteProject)
	s.route("GET /api/projects/{key}/pull-requests", signedIn, s.listPullRequests)
	s.route("GET /api/projects/{key}/pull-requests/{id}", signedIn, s.getPullRequest)
	s.route("GET /api/projects/{key}/pull-requests/{id}/files", signedIn, s.listPullRequestFiles)
	s.route("GET /api/projects/{key}/pull-requests/{id}/file-content", signedIn, s.getPullRequestFileContent)
	s.route("GET /api/projects/{key}/pull-requests/{id}/commits", signedIn, s.listPullRequestCommits)
	s.route("GET /api/projects/{key}/pull-requests/{id}/commits/{sha}/files", signedIn, s.listPullRequestCommitFiles)
	s.route("GET /api/projects/{key}/pull-requests/{id}/checks", signedIn, s.getPullRequestChecks)
	s.route("GET /api/projects/{key}/pull-requests/{id}/checks/{check}", signedIn, s.getPullRequestCheck)
	s.route("GET /api/projects/{key}/pull-requests/{id}/checks/{check}/log", signedIn, s.getPullRequestCheckLog)
	s.route("PUT /api/projects/{key}/pull-requests/{id}/viewed-files", humanOnly, s.setPullRequestFilesViewed)
	s.route("POST /api/projects/{key}/pull-requests/{id}/refresh", signedIn, s.refreshPullRequest)
	s.route("GET /api/projects/{key}/milestones", signedIn, s.listMilestones)
	s.route("POST /api/projects/{key}/milestones", humanOnly, s.createMilestone)
	s.route("PATCH /api/milestones/{id}", humanOnly, s.updateMilestone)
	s.route("GET /api/projects/{key}/labels", signedIn, s.listLabels)
	s.route("POST /api/projects/{key}/labels", signedIn, s.createLabel)
	s.route("PATCH /api/projects/{key}/labels/{id}", signedIn, s.updateLabel)

	s.route("GET /api/projects/{key}/issues", signedIn, s.listIssues)
	s.route("GET /api/projects/{key}/findings", signedIn, s.listProjectFindings)
	s.route("POST /api/projects/{key}/issues", signedIn, s.createIssue)
	s.route("GET /api/issues/for-branch", signedIn, s.issueForBranch)
	s.route("POST /api/issues/move", signedIn, s.moveIssues)
	s.route("GET /api/issues/{key}", signedIn, s.getIssue)
	s.route("PATCH /api/issues/{key}", signedIn, s.updateIssue)
	s.route("POST /api/issues/{key}/move", signedIn, s.moveIssue)
	s.route("PATCH /api/issues/{key}/checklist", signedIn, s.updateChecklist)
	s.route("GET /api/issues/{key}/subissues", signedIn, s.listSubissues)
	s.route("POST /api/issues/{key}/subissues", signedIn, s.createSubissue)
	s.route("PATCH /api/issues/{key}/subissues/{subissue}", signedIn, s.updateSubissue)
	s.route("GET /api/issues/{key}/events", signedIn, s.listIssueEvents)
	s.route("GET /api/issues/{key}/comments", signedIn, s.listIssueComments)
	s.route("POST /api/issues/{key}/comments", signedIn, s.addIssueComment)
	s.route("POST /api/issues/{key}/fix-summary", signedIn, s.postFixSummary)

	s.route("GET /api/issues/{key}/reviews", signedIn, s.listRounds)
	s.route("POST /api/issues/{key}/reviews", signedIn, s.startRound)
	s.route("GET /api/issues/{key}/reviews/{round}", signedIn, s.getRound)
	s.route("POST /api/issues/{key}/reviews/{round}/finish", signedIn, s.finishRound)
	s.route("POST /api/issues/{key}/reviews/{round}/findings", signedIn, s.addFinding)
	s.route("GET /api/issues/{key}/findings", signedIn, s.listIssueFindings)
	s.route("GET /api/issues/{key}/reviews/{round}/findings/{finding}", signedIn, s.getFinding)
	s.route("POST /api/issues/{key}/reviews/{round}/findings/{finding}/status", signedIn, s.changeFindingStatus)
	s.route("PUT /api/issues/{key}/reviews/{round}/findings/{finding}/duplicate", signedIn, s.markDuplicate)
	s.route("GET /api/issues/{key}/reviews/{round}/findings/{finding}/comments", signedIn, s.listFindingComments)
	s.route("POST /api/issues/{key}/reviews/{round}/findings/{finding}/comments", signedIn, s.addFindingComment)
	s.route("PATCH /api/comments/{id}", signedIn, s.editComment)

	s.route("POST /api/issues/{key}/attachments", signedIn, s.beginAttachment)
	s.route("POST /api/attachments/{id}/complete", signedIn, s.completeAttachment)
	s.route("GET /api/issues/{key}/attachments", signedIn, s.listAttachments)
	s.route("POST /api/issues/{key}/subissues/{subissue}/attachments", signedIn, s.beginSubissueAttachment)
	s.route("GET /api/issues/{key}/subissues/{subissue}/attachments", signedIn, s.listSubissueAttachments)
	s.route("POST /api/issues/{key}/reviews/{round}/findings/{finding}/attachments", signedIn, s.beginFindingAttachment)
	s.route("GET /api/issues/{key}/reviews/{round}/findings/{finding}/attachments", signedIn, s.listFindingAttachments)
	s.route("GET /api/attachments/{id}", signedIn, s.downloadAttachment)
	s.route("GET /api/attachments/{id}/content", signedIn, s.attachmentContent)
	s.route("PUT /api/attachments/{id}/content", signedIn, s.replaceAttachmentContent)
	s.route("DELETE /api/attachments/{id}", humanOnly, s.deleteAttachment)

	s.route("GET /api/events", signedIn, s.listEvents)
	s.route("GET /api/events/stream", signedIn, s.streamEvents)

	// The MCP endpoint takes agent tokens and signed-in CLIs. It offers no server-to-client stream
	// and keeps no sessions, so GET and DELETE are refused as the transport allows.
	s.route("POST /mcp", toolCaller, s.serveMCP)
	s.mux.HandleFunc("GET /mcp", methodNotAllowed)
	s.mux.HandleFunc("DELETE /mcp", methodNotAllowed)

	s.route("GET /cli/{file}", public, s.serveCLIFile)

	if s.webhookSecret != "" {
		s.route("POST /api/webhooks/github", public, s.githubWebhook)
	}

	if opts.Discord != nil {
		s.mux.Handle("POST "+discord.InteractionsPath, opts.Discord)
	}

	// Unknown API paths answer in JSON, so they never fall through to the frontend.
	s.mux.HandleFunc("/api/", s.noSuchEndpoint)
	if opts.WebDir != "" {
		s.mux.Handle("/", newFrontend(opts.WebDir, opts.ObjectOrigin))
	}

	return recoverPanics(opts.Logger, logRequests(opts.Logger, s.mux))
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()

	if err := s.db.PingContext(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *server) serveMCP(w http.ResponseWriter, r *http.Request) error {
	s.mcp.ServeHTTP(w, r, identityFrom(r.Context()).caller())
	return nil
}

// noSuchEndpoint answers an API request no route takes: 405 with the allowed methods when the
// path exists for other methods, and 404 otherwise.
func (s *server) noSuchEndpoint(w http.ResponseWriter, r *http.Request) {
	var allowed []string
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		probe := r.Clone(r.Context())
		probe.Method = method
		if _, pattern := s.mux.Handler(probe); pattern != "/api/" {
			allowed = append(allowed, method)
		}
	}

	if len(allowed) > 0 {
		w.Header().Set("Allow", strings.Join(allowed, ", "))
		writeJSON(w, http.StatusMethodNotAllowed, errorBody{Error: r.Method + " is not allowed on " + safeRequestPath(r) + "; use " + strings.Join(allowed, ", ")})
		return
	}
	writeJSON(w, http.StatusNotFound, errorBody{Error: "no such API endpoint: " + r.Method + " " + safeRequestPath(r)})
}

func methodNotAllowed(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Allow", http.MethodPost)
	w.WriteHeader(http.StatusMethodNotAllowed)
}
