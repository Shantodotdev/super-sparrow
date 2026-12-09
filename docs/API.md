# HTTP API

The Go server's JSON API, for the web interface, the CLI, and scripts. The handlers are in `server/internal/httpserver`, and their JSON shapes are in `views.go`.

## Conventions

- **Authentication.** The desktop app sends the session cookie that sign-in sets. A signed-in CLI sends `Authorization: Bearer ssc_…`, and may add `Sparrow-Agent: claude-code` or `codex` to act as that person's agent. Agent tokens on machines without a person send `Authorization: Bearer ssp_…` (the scheme in any case). A request that changes data and carries an `Origin` header must come from `PUBLIC_URL`.
- **Access.** Each endpoint below is open to everyone signed in, people and agents, unless marked _person_ (no agents), _owner_ (owners, in the desktop app), _app_ (the desktop app's session, not the CLI), or _public_.
- **Errors.** Every error is `{"error": "…"}`. A validation error also names the request field at fault: `{"error": "is required", "field": "title"}` with status 400. Other statuses are 401 (not signed in), 403 (not allowed), 404, 405 with `Allow` (a known path with another method), 409 (a conflict, or a move the record cannot make, such as a finding from `open` to `verified`), and 429 with `Retry-After`.
- **Bodies.** Unknown fields are refused. In a `PATCH`, a field that is absent stays as it is, and `""` or `null` clears an optional field. A required field refuses both.
- **Keys.** Projects are addressed by key (`WP`), issues by key (`WP-142`), rounds by number, and findings by label within their round (`R3`, `r3`, or `3`). Keys are matched without regard to case.
- **Times** are RFC 3339 in UTC. Unset IDs and text are `""`, and unset times are `null`.

## Sign-in, sessions, people, and tokens

| Method and path                              | Access      | What it does                                                                                                                |
| -------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                            | public      | `{"status": "ok"}` when the database answers                                                                                |
| `POST /api/auth/code`                        | public      | `{email}`; emails a code to an active teammate, with the same answer either way                                             |
| `POST /api/auth/verify`                      | public      | `{email, code}`; sets the session cookie and returns `{actor}`. Ten checks per IP an hour                                   |
| `POST /api/auth/cli/verify`                  | public      | `{email, code, device_label}`; signs the CLI in with an emailed code and returns `{token, session, actor}` once             |
| `POST /api/auth/cli/login`                   | public      | `{device_label}`; starts a CLI sign-in. Returns `{device_code, user_code, expires_at, interval_seconds, approve_url}`       |
| `POST /api/auth/cli/login/poll`              | public      | `{device_code}`; `{status}` is `pending`, `denied`, or `expired`. Once approved, `claimed` with `{token, session, actor}`   |
| `GET /api/auth/cli/requests/{code}`          | person      | A pending CLI sign-in: `{device_label, requested_from, same_address, expires_at, created_at}`                               |
| `POST /api/auth/cli/requests/{code}/approve` | person, app | Signs the CLI in as the caller. CLI sessions and agents are refused                                                         |
| `POST /api/auth/cli/requests/{code}/deny`    | person, app | Refuses the CLI sign-in                                                                                                     |
| `POST /api/auth/sign-out`                    | person      | Ends this app or CLI session                                                                                                |
| `GET /api/me`                                |             | `{actor}`, the caller                                                                                                       |
| `PATCH /api/me`                              | person      | `{display_name?, avatar_id?}`; changes only the signed-in person. Empty or null avatar restores initials. Returns `{actor}` |
| `GET /api/avatars`                           | person      | `{avatars: [{id, name, url}]}`; built-in avatar choices accepted by profile updates                                         |
| `GET /api/sessions`                          | person      | The caller's signed-in devices, with `current` marking this one                                                             |
| `DELETE /api/sessions`                       | person      | Signs out everywhere                                                                                                        |
| `DELETE /api/sessions/{id}`                  | person      | Signs out one device                                                                                                        |
| `GET /api/people`                            |             | Every actor: people, agents, and the system. Agents get no email addresses                                                  |
| `POST /api/people`                           | owner       | `{display_name, email, role}`; adds and emails a teammate. Returns `{actor, invitation_sent}`                               |
| `POST /api/people/{id}/disable`              | owner       | Disables a person and their agents, and ends their sessions and tokens                                                      |
| `GET /api/tokens`                            | person      | The caller's agent tokens; `?all=true` lists everyone's, for owners                                                         |
| `POST /api/tokens`                           | person      | `{agent_name, label}`; returns `{token, secret}`. The secret is shown only here                                             |
| `POST /api/tokens/{id}/renew`                | person      | Another 90 days, for the token's own person                                                                                 |
| `DELETE /api/tokens/{id}`                    | person      | Revokes a token; owners can revoke anyone's                                                                                 |

## Projects, milestones, and labels

| Method and path                         | Access | What it does                                                             |
| --------------------------------------- | ------ | ------------------------------------------------------------------------ |
| `GET /api/projects`                     |        | `{projects}` in key order                                                |
| `POST /api/projects`                    | person | `{key, name}`                                                            |
| `GET /api/projects/{key}`               |        | `{project}`                                                              |
| `PATCH /api/projects/{key}`             | person | `{name}`; the key never changes                                          |
| `DELETE /api/projects/{key}`            | owner  | Deletes the project and everything in it; its history stays              |
| `GET /api/projects/{key}/milestones`    |        | `{milestones}` in position order                                         |
| `POST /api/projects/{key}/milestones`   | person | `{name}`; returns `{milestone}` with calculated status                   |
| `PATCH /api/milestones/{id}`            | person | `{name?, position?}`; returns `{milestone}`                              |
| `GET /api/projects/{key}/labels`        |        | `{labels}` in name order                                                 |
| `POST /api/projects/{key}/labels`       |        | `{name, color?}`; color is a six-digit hexadecimal value                 |
| `PATCH /api/projects/{key}/labels/{id}` |        | Supplied `name` and/or `color`; returns `{label}`. Emits `label.updated` |

Milestone status is read-only and calculated from its assigned full issues on every read: `planned` when empty or all issues are Backlog/Todo; `done` when every issue is Done/Canceled; otherwise `active` when any issue has started or finished. Reopening or reassigning issues recalculates status automatically. Subissues do not determine milestone status. Milestone create/update requests reject `status`.

Project responses include `slug`, generated once from the project name and kept on rename. The SPA uses `/{slug}/issues` and `/{slug}/milestones`; HTTP API project endpoints continue to use the project key.

## Issues and plans

| Method and path                      | What it does                                                                                                                                                                                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects/{key}/issues`     | `{issues, next_before}`, newest first. Filters: `?status=todo,in_progress`, `?milestone=<id>`, `?assignee=<id>`. Pages: `?limit=` (1 to 200, 50 by default) and `?before=<next_before>`, which is `null` on the last page                                                                |
| `POST /api/projects/{key}/issues`    | `{title, status, priority?, plan?, parent_issue_id?, milestone_id?, assignee_actor_id?, branch_name?, pull_request_url?, label_ids?}`                                                                                                                                                    |
| `GET /api/issues/{key}`              | `{issue}` with its `plan` and `checklist`                                                                                                                                                                                                                                                |
| `GET /api/issues/for-branch?branch=` | The issue that records the branch, or whose key the branch name contains                                                                                                                                                                                                                 |
| `PATCH /api/issues/{key}`            | Any of the creation fields plus `status`; `label_ids` replaces the set. A new `plan` needs the `plan_revision` it was edited from, and is refused with 409 when the plan has changed since. All of it applies in one transaction                                                         |
| `POST /api/issues/{key}/move`        | `{project}` (a project key). Moves the issue to that project in one transaction and returns `{issue}` with its new key. See below                                                                                                                                                        |
| `POST /api/issues/move`              | `{issues, project}`: up to 200 issue keys and a project key. Moves them all in one transaction, or none when one is refused, and returns `{issues}` with their new keys in the order given                                                                                               |
| `PATCH /api/issues/{key}/checklist`  | `{items: [{index, checked, text}]}`; ticks plan checklist items by index without rewriting the rest of the plan. `text` is the item's text as the caller read it; when the plan was edited and that index now holds another item, nothing changes and the 409 says where the item is now |

Moving an issue keeps its ID and takes the next number of the target project, so its key changes. The old key keeps resolving to the issue, in `GET /api/issues/{key}`, branch lookups, and every other path that takes a key, and the response carries the new key. Its subissues, review rounds, findings, comments, and attachments move with it. Labels follow by name and are created in the target project, with the same color, when it has none of that name. The milestone follows when the target has one of the same name and is cleared otherwise. Parent links between issues moved together are kept. Links to issues that stay behind are cleared: those children stay in the old project, and each records an `issue.updated` event there. The move is refused with 409 when another issue of the target project, or another issue in the same move, already uses the issue's branch name, and with 400 when an issue is already in the target project. Each issue records one `issue.moved` event in the target project, naming the old and new keys and the project it left. Earlier events keep the project they were written in, but stay in the issue's own history.

Priority is `urgent`, `high`, `medium`, `low`, or an empty string for no priority. `PATCH` accepts `priority: null` to clear it.

Issue statuses are `backlog`, `todo`, `in_progress`, `in_review`, `done`, and `canceled`. Lists leave out `plan` and `checklist`, and every issue carries `checklist_progress: {done, total}` and `plan_revision`, which goes up with every change to the plan, ticked checklist items included.

## Subissues

Subissues are lightweight children, separate from full issues and their existing `parent_issue_id` links. Their fields are title, Markdown description, ID, status, labels (`label_ids`, from the parent issue's project), and creator (`created_by_actor_id`). They have no reviews, findings, comments, assignees, priorities, milestones, branches, pull requests, or nested children. Review and discussion endpoints accept full issues only.

| Method and path                          | What it does                                                                                                                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/issues/{key}/subissues`        | `{subissues}` in ascending number order, including descriptions; an empty list is `[]`                                                                                                        |
| `POST /api/issues/{key}/subissues`       | `{title, description?, status, label_ids?}`; returns `{subissue}` with 201                                                                                                                    |
| `PATCH /api/issues/{key}/subissues/{id}` | Supplied `title`, `description`, `status`, and/or `label_ids` (replaces the set); returns `{subissue}`. Description edits require `description_revision`; a stale edit returns 409 atomically |

Each subissue returns `id` (UUID), `key` (such as `WP-142.1`), `issue_id`, `title`, `description`, `description_revision`, and `status`. Numbers increase within the parent without consuming project issue numbers. Title is required (up to 200 characters), description supports up to 100,000 characters, and status is required on creation and uses the issue statuses. `description: null` clears the description when paired with its revision; null titles and statuses are rejected. Omitted update fields are preserved. The subissue ID must belong to the issue in the path; otherwise the server returns 404.

People and agents use the same authenticated endpoints. Actor fields are rejected; the server derives identity from the session or token. Each committed creation or edit emits `issue.subissue_created` or `issue.subissue_updated` on the parent issue, with the subissue ID and number in its payload. These events appear in the parent history and event stream. The web interface shows subissues below the description and instead of review rounds in the sidebar, with creation available from either list. Clicking an existing subissue opens a right-side drawer: titles save on blur, statuses save immediately, and Markdown descriptions autosave with revision checks and recoverable drafts. MCP exposes `list_subissues`, `create_subissue`, `update_subissue`, and `set_labels`; the CLI can call them through `tool call`. Existing CLI issue commands operate on full issues. See [MCP.md](MCP.md) for tool arguments, pagination, and safe retries.

## Attachments

Files are attached to an issue and shown below its description, or to one of its subissues or findings and shown in that subissue or finding. They are stored in a dedicated, private Cloudflare R2 bucket (`ATTACHMENTS_R2_BUCKET`), not in the database, and the client uploads straight to R2. The bucket is not backed up, so an object that is lost leaves an attachment row with no file.

| Method and path                                | Access  | What it does                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/issues/{key}/attachments`           |         | JSON `{filename, content_type, byte_size}`. Creates a pending attachment and returns 201 `{attachment, upload: {url, method: "PUT", headers}}`. Any type up to 100 MB; a video up to 5 GB (413 when larger)                                                                                                                                                          |
| `POST /api/attachments/{id}/complete`          | creator | Call after the file is uploaded. The server reads the first bytes of the object to recognize its type and checks its size, then returns 200 `{attachment}`. An object that breaks the rules is deleted along with its row                                                                                                                                            |
| `GET /api/issues/{key}/attachments`            |         | `{attachments}`, oldest first. Pending attachments are not listed                                                                                                                                                                                                                                                                                                    |
| `GET /api/attachments/{id}`                    |         | Session or agent token. Answers 302 to a short-lived signed R2 URL. Images, video, audio, and PDF show in the page; every other type, including HTML and SVG, is forced to download                                                                                                                                                                                  |
| `GET /api/attachments/{id}/content`            |         | Streams the file's bytes through the server, as `application/octet-stream` with `nosniff`, a sandboxing `Content-Security-Policy`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`, and `ETag: "<revision>"`. 413 when the file is over 25 MB                                                                                                  |
| `PUT /api/attachments/{id}/content?revision=N` |         | The raw request body replaces the file; send the `revision` the edit started from. Returns 200 `{attachment}` with the next revision and the type recognized from the new bytes. 409 when the attachment is no longer at that revision, 400 when `revision` is missing or the body is empty, 413 when the body is over 25 MB. Any signed-in person or agent can edit |
| `DELETE /api/attachments/{id}`                 | person  | Deletes the attachment and its object. The creator can also delete an attachment that is still pending                                                                                                                                                                                                                                                               |

The client sends the file with the `method` and `headers` of `upload` (the `Content-Type` it declared) to `upload.url`. The upload goes to the bucket's origin, so the bucket needs a CORS rule for the app's origin; see [DEPLOYMENT.md](DEPLOYMENT.md).

The same create and list requests exist under `/api/issues/{key}/subissues/{subissue}/attachments` and `/api/issues/{key}/reviews/{round}/findings/{finding}/attachments`; the issue list holds only the issue's own files. Each attachment returns `id`, `project_key`, `issue_key`, `subissue_id` or `finding_id` when it belongs to one, `filename`, `content_type`, `byte_size`, `revision`, `url`, `created_by_actor_id`, `created_at`, and `updated_at`. A new attachment is at revision 1, and each replacement of its file raises it by one. Completed uploads write `attachment.created`, replaced files write `attachment.updated` (with the new `revision`), and deletions write `attachment.deleted`, all on the project.

## Reviews and findings

| Method and path                                            | What it does                                                                                                                                  |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/issues/{key}/reviews`                            | `{rounds}` in order                                                                                                                           |
| `POST /api/issues/{key}/reviews`                           | `{plan_coverage?}`; starts the next numbered review round, with at most one in progress                                                       |
| `GET /api/issues/{key}/reviews/{round}`                    | `{round, findings}`, most severe first                                                                                                        |
| `POST /api/issues/{key}/reviews/{round}/finish`            | `{summary}`                                                                                                                                   |
| `POST /api/issues/{key}/reviews/{round}/findings`          | `{severity, title, problem, fix, evidence?, file_path?, line?}`; severity is `blocking`, `should_fix`, or `nit`                               |
| `GET /api/issues/{key}/findings`                           | Every round's findings. `?status=open,fix` narrows them; duplicates are left out unless `?include_duplicates=true`                            |
| `GET /api/projects/{key}/findings`                         | `{findings, issues}`: every issue's findings, newest issue first, filtered like the issue's list, with a summary of each issue they belong to |
| `GET /api/issues/{key}/reviews/{round}/findings/{finding}` | `{finding}`                                                                                                                                   |
| `POST …/findings/{finding}/status`                         | `{status, reason?}`; returns `{finding, follow_up_issue}`                                                                                     |
| `PUT …/findings/{finding}/duplicate`                       | `{duplicate_of_finding_id}`, a finding on the same issue, or `""` to clear                                                                    |
| `POST /api/issues/{key}/fix-summary`                       | `{summary, findings: [{round, finding}]}`; marks at least one finding fixed and comments, all at once                                         |

Every finding carries `issue_key` and `comment_count`, and every issue carries `unresolved_findings`, which counts its findings that are `open`, `fix`, or `fixed`, duplicates left out, and `comment_count`, which counts the comments on the issue itself.

Reviews, findings, and fix summaries have no commit fields. An empty object is enough to start a review round. Retired commit fields are rejected as unknown fields; agents do not need to create a Git commit to report findings or fixes. The CLI uses `review start KEY [--coverage TEXT]` and `fix-summary KEY --summary TEXT --findings 1/R1`.

A finding moves `open` → `fix`, `wontfix` (needs a `reason`), or `later`, and only a person makes those decisions or withdraws one back to `open`. Then `fix` → `fixed` → `verified`, and `fixed` → `fix` when a fix did not hold; agents can make these moves. Deciding `later` creates a follow-up issue in the backlog and returns it as `follow_up_issue`.

## Comments and history

| Method and path                             | What it does                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `POST /api/issues/{key}/comments`    | `{comments}` oldest first; post `{body, parent_comment_id?}` to add one                                                                |
| `GET`, `POST …/findings/{finding}/comments` | The same for a finding                                                                                                                 |
| `PATCH /api/comments/{id}`                  | `{body}`; only by its author                                                                                                           |
| `GET /api/issues/{key}/events`              | `{events, next_after}`: the issue's history, including its rounds, findings, and comments. Pages with `?after` and `?limit`            |
| `GET /api/events`                           | Every event, oldest first. Filters: `?project=WP`, `?target_type=` with `?target_id=`, `?actor=<id>`. Pages with `?after` and `?limit` |
| `GET /api/events/stream`                    | Server-Sent Events of new events (see below)                                                                                           |

An event has `sequence`, `kind` (such as `finding.status_changed`), `target_type`, `target_id`, `project_id`, `actor_id`, `reported_model`, `payload`, and `created_at`. Agents see only project events, never those about people, sessions, or tokens.

### Live updates

`GET /api/events/stream?project=WP` sends each new event as:

```
id: 1234
event: change
data: {"sequence":1234,"kind":"comment.added",…}
```

The browser's `EventSource` reconnects by itself and sends `Last-Event-ID`, and the stream then sends everything it missed. A new connection without `Last-Event-ID` or `?after` receives only events made after it connected. A comment line every 25 seconds keeps proxies from closing the connection.

## Agents

`POST /mcp` is the MCP endpoint for agent tokens. See [DEPLOYMENT.md](DEPLOYMENT.md#connecting-agents). `POST /api/webhooks/github` receives GitHub webhooks when the webhook is set up. It answers deliveries without a well-formed signature or an `X-GitHub-Delivery` ID, and events other than `ping`, `installation`, `installation_repositories`, `pull_request`, `pull_request_review`, `pull_request_review_comment`, `pull_request_review_thread`, `issue_comment`, `check_suite`, `check_run`, and `status`, before reading their body, and takes bodies up to 1 MiB. Each delivery ID is applied once.

## GitHub

| Endpoint                                                  | Who                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects/{key}/pull-requests`                   | signed in                | `?state=open`, `merged`, `closed`, or `all` (required). Returns `{pull_requests}`, most recently updated first; each has `{id, repository, number, title, url, state, draft, author_login, author_person_id, head_ref, base_ref, additions, deletions, changed_files, requested_reviewers, review_state, checks_state, merged_by_login, issue_key, opened_at, updated_at, merged_at, closed_at, reviews}` |
| `GET /api/projects/{key}/pull-requests/{id}`              | signed in                | `{id}` is the stored pull request's `id`. Returns `{pull_request, detail, viewed_files}`; see [Pull request review](#pull-request-review). Needs the GitHub App                                                                                                                                                                                                                                           |
| `GET /api/projects/{key}/pull-requests/{id}/files`        | signed in                | Returns `{head_sha, merge_base_sha, truncated, files}`. Needs the GitHub App                                                                                                                                                                                                                                                                                                                              |
| `GET /api/projects/{key}/pull-requests/{id}/file-content` | signed in                | `?ref=` and `?path=` (both required). Returns `{path, ref, content, binary, too_large}`. Needs the GitHub App                                                                                                                                                                                                                                                                                             |
| `PUT /api/projects/{key}/pull-requests/{id}/viewed-files` | person                   | `{files: [{path, file_sha}], viewed}` marks files viewed or, with `viewed: false`, unviewed, for you only. Returns `{viewed_files}`, all your viewed files of the pull request. Agents get 403                                                                                                                                                                                                            |
| `POST /api/projects/{key}/pull-requests/{id}/refresh`     | signed in                | Reads the pull request from GitHub again, past the cache, and saves what changed. Returns the same body as the `GET`. Needs the GitHub App                                                                                                                                                                                                                                                                |
| `GET /api/github`                                         | owner                    | Returns `{app: {configured, install_url}, repositories, accounts, channels}`. A repository has `{id, full_name, url, private, installed, project_key}`, listed with the most recently pushed first; a channel has `{project_key, guild_id, guild_name, channel_id}`                                                                                                                                       |
| `POST /api/github/refresh`                                | owner                    | Reads the App's installations and repositories from GitHub, then returns the same body as `GET /api/github`                                                                                                                                                                                                                                                                                               |
| `PUT /api/github/repositories/{id}/project`               | owner in the desktop app | `{project_key}` links the repository to a project, or `null` unlinks it. Linking loads recent pull requests. Returns `{repository}`                                                                                                                                                                                                                                                                       |
| `POST /api/github/repositories/{id}/sync`                 | owner                    | Loads the 50 most recently updated pull requests with reviews and checks. Returns `{repository, synced}`                                                                                                                                                                                                                                                                                                  |
| `DELETE /api/github/channels/{key}`                       | owner in the desktop app | Stops posting the project's pull request news to Discord                                                                                                                                                                                                                                                                                                                                                  |
| `GET /api/github/accounts`                                | signed in                | Returns `{accounts}`; each has `{person_id, login}`                                                                                                                                                                                                                                                                                                                                                       |
| `PUT /api/people/{id}/github`                             | yourself, or an owner    | `{login}` sets a GitHub username, `null` clears it. Returns `{account}`                                                                                                                                                                                                                                                                                                                                   |

### Pull request review

These endpoints serve the built-in pull request reviewer. A pull request that is not linked to the project in the path answers 404, a malformed `{id}` answers 400 with `field` `id`, and every endpoint except `viewed-files` answers 404 while the GitHub App is not configured. Descriptions, comments, file names, and diffs come from GitHub and are untrusted text.

`GET .../pull-requests/{id}` returns `pull_request`, in the shape of the list above, `detail`, and your `viewed_files`:

- `detail` is `{body, base_sha, head_sha, merge_base_sha, mergeable, merge_state, merge_methods, threads, comments, reviews, checks}`. A check is `{name, status, conclusion, html_url, source, suite_id, workflow, run_url, started_at, completed_at, title, summary}`: `source` is the app that reported it, `suite_id` groups the checks of one workflow run, `workflow` and `run_url` name that run when the App may read Actions, and `title` and `summary` are the check's Markdown output, cut at 4,000 characters. `mergeable` is `mergeable`, `conflicting`, or `unknown`. `merge_state` is GitHub's merge state in lowercase: `clean`, `blocked`, `behind`, `dirty`, `draft`, `has_hooks`, `unstable`, or `unknown`. `merge_methods` lists the allowed ones of `merge`, `squash`, and `rebase`.
- A thread is `{id, path, line, start_line, side, start_side, original_line, subject_type, is_resolved, is_outdated, comments}`. `id` is GitHub's node ID, `line`, `start_line`, `start_side`, and `original_line` can be `null`, `side` is `LEFT` or `RIGHT`, and `subject_type` is `line` or `file`. All pages of threads and comments are read.
- A comment, in a thread or in `comments`, is `{id, node_id, author_login, author_name, author_avatar_url, body, created_at, updated_at, html_url}`. A review is `{id, author_login, author_name, author_avatar_url, state, body, submitted_at, html_url}` with a lowercase state. Each thread has `diff_hunk`, the last four diff lines above where it was started. `detail.author` is `{login, name, avatar_url}`; a name is `""` when the account has none. A check is `{name, status, conclusion, html_url}`; `conclusion` is `""` until it finishes.
- A viewed file is `{path, file_sha, head_sha, viewed_at}`. `head_sha` is the pull request head when you marked the file viewed.
- The detail is cached for 60 seconds and dropped when a webhook about the pull request arrives.

`GET .../files` lists up to 3,000 changed files against the merge base, each `{path, previous_path, status, sha, additions, deletions, patch, patch_missing, binary}`. `previous_path` is `null` unless the file was renamed, and `status` is GitHub's (`added`, `modified`, `removed`, `renamed`, and so on). When GitHub sends no `patch`, the file is `binary` if it has no added or removed lines, and otherwise has `patch_missing: true`. `truncated` is true when the pull request changes more files than were returned.

`GET .../file-content` reads a file at `ref`, which must be a full commit SHA that is the pull request's head, its merge base, or a head at which you marked files viewed. Any other `ref`, or a `path` that is empty, absolute, or has `.`, `..`, or empty segments, answers 400. A file that does not exist at that commit answers 404. A file over 2 MiB has `too_large: true`, and one that is not UTF-8 text has `binary: true`; both have empty `content`.

`PUT .../viewed-files` takes up to 3,000 files at once, such as a whole folder; `file_sha` is required unless `viewed` is false. It records the files with the pull request's current head and one `github.pull_request.files_viewed` or `github.pull_request.files_unviewed` event in the same transaction.

GitHub changes are recorded by the system actor. Their events target `repository` or `pull_request`, carry the project of the linked repository, and have kinds such as `github.pull_request.opened`, `github.pull_request.merged`, `github.review.submitted`, `github.comment.created`, `github.checks.changed`, and `github.repository.linked`. The payload names the `repository`, `number`, `title`, `url`, the `github_login` that acted, and the `head_sha` when it is known. Edited and deleted comments and resolved and reopened threads are recorded as `github.comment.updated`, `github.comment.deleted`, `github.thread.resolved`, and `github.thread.unresolved`, with the `comment_id`, `comment_url`, `path`, or `thread_id` they concern but never the comment text. Marking files viewed is personal: its events, actor the person, are kept out of every event list, stream, and issue history, and out of Discord.

## Discord

| Method and path                            | Access                   | What it does                                                                                           |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------ |
| `GET /api/discord/guilds`                  | owner                    | Returns `{enabled, guilds}`; each guild has `{id, name, status}` (`pending`, `approved`, or `revoked`) |
| `POST /api/discord/guilds/{id}/approve`    | owner                    | Approves a known Discord server and returns `{guild}`                                                  |
| `POST /api/discord/guilds/{id}/revoke`     | owner                    | Revokes a Discord server's access and returns `{guild}`                                                |
| `GET /api/discord/links`                   | owner                    | Returns `{links}`; each has `{guild_id, guild_name, user_id, user_name, person_id, person_name}`       |
| `DELETE /api/discord/links/{guild}/{user}` | owner                    | Removes a Discord member's link to a teammate                                                          |
| `POST /api/discord/interactions`           | signed (Discord Ed25519) | Handles Discord PING and issue confirmation button clicks when the Discord integration is enabled      |

## Personal keyboard shortcuts

`GET /api/me/shortcuts` returns the signed-in person’s `{ revision, overrides }`. An account with no edits returns revision `0` and an empty overrides object. Agents cannot read or edit personal shortcuts.

`PATCH /api/me/shortcuts` accepts `revision`, `action`, and `binding`. It changes only the authenticated session owner. `binding` is a canonical chord, such as `Meta+Shift+Q`; navigation actions also accept two chords separated by a space, such as `G I`. An empty string disables an action, and `null` restores its built-in binding. The response has the same shape as GET.

Actions and built-in bindings are defined in `server/internal/keyboard/definitions.json`, shared by the server and frontend. `Mod` accepts Ctrl or Meta for in-app accelerators; a global binding requires explicit Ctrl, Alt, or Meta. Modifiers are ordered Ctrl, Alt, Meta (or Mod), Shift. Escape and Tab are reserved. Invalid actions, chords, conflicts, and ambiguous prefixes return 400. Stale revisions return 409. Each successful edit records `actor.shortcuts_updated` in the same transaction.
