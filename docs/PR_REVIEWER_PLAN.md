# Built-in Real-Time PR Reviewer Plan

A fast, real-time GitHub pull request reviewer built into the Super Sparrow desktop app, made for large AI-agent-generated PRs. It reads through the Go server, posts through the developer's own `gh` CLI, and ties the diff to Super Sparrow's issues, plans, and agent findings. Inspired by [Pulldash](https://github.com/coder/pulldash).

## 1. Why Build This Inside Super Sparrow

Super Sparrow already has the hard pieces:

- **GitHub App authentication** (`server/internal/github/app.go`) with JWT signing and cached installation tokens, so the server reads private repositories without personal tokens.
- **Deduplicated GitHub webhooks** (`server/internal/github/service.go`, `deliveries.go`, `github_deliveries`) for `pull_request`, `pull_request_review`, `pull_request_review_comment`, `issue_comment`, `check_suite`, `check_run`, and `status`.
- **Server-Sent Events** (`server/internal/httpserver/event_handlers.go`, `web/src/queries/live-events.ts`) that push every committed event to open apps.
- **The Tauri desktop app** (`desktop/src-tauri/`) with an origin-scoped command bridge (`web/src/lib/desktop.ts`), which can run the developer's signed-in `gh` CLI.
- **Pull requests per project** (`web/src/routes/$projectSlug.pulls.tsx`), linked to issues, which becomes the entry point to the reviewer.
- **Agent findings with locations**: findings already store `file_path`, `line`, and `commit_sha` (`server/migrations/0002_reviews_comments_events.sql`), so they can be shown on the diff.

## 2. Decisions

1. **Desktop app only.** The reviewer is built for the desktop app. No browser fallback is designed or tested; pages that need `gh` say so when `desktopInvoke()` is null.
2. **Reads through the server, writes through `gh`.**
   - Reads (PR details, files, patches, file contents, threads, comments, checks, merge state) go through the Go server with the GitHub App installation token, cached by commit SHA and invalidated by webhooks.
   - Writes run locally through the developer's `gh` CLI from Tauri commands, so they appear on GitHub under the developer's own account. The server stores no user GitHub tokens.
3. **Plain comments, no review batching.** Every comment posts immediately, as on github.com outside a review. There is no pending review, no "Submit review" step, and no Approve or Request changes. Supported writes:
   - Line and multi-line comments on the diff, and file-level comments.
   - Replies to a thread, and resolving or unresolving it.
   - General PR comments in the conversation.
   - Editing and deleting one's own comments.
   - Merging (merge, squash, or rebase, offering only the methods the repository allows), closing, and reopening.
4. **Unified and split diffs**, switched from the toolbar or a shortcut and remembered in `localStorage`.
5. **Viewed files tracked by blob SHA** per person in SQLite. Files untouched by a new push stay viewed; changed files show **Changed since viewed**, with a diff of just what changed since then.
6. **Live updates without reloading.** Webhooks evict the server's cache, write an event, and push it over SSE. The open PR updates (commits, checks, comments, threads, merge state) without losing a comment being typed or the scroll position.
7. **No AI summary** of PRs.

## 3. From Pulldash, and Beyond It

### Adopted from Pulldash

- **Web Worker pool** for patch parsing, intra-line diffing, and syntax highlighting, so scrolling stays smooth on very large diffs.
- **Virtualized rows** (`@tanstack/react-virtual`): only visible rows are in the DOM.
- **An external store** (`useSyncExternalStore`) for focus, selection, and composer state, so moving the cursor re-renders two lines, not the whole diff or file tree.
- **Directory-first file tree** and a fuzzy file finder.
- **A precomputed line index** so arrow-key movement needs no DOM queries.

### Not copied

- Pulldash hard-codes `side: "RIGHT"` on draft comments; every comment here keeps the side it was written on.
- Pulldash's pending-review flow is dropped, per decision 3.

### Where Super Sparrow goes further

- **Live updates** from webhooks and SSE; Pulldash runs entirely in the browser and has no webhook listener.
- **Server-side caching by SHA** and **pre-warming** of file lists when a push arrives.
- **Pre-parsing the next and previous files** so `J`/`K` file switching is instant.
- **Nothing folded**: a diff shows its hunks with expandable context like GitHub, a Full file switch in the toolbar shows every line, and no file starts folded.
- **Super Sparrow integration** (section 8): findings on the diff, the linked issue's plan beside it, and PR threads available to agents.

## 4. Database and Store

### Migration `server/migrations/0029_pull_request_viewed_files.sql`

```sql
CREATE TABLE github_pull_request_viewed_files (
  pull_request_id INTEGER NOT NULL REFERENCES github_pull_requests (id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES actors (id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 1024),
  file_sha TEXT NOT NULL CHECK (length(file_sha) BETWEEN 1 AND 128),
  head_sha TEXT NOT NULL CHECK (length(head_sha) = 40),
  viewed_at TEXT NOT NULL,
  PRIMARY KEY (pull_request_id, person_id, path)
) STRICT;
```

`head_sha` is the PR head when the file was marked viewed. It lets the reviewer show only what changed in a file since then. The primary key already serves lookups by PR and person, so no extra index is needed.

### Store (`server/internal/store/github_review.go`)

Following the patterns in `server/internal/store/github.go`:

- `GetGitHubPullRequestForProject(ctx, projectKey, pullID)`: one PR of the project with its reviews, repository, head SHA, and linked issue key; `ErrNotFound` when the PR is not linked to that project.
- `ListGitHubPullRequestViewedFiles(ctx, pullID, personID)`: the person's viewed files.
- `SetGitHubPullRequestFilesViewed(ctx, by, projectKey, pullID, files, viewed)`: for one file or a whole folder at once. Requires a human actor, checks the PR belongs to the project, upserts or deletes the rows, and writes one `github.pull_request.files_viewed` or `github.pull_request.files_unviewed` event in the same transaction.
- `RecordGitHubPullRequestActivity(ctx, deliveryID, eventName, repositoryID, number, kind, login, details)`: claims the webhook delivery and records comment edits and deletions and thread resolutions on known PRs, so SSE refreshes open apps.

Viewed-file events are personal bookkeeping: they are kept out of the activity feed, the issue activity tab, and Discord.

## 5. Go Server

### 5.1 GitHub App client (`server/internal/github/app.go`)

- `postAsInstallation(ctx, installationID, path, body, dst)` for GraphQL, with the same 401 retry as `getAsInstallation`.
- `getRawAsInstallation(ctx, installationID, path, maxBytes)` for raw file contents (`Accept: application/vnd.github.raw+json`), capped at 2 MiB per file.
- Error messages stay bounded in size and never contain credentials.

### 5.2 Cache (`server/internal/github/pr_cache.go`)

A bounded in-memory cache owned by `github.Service`, safe for concurrent use, with entry and byte limits so a small server stays lean:

- **PR files**, keyed by `(repoID, number, headSHA)`: the changed files with patches, blob SHAs, status, and `previous_filename` for renames. Immutable.
- **File contents**, keyed by `(repoID, commitSHA, path)`: UTF-8 text, skipping binary files and files over 2 MiB. Immutable.
- **PR detail**, keyed by `(repoID, number)`: description, base and head SHAs, merge base, merge state, allowed merge methods, review threads with comments, conversation comments, and check runs. Evicted by any webhook for the PR, with a 60-second safety TTL.
- **Request coalescing** (`singleflight`): simultaneous opens of one PR share one GitHub fetch.

### 5.3 PR reader (`server/internal/github/pr_detail.go`)

- `GetPullRequestDetail(ctx, projectKey, pullID, personID)` loads the stored PR and repository, then in parallel reads the cached or live GitHub detail (one GraphQL query) and the person's viewed files.
  - Review threads and their comments are paginated (`first: 100` with cursors); large AI PRs can exceed 100 threads.
  - The merge state comes from GraphQL `mergeable` and `mergeStateStatus`, with the blocking reasons (failing required checks, missing required reviews, conflicts), and the repository's `mergeCommitAllowed`, `squashMergeAllowed`, and `rebaseMergeAllowed`.
  - The merge base comes from `GET /repos/{owner}/{repo}/compare/{base_sha}...{head_sha}` (`merge_base_commit.sha`). GitHub's PR diff is against the merge base, not the base branch tip, so the old side of the diff must be read at the merge base or expanded lines will not line up.
- `ListPullRequestFiles(ctx, projectKey, pullID)` reads `GET /repos/{owner}/{repo}/pulls/{number}/files?per_page=100`, page by page, up to GitHub's limit of **3,000 files**. When `changed_files` is larger than the files returned, the response says `truncated: true`. GitHub leaves out `patch` for very large diffs; such files are returned with `patch_missing: true`, and the frontend rebuilds their diff from the old and new contents.
- `GetPullRequestFileContent(ctx, projectKey, pullID, ref, path)` accepts as `ref` only the PR's merge base, its head, or a head SHA recorded in the person's viewed files, never an arbitrary ref. `path` must be relative with no `..`.
- `RefreshPullRequest(ctx, projectKey, pullID)` evicts the PR's detail cache, re-fetches it, saves any changed PR, review, or check state to SQLite with an event, and returns the fresh detail. The frontend calls it right after a `gh` write, so the change shows without waiting for GitHub's webhook.
- **Pre-warming:** when a `pull_request` webhook arrives with `opened`, `reopened`, `synchronize`, or `ready_for_review`, the PR's detail cache is evicted and a bounded background job fetches the new head's file list.

### 5.4 Webhooks (`server/internal/github/service.go`, `deliveries.go`)

- `pull_request`: evict detail, existing store update and check refresh, pre-warm files.
- `pull_request_review`: evict detail, existing store update.
- `pull_request_review_comment`: `created` (existing), plus `edited` and `deleted`: evict detail, `RecordGitHubPullRequestActivity` (`github.comment.updated`, `github.comment.deleted`).
- `issue_comment` on a PR: `created` (existing), plus `edited` and `deleted`, handled the same way.
- `pull_request_review_thread` (new): `resolved` and `unresolved`: evict detail, record `github.thread.resolved` or `github.thread.unresolved`.
- `check_suite`, `check_run`, `status`: evict detail for PRs matching `(repoID, headSHA)`, existing `refreshChecks`.

The GitHub App must subscribe to the **Pull request review thread** event; add it to the setup steps in `docs/DEPLOYMENT.md`.

### 5.5 HTTP API (`server/internal/httpserver/pr_review_handlers.go`)

- `GET /api/projects/{key}/pull-requests/{id}` (`signedIn`): `{ pull_request, detail, viewed_files }`.
- `GET /api/projects/{key}/pull-requests/{id}/files` (`signedIn`): `{ head_sha, merge_base_sha, files, truncated }`.
- `GET /api/projects/{key}/pull-requests/{id}/file-content?ref=&path=` (`signedIn`): `{ path, ref, content, binary, too_large }`.
- `PUT /api/projects/{key}/pull-requests/{id}/viewed-files` (`humanOnly`): `{ files: [{ path, file_sha }], viewed }`.
- `POST /api/projects/{key}/pull-requests/{id}/refresh` (`signedIn`).
- `GET /api/projects/{key}/pull-requests/{id}/checks` (`signedIn`): `{ checks }`, read from GitHub now, past the cache.
- `GET /api/projects/{key}/pull-requests/{id}/checks/{check}` (`signedIn`): `{ id, status, conclusion, started_at, completed_at, steps_status, steps, annotations }` for one check run of the head.
- `GET /api/projects/{key}/pull-requests/{id}/checks/{check}/log` (`signedIn`): `{ log, available, truncated }`.

The Checks tab lists workflows and jobs and shows the selected job's steps, annotations, and log in collapsible groups. A running job refreshes every few seconds and follows its log. Steps and logs need the App's read-only Actions permission; without it the tab shows a note and a link to GitHub.

The CSP needs no change: without a `worker-src` directive, workers fall back to `script-src 'self'`, which already allows the same-origin worker files Vite builds.

## 6. Desktop `gh` Bridge

`desktop/src-tauri/src/gh_cli.rs`, with commands registered in `lib.rs` and `build.rs` and granted only to the server's origin, like the existing native commands.

### Execution rules

- Never run a shell. Call `Command::new("gh")` with an argument array.
- Send every user-written text as JSON on stdin (`--input -`), never as an argument.
- Validate in Rust before running `gh`:
  - `repo` matches `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`.
  - `pr_number` and `comment_id` are positive integers.
  - `commit_id` and `sha` are 40-character hex.
  - `side` and `start_side` are `LEFT` or `RIGHT`; `merge_method` is `merge`, `squash`, or `rebase`.
  - `thread_id` matches `^[A-Za-z0-9_=-]{1,128}$`.
  - `body` is non-empty and at most 65,536 characters.
- Run `gh` in `spawn_blocking` with a timeout.
- Report "gh is not installed", "gh is not signed in (run `gh auth login`)", and GitHub's own error message as distinct errors.

### Safety

- **Right account:** before any write, the frontend checks that `gh`'s login matches the person's linked GitHub login (`github_accounts`), and blocks writes with a clear message when it does not.
- **Native confirmation:** merge and close open a native Tauri dialog naming the repository, PR number, and merge method. Script in the page cannot click a native dialog, so injected script cannot merge or close PRs.
- **Merge guard:** merges send the head SHA the person saw (`sha`), so GitHub refuses the merge if new commits arrived in the meantime.

### Commands

1. `gh_status()` → `{ available, authenticated, login, error }` (`gh api user --jq .login`).
2. `gh_pr_comment({ repo, pr_number, body })` → `POST repos/{repo}/issues/{pr_number}/comments`.
3. `gh_pr_line_comment({ repo, pr_number, commit_id, path, line?, side?, start_line?, start_side?, subject_type, body })` → `POST repos/{repo}/pulls/{pr_number}/comments`. `subject_type` is `line` or `file`; file comments need no line.
4. `gh_pr_reply({ repo, pr_number, comment_id, body })` → `POST repos/{repo}/pulls/{pr_number}/comments/{comment_id}/replies`.
5. `gh_comment_edit({ repo, comment_id, kind, body })` → `PATCH repos/{repo}/pulls/comments/{id}` or `issues/comments/{id}`.
6. `gh_comment_delete({ repo, comment_id, kind })` → `DELETE` on the same paths.
7. `gh_thread_resolve({ thread_id, resolved })` → GraphQL `resolveReviewThread` or `unresolveReviewThread`, with the ID passed as a variable (`-f threadId=`).
8. `gh_pr_merge({ repo, pr_number, sha, merge_method })` → native confirmation, then `PUT repos/{repo}/pulls/{pr_number}/merge`.
9. `gh_pr_set_state({ repo, pr_number, state })` → native confirmation for `closed`, then `PATCH repos/{repo}/pulls/{pr_number}` with `open` or `closed`.

### Frontend wrapper (`web/src/lib/gh-cli.ts`)

Typed functions over `desktopInvoke`. After each successful write it calls the PR's `refresh` endpoint, so the change shows at once; SSE updates every other open app.

## 7. Frontend

### 7.1 Dependencies (exact pins, `bun add --exact`)

- `@tanstack/react-virtual` for diff rows and large file trees.
- `diff` for intra-line diffs and for rebuilding diffs whose patch GitHub left out.
- `refractor` for syntax highlighting in the workers.

### 7.2 Workers

- `web/src/lib/pr-diff-worker.ts`:
  - Parses patches into hunks and skip blocks.
  - Pairs removed and added lines for intra-line highlighting (`diffWords`, with length caps so minified lines cannot stall a worker) and for split rows.
  - Builds the diff from old and new contents when the patch is missing, and diffs a file between two heads for "changed since viewed".
  - Highlights with `refractor`, loading each language on first use, and returns **token arrays** (`[className, text]`) that React renders as `<span>`s. No HTML strings and no `innerHTML`.
- `web/src/lib/pr-diff-pool.ts`:
  - Starts workers on demand, up to `clamp(hardwareConcurrency - 1, 2, 6)`, sized for WebKitGTK's memory use.
  - An LRU of parsed diffs keyed by blob SHA, so returning to a file is instant.
  - `prewarm(files, index)` queues the next and previous files at low priority.
- `web/src/lib/pr-file-utils.ts`:
  - `sortFilesLikeTree(files)`: folders before files, alphabetical within each.
  - `isNoisyFile(file)`: lockfiles, generated files, build output, snapshots, and diffs over 1,500 changed lines, which are not parsed ahead of being opened.
  - `fileViewedStatus(file, viewed)`: `"unviewed" | "viewed" | "changed"`.

### 7.3 Review store (`web/src/lib/pr-review-store.ts`)

A `useSyncExternalStore` store for short-lived interaction state only. Server data stays in TanStack Query and the selected file stays in the URL, per `AGENTS.md`.

- `diffMode`: `"unified" | "split"` (also in `localStorage`).
- `focusedRow`, `selection` (`{ startLine, endLine, side } | null`), `composer` (`{ path, line?, startLine?, side?, subjectType } | null`).
- Unsent comment text, kept per PR in `sessionStorage` so an accidental reload or file switch does not lose it.
- `hideWhitespace`, `wrapLines`, `hideViewed`.

### 7.4 Routes and queries

- `$projectSlug.pulls.tsx`: a PR title opens `/$projectSlug/pulls/$pullId`; an icon beside it still opens GitHub.
- `$projectSlug.pulls_.$pullId.tsx`: the full-height review page. The selected file is in the URL search (`?file=`), so links to a file work.
- `web/src/queries/github.ts`:
  - `pullRequestDetailQuery(projectKey, pullID)`.
  - `pullRequestFilesQuery(projectKey, pullID, headSHA)` with `staleTime: Infinity`, since one commit's diff never changes.
  - `pullRequestFileContentQuery(projectKey, pullID, ref, path)` with `staleTime: Infinity`.
  - `ghStatusQuery` for the desktop `gh` sign-in.
- `web/src/queries/live-events.ts`: `github.*` events invalidate the PR's detail query; the files query changes only when the head SHA does, so comment and check events never re-fetch the diff.
- `web/src/lib/github-events.ts`: labels for the new event kinds.

### 7.5 Components (`web/src/components/pr-review/`)

1. **`pr-review-header.tsx`**: back link, state badge, `#number` and title, `head → base` branch pill, `+/−` counts, file count, linked issue pill, live dot, checks popover, unified/split toggle, file finder button, GitHub link, the `gh` account shown, and the **Merge** menu (allowed methods only, blocking reasons listed, disabled while blocked) with Close and Reopen.
2. **`pr-overview-tab.tsx`**: the description through `MarkdownView`, checks, the conversation timeline, and a comment box (`gh_pr_comment`).
3. **`pr-file-tree.tsx`**: folders, a filter box, `X / Y viewed` progress, status (`A`/`M`/`D`/`R`), `+N/−M`, thread and finding counts, a viewed checkbox per file and per folder, an amber dot on files changed since viewed, and a "hide viewed" toggle.
4. **`pr-diff-viewer.tsx`**:
   - One virtual list of hunks, skip blocks, threads, findings, and the composer, with measured heights for threads and composers.
   - Unified and split layouts; split comments go to `LEFT` or `RIGHT` by column.
   - A hover `+` on lines inside hunks and Shift+click for ranges. Unchanged lines outside the hunks cannot take line comments (GitHub refuses them); the file header offers a **file comment** instead.
   - "Show 20 more lines" and "Show all" on the skip rows between hunks, and the Full file switch, read at the head.
   - A banner on files whose diff was rebuilt because GitHub left out the patch.
   - **Changed since viewed** files offer "Show changes since I viewed it", diffing the file between the recorded head and the current head.
   - Whitespace-insensitive and wrapped-line modes, computed client-side.
5. **`pr-thread.tsx` and `pr-comment-composer.tsx`**:
   - Threads show resolved and outdated badges, bodies through `MarkdownView`, Resolve/Unresolve, Reply, and Edit and Delete on one's own comments.
   - The composer posts at once with **Comment** (`Mod+Enter`). A **Suggest change** button inserts a ` ```suggestion ` block filled with the selected lines, and suggestion blocks in threads render as small diffs.
6. **`pr-file-finder.tsx`**: a fuzzy finder over all changed files with viewed state, status, counts, and thread counts.

### 7.6 Keyboard shortcuts

Shortcuts are defined in `server/internal/keyboard/definitions.json` in a "Pull request page" group, so people can rebind them in Settings, and they may share keys with the issue list and issue page because those pages are never open together. `Mod+K` stays the global command palette and `C` stays "new issue", so commenting uses `R`.

| Key             | Action                                       |
| --------------- | -------------------------------------------- |
| `J` / `K`       | Next / previous file                         |
| `↓` / `↑`       | Next / previous line                         |
| `N` / `P`       | Next / previous hunk                         |
| `]` / `[`       | Next / previous thread or finding            |
| `V`             | Mark file viewed and go to the next unviewed |
| `R`             | Comment on the focused line or selection     |
| `X`             | Switch unified / split                       |
| `T`             | File finder (GitHub's key for it)            |
| `1` / `2` / `3` | Files / Conversation / Checks tab            |
| `B`             | Show or hide the file tree                   |
| `L`             | Show or hide the linked issue                |
| `Z`             | Wrap long lines                              |
| `O`             | Open on GitHub                               |
| `U`             | Back to the pull request list                |
| `Mod+Enter`     | Post the comment                             |
| `Escape`        | Close the composer or finder                 |

## 8. Super Sparrow Integration

- **Findings on the diff:** open findings of the linked issue whose `file_path` is in the PR are shown inline at their line, with Fix, Won't fix, and Later (`F`, `W`, `D`, the existing finding shortcuts).
- **The linked issue beside the diff:** a collapsible panel with the issue's plan and checklist, so the reviewer checks the code against the plan.
- **Threads to findings:** a thread's **Create finding** button files it as a finding on the linked issue, with an editable title, severity, and fix, the thread's comments as the problem, and a link back to GitHub as evidence. The finding is marked Fix so an agent works on it. It joins the issue's round in progress, or else gets a round of its own that is finished at once.
- **Threads for agents (MCP):** a read-only `list_pull_request_threads` tool returns the PR's unresolved threads with path, line, and comments, so Claude Code or Codex can address GitHub comments and report back with `post_fix_summary`. Its arguments and output are documented in `docs/MCP.md`.

## 9. Security and Boundaries

- **SQLite is the source of truth:** viewed-file changes commit with their event in one transaction.
- **Actor integrity:** viewed files take the person from the session (`humanOnly`); agents cannot mark files viewed. GitHub writes use the developer's own `gh` sign-in, checked against their linked GitHub login.
- **Untrusted input:** PR descriptions, comments, filenames, and diff text are untrusted. Markdown goes through `MarkdownView` (DOMPurify), diff text is rendered as React text nodes, and links go through `webUrl()`.
- **CSP unchanged:** no `'unsafe-inline'`, no new directives.
- **No shell injection:** `gh_cli.rs` validates every identifier and sends bodies on stdin.
- **Destructive actions confirmed natively:** merge and close need a native dialog.
- **No new configuration:** the GitHub App configuration is reused; the App only gains the review thread event subscription.

## 10. Implementation Order

Two releases: first a read-only reviewer that is useful on its own, then commenting and merging.

### Release 1: read-only reviewer

- [x] **Phase 1, database and store:** migration `0029`, `github_review.go`, and tests for the migration, project-scoped lookup, viewed files with their events, folder marking, and the human-only rule.
- [x] **Phase 2, GitHub reader and webhooks:** `app.go` additions, `pr_cache.go`, `pr_detail.go` (GraphQL with thread pagination, merge base, 3,000-file listing, missing patches, contents, pre-warming), new webhook cases, and tests against a mocked GitHub API.
- [x] **Phase 3, HTTP API:** `pr_review_handlers.go`, routes, `docs/API.md`, and API tests.
- [x] **Phase 4, workers and store:** the pinned dependencies, worker, pool, file utilities, review store, token styles in `styles.css`, and tests for patch parsing, split pairing, intra-line diffs, rebuilt diffs, and tree sorting.
- [x] **Phase 5, review page:** the route, header (without writes), file tree, diff viewer, file finder, shortcuts in `definitions.json`, findings on the diff, the issue panel, the link from the pulls list, live invalidation, and frontend tests.

### Release 2: commenting and merging

- [x] **Phase 6, `gh` bridge:** `gh_cli.rs` with native confirmations, Rust tests for validation and argument building, and `web/src/lib/gh-cli.ts`.
- [x] **Phase 7, writing in the UI:** composer, replies, edits, deletes, resolving, file comments, suggestions, the conversation comment box, merge and close, the account check, "Create finding", and the `list_pull_request_threads` MCP tool.
- [x] **Phase 8, documentation:** `docs/SRS.md` (requirements and data model), `docs/PLAN.md`, `docs/API.md`, `docs/MCP.md`, and the webhook event in `docs/DEPLOYMENT.md`.

## 11. Verification

1. **Go:** `make check-go` and `make test-go`.
2. **Web:** `make check-web`, `make test-web`, and `make build-web` (the workers bundle as same-origin files under `assets/`).
3. **Desktop:** `make check-desktop` and `cd desktop/src-tauri && cargo test`.
4. **MCP:** call `list_pull_request_threads` against a running server and check its response.
5. **End to end in the desktop app:**
   - Open a PR with 50+ files and check smooth scrolling in both layouts, and a file whose patch GitHub left out.
   - Mark files viewed, push a commit touching one file, and check that only it turns "Changed since viewed" with no reload, and that "changes since I viewed it" shows just the new change.
   - Post a line comment, a file comment, and a reply; edit and delete one; resolve a thread. Check that GitHub shows them under your account and that a second open app updates live.
   - Merge a PR with each allowed method through the native confirmation, and check that a merge is refused after a new push.
