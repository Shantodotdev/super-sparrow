# Super Sparrow code review, 26 December 2026

Reviewed `main` at `12a223b` after a fast-forward pull from `origin`. The review identified **17 implementation findings** and one discrepancy in the requirements. Each entry below names the commit that addresses it.

The highest priorities were protecting CLI approval codes, enforcing the desktop owner boundary, separating data between accounts, and preventing a restore from replacing a live database. These are code findings. The review found no evidence about whether anyone encountered them in production.

## Access and privacy

### High · CLI sign-in codes in logs · `1cf8feb`

The CLI approval routes put the short-lived code in the path. Request logging, panic handling, internal errors and unmatched route responses used that path verbatim. This exposed a sign-in identifier beyond its intended lifetime and audience. Approval still required a signed-in person.

[HTTP middleware](../server/internal/httpserver/middleware.go) now substitutes a route placeholder for the sensitive path. The error writers share the same function. The regression test checks the response and captured logs for handler errors, panics, wrong methods and unknown paths. Existing log archives and reverse proxy configuration were outside this change. Operators should check their retention and URL redaction settings separately.

### High · Cross-account operations available from owner CLI sessions · `3d7dc40`

The token listing endpoint and two store writes checked owner status without checking the client. An owner signed in through the CLI could list team token metadata, revoke another person's token or modify another person's GitHub mapping. The list does not return token secrets.

[Token listing](../server/internal/httpserver/auth_handlers.go), [revocation](../server/internal/store/tokens.go) and [GitHub mapping](../server/internal/store/github.go) now require a desktop owner session for cross-account actions. Tests cover CLI restrictions and existing self-service behavior. The existing Discord mapping exception remains scoped to its own person.

### High · Cached data survived a change of account · `c4b1a18`

When access to session storage threw an exception, [query persistence](../web/src/queries/persistence.ts) skipped recording the active actor. A later account change in the same client could leave the previous person's queries available. The in-memory actor record now survives storage failure. A Bun test simulates blocked storage and verifies that reauthentication as the same person keeps the cache and switching people clears it.

## Data integrity and input handling

### High · Restore could overwrite a competing database · `521c73d`

[Restore](../server/internal/backup/backup.go) checked its destination before downloading, then renamed the verified file into place. On systems where rename replaces an existing file, a database created during that interval could be lost. Restore now checks the database, WAL, shared memory and rollback journal again after verification. It publishes with a same-filesystem hard link that fails if the destination already exists.

The fake object store creates each competing file during the download. Tests check that restore refuses and the file contents survive. The target filesystem must support hard links. Keep the server stopped during restoration because a single filesystem operation cannot lock all SQLite sidecar names together.

### Medium · Incomplete validation of JSON request bodies · `0f90d56`

[decodeJSON](../server/internal/httpserver/respond.go) used a decoder method intended for elements inside arrays or objects to decide whether the whole body had ended. It could accept a stray closing delimiter, excess trailing whitespace beyond the byte limit or a top-level null. It now checks for a non-null destination and requires EOF after the first value. Tests cover those cases, a second object and valid trailing whitespace.

### Medium · Attachment save errors and overlapping edits · `04e2ea8`

The [attachment viewer](../web/src/components/file-viewer/attachment-viewer.tsx) serialized a draft before starting the save mutation. Serialization failures bypassed the error display, and users could change or cancel a draft while saving. Serialization now runs inside the mutation. Editing and cancellation pause while it is pending. Successful saves release the mutation result. The mutation test exercises export failure. Interactive editor behavior still needs a UI run.

### Medium · Lost final row in delimited files · `08b307b`

A final empty single-field record without a trailing newline could serialize as the previous row's line ending. [The serializer](../web/src/lib/file-formats.ts) now quotes that empty record explicitly. Round-trip tests cover CSV and TSV.

### Medium · Desktop restart after reopening a window · `c6831f7`

[The updater](../desktop/src-tauri/src/updater.rs) checked visibility before downloading an update. Someone returning during the download could lose work when installation restarted the app. It rechecks both windows immediately before installation and defers on a visibility error. A window can still change state after the final check. No signed update was installed during verification.

### Medium · Partial CLI responses treated as complete · `bb51da1`

[The CLI HTTP client](../server/internal/cli/client.go) returned the first 16 MiB of an oversized body without reporting truncation. It now reads one extra byte to detect overflow and returns an error without partial content. A local HTTP test exercises the limit plus one byte.

### Low · Inconsistent MCP framing limits · `3729df6`

[The CLI bridge](../server/internal/cli/mcp_proxy.go) counted a newline toward the 1 MiB message limit and silently dropped an oversized final line without a newline. The reader now excludes the delimiter and reports oversize at EOF. The test exercises both boundaries and the subsequent EOF. No MCP tool definition changed.

## Resource use

### Medium · Unbounded concurrent MCP forwards · `0528bcc`

[The bridge](../server/internal/cli/mcp_proxy.go) started a goroutine for every input line. A slow server could leave many simultaneous requests, messages and response buffers in memory. The bridge now admits up to eight concurrent requests per process and waits before spawning more. A deterministic blocked transport test holds the first eight, then verifies that all 24 requests finish once released. Eight is an implementation limit chosen to preserve concurrency while bounding outstanding work.

### Medium · Inactive attachment revisions retained for an hour · `f689e50`

The general query retention setting applied to every revision of each viewed file, up to 25 MB per revision. [The router](../web/src/router.tsx) now gives attachment byte queries zero inactive retention. A QueryObserver simulation verified active data stayed available, inactive bytes were evicted and unrelated issue queries remained cached. This measures query lifetime. Actual heap reclamation depends on garbage collection.

### Medium · Rate limiter retained empty keys and misreported retries · `1b11b5b`

[Check](../server/internal/ratelimit/ratelimit.go) inserted empty entries even when no failure was recorded. With few recorded failures, periodic cleanup could be delayed indefinitely. Concurrent failures could also push the history above the threshold and give an early retry time. Empty entries are removed and only the newest hits needed for the window are retained. Tests check unused and expired keys and retry timing for both Check and Allow.

### Medium · Large sign-in inputs retained as map keys · `1d6e06e`

[RequestCode](../server/internal/auth/auth.go) retained normalized input in the per-email limiter before store validation. A large value could remain for the rate-limit window. Each key is now a fixed-size digest of the normalized address. The test checks that casing and surrounding whitespace still share one quota. Distinct addresses still occupy separate entries.

### Medium · Unbounded reads of dropped desktop files · `ed4ca16`

[The file reader](../desktop/src-tauri/src/dropped_files.rs) checked the initial path size and then read to EOF. A growing file could exceed the 100 MB allowance, and special files could block or stream indefinitely. It now checks regular-file status before and after opening and limits reads to the allowance plus one detection byte. Isolated Rust tests cover a regular file, a directory and a zero-length device. A live growing-file drag was not simulated.

## Navigation

### Medium · Configurable Activity shortcut had no destination · `4c59e7a`

The shared keyboard catalog still offered Activity and FR-19 called for the feed. Navigation changes in `e75ba80` had removed both routes and the keyboard handler. The browser test exposed the mismatch. The team feed is available at `/activity` or with the configured shortcut (G then A by default). Project links at `/{projectSlug}/activity` filter to that project. Both routes use [one feed](../web/src/components/activity-feed.tsx) with an actor filter and render the most recent 100 matching records first. The existing activity query still retrieves the full paginated history, so large histories can increase load time and memory use. The newer sidebar layout is unchanged.

### Medium · Editor styles blocked by the page policy · `e14d9e6`

Chrome reported blocked inline styles when TipTap mounted. That left browser defaults in charge of parts of the editor layout, selection and cursor presentation. All five editor entry points now disable automatic CSS injection. [The app stylesheet](../web/src/styles.css) provides those rules through the existing same-origin policy. The server policy did not change. A subsequent Chrome run reached markdown editing and review workflows without the TipTap policy warning.

## Documentation

[FR-31](SRS.md) required a native merge prompt even though the [reviewer plan](PR_REVIEWER_PLAN.md) and desktop implementation use an in-page merge prompt and a native close prompt. Commit `6860151` aligns the wording. The head commit guard and confirmation behavior are unchanged.

## Verification and limits

The initial Chrome run stopped after sign-in because the test expected a direct redirect to the issues page. [The smoke test](../web/e2e/smoke.ts) now checks Home before following the project link. Commit `ee1f484` also updates stale label colors, the grouped subissue tab, shortcut handling, token guidance and sidebar assertions. A repeat run exposed an intermittent status menu positioning assertion. Commit `b8636e4` waits for the original visibility, position and clickability conditions before taking the screenshot. The final run passed. The project activity test now requires a matching project event before checking that another project's issue is absent.

| Command or check                                                  | Result                                                                                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `git pull --ff-only origin main`                                  | Already current at `12a223b`                                                                                                          |
| `make check-go`                                                   | Formatting, vet and staticcheck passed                                                                                                |
| `GOFLAGS=-v GOMAXPROCS=4 make test-go`                            | 491 top-level tests passed under the race detector, with 152 additional subtest passes. Browser smoke skipped here and run separately |
| `make check-web`                                                  | Type checking and Prettier passed after formatting the smoke test                                                                     |
| `make test-web`                                                   | 212 passed across 37 files                                                                                                            |
| `SPARROW_E2E_CHROME=/usr/bin/google-chrome make test-e2e`         | Production build and one Chrome test passed with 169 assertions                                                                       |
| `CARGO_PROFILE_DEV_DEBUG=0 CARGO_BUILD_JOBS=3 make check-desktop` | Compiled successfully on Linux. This command runs zero tests                                                                          |
| Isolated Rust test harness for the dropped-file helper            | Two tests passed                                                                                                                      |
| `git diff --check origin/main`                                    | No whitespace errors                                                                                                                  |

The checks used temporary databases, local HTTP servers and a simulated object store. They did not exercise production, download real backups, validate external service credentials, test native desktop interaction or install a signed release. No production logs were accessed or changed. The review examined source and tested specific lifetimes and concurrency limits. It did not include heap profiling, a sustained load test, a penetration test or a review of every dependency. Passing tests cannot rule out additional defects.
