# Deployment

Super Sparrow runs as one service behind the existing reverse proxy, which terminates HTTPS. The server serves the API, the MCP endpoint, the event stream, and the built frontend on one address.

## Settings

Set `APP_ENV=production` on a server. Production requires every setting in `.env.example`, and the server refuses to start and names each one that is missing or malformed. Start from `.env.example`. On a server:

- `PUBLIC_URL` is the HTTPS address people open, such as `https://sparrow.example.com`. Over HTTPS the session cookie is `Secure` and `__Host-` prefixed.
- `SIGN_IN_CODE_KEY` is a random secret of at least 32 characters, such as the output of `openssl rand -hex 32`. Sign-in codes are hashed with it, so keep it out of the database's backups.
- `TRUSTED_PROXIES` lists the reverse proxy's address, so per-IP rate limits see the client's address from `X-Forwarded-For`.
- `ATTACHMENTS_R2_ACCOUNT_ID`, `ATTACHMENTS_R2_ACCESS_KEY_ID`, `ATTACHMENTS_R2_SECRET_ACCESS_KEY`, and `ATTACHMENTS_R2_BUCKET` name the private R2 bucket that holds attached files, and the token that reaches it. They are required in development too. See Attachments below.
- `WEB_DIR` is the built frontend's folder: `web/dist/client` after `make build-web`, or `/srv/web` in the Docker image.
- The backup settings below.
- `GITHUB_WEBHOOK_SECRET` is the webhook's secret. `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, and `GITHUB_APP_PRIVATE_KEY` are optional and go together; they turn on the GitHub App (see GitHub below).

## Run it with Docker Compose

1. Copy `.env.example` to `deploy/sparrow.env` and fill it in. Compose sets `APP_ENV=production`, the listen address, the database path, and the frontend folder, which belong to the image, so leave those four out.
2. `cd deploy && VERSION=v0.2.0 docker compose up -d --build`
3. `docker compose exec sparrow sparrow create-owner --name "Your Name" --email you@example.com` adds the first owner.

The database lives in the `sparrow-data` volume. The container listens on `127.0.0.1:8090` only, for the reverse proxy.

## Production on wpstaging

Super Sparrow runs at `https://sparrow.premiumcommerce.site` on WP Agent's staging VPS.
This is Super Sparrow production, with `APP_ENV=production`, its own SQLite volume, and encrypted
R2 backups. WP Agent's Caddy provides HTTPS; Super Sparrow deployments do not restart it.

### Doppler and GitHub settings

Doppler is the source of truth for production secrets and deployment settings:

- **`super-sparrow` / `prd`** holds the application settings from `.env.example` and
  `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_DIR`, `DEPLOY_SSH_KEY`, and `DEPLOY_KNOWN_HOSTS`.
  The image's environment, listen address, and paths stay in `deploy/compose.production.yaml`.
- **`super-sparrow-recovery` / `prd`** holds `BACKUP_AGE_IDENTITY`, the backup private key, and
  references to the production R2 settings. No CI service token is created for this project.
- `RESEND_API_KEY` is the sending-only key imported from Super Sparrow's local `.env`.
  Manage and rotate it in this project's production config.
- GitHub's **`production`** environment holds only `DOPPLER_TOKEN`, a read-only service token
  scoped to `super-sparrow/prd`. Only the `main` branch may use this environment. GHCR uses
  GitHub's short-lived job token rather than a stored registry password.

The deployment client sends only the named application settings to the VPS, not the SSH key,
Doppler token, or backup private key. SSH uses the previously verified host key and a dedicated
key pair. Its temporary local key file and the host's temporary registry login are deleted
when those operations end.

### Deployments and settings changes

`.github/workflows/ci.yml` checks Go, the frontend, formatting, the desktop app, and deployment
logic. A successful push to `main` then builds a Linux amd64 image with `deploy/Dockerfile`,
publishes it to GHCR with a commit tag, and deploys its immutable digest over SSH. Pull requests
run checks without accessing production secrets. The Docker build verifies that the SPA shell's
assets exist, and excludes secret files and generated local build output.

Production runs are serialized and are not canceled by a newer push. The host also holds a
deployment lock. Before changing files, it validates the proposed Compose configuration and
pulls the image. It saves a consistent SQLite snapshot, then replaces only the Super Sparrow
container. HTTPS health and frontend asset checks must succeed before the release is recorded.
The host keeps the three most recent pre-deployment snapshots with owner-only access.

To change settings, edit `super-sparrow/prd` in Doppler and run **Apply production settings** in
GitHub Actions on `main`. This updates settings without building or changing the running image.
The same validation and smoke checks apply. A failed deployment restores the previous settings
and image only when no migrations were applied; it preserves the current database, including
accepted writes. If the schema changed, it stops the failed release and reports the snapshot
path for manual recovery. It never automatically overwrites the live database.

### Existing host and recovery

The production deployment directory is `/opt/super-sparrow`, using `compose.production.yaml`.
The Compose project is `super-sparrow`, the external data volume is `sparrow-data`, and the
external network is `sparrow-proxy` (`172.30.90.0/29`). Caddy uses `172.30.90.2`; Sparrow uses
`172.30.90.3`. Provision the network and volume before deploying. The rollout rejects changes
to the running project's name, data volume, or proxy network; migrate them explicitly first.

The existing host was migrated on 2026-11-02. Its image and application settings were retained,
the copied database passed file and SQLite integrity checks, and encrypted R2 sync resumed.
The former data volume remains an offline recovery copy. Private migration records and original
configuration are in `/var/backups/super-sparrow/rename-20261102T151646Z` on the host; the database
in `sparrow-data` is now the source of truth. Do not start the old volume after the new instance
has accepted writes. The repository changes must be committed and merged before the next WP
Agent deployment, which would otherwise overwrite the shared proxy configuration again.

#### One-time migration of the existing resource names

This migration briefly interrupts both applications' HTTPS service. Run it as root on the host,
with both deployment pipelines paused. Keep the old volume and deployment files until the new
service, sign-in, event stream, and encrypted backups have been verified. Never run two Sparrow
containers against the database, and never copy a SQLite database while Sparrow is running.

1. Acquire both deployment locks for the entire maintenance session: open descriptor 8 on
   `/opt/wp-agent/staging/.deploy.lock` and descriptor 9 on
   `/opt/super-sparrow/staging/.deploy.lock`, then acquire `flock -n 8` and `flock -n 9`.
   Stop if either lock is held. Record the running Sparrow image digest and the Caddy container
   ID, and save both applications' current Compose files, Caddy files, and Caddy checksum.
2. Confirm that the existing Sparrow container mounts
   `super-sparrow-staging_sparrow-data` at `/data` and is the only writer. Confirm the only
   endpoints on `sparrow-staging-proxy` are Sparrow and WP Agent's Caddy. Stop if other services
   use that network. Verify a recent encrypted backup is available before continuing.
3. Stop Sparrow using its existing Compose file in `/opt/super-sparrow/staging`, without removing
   volumes. Inspect the old volume's `Mountpoint` with `docker volume inspect`, then create
   `sparrow-data` with `docker volume create sparrow-data`. Require the destination volume to
   be empty, and copy the stopped volume's complete contents with `cp -a`, using Docker's
   inspected mountpoints rather than assuming `/var/lib/docker`. Preserve numeric ownership
   and modes. Check the copied `sparrow.db` using SQLite `PRAGMA integrity_check` and compare
   all copied files against the stopped source before starting any new container.
4. Remove the stopped Sparrow container, leaving its volume intact. Stop and remove only
   Caddy from WP Agent's stack. Remove `sparrow-staging-proxy` after confirming it has no
   endpoints, then run `docker network create --subnet 172.30.90.0/29 sparrow-proxy`.
   Docker cannot rename a network or create an overlapping subnet while the old network exists.
5. Copy the private deployment settings, release state, and backups from
   `/opt/super-sparrow/staging` into `/opt/super-sparrow`, preserving permissions. Remove the
   copied `compose.staging.yaml` compatibility symlink if present; install the new
   `deploy/compose.production.yaml` there. Keep the recorded `SPARROW_IMAGE` unchanged for this
   migration. Install WP Agent PR #96's updated Compose, Caddy, and deployment scripts on the
   host, including the `sparrow-proxy` network attachment.
6. Start Sparrow from `/opt/super-sparrow` with
   `docker compose -f compose.production.yaml up -d --no-deps --pull never sparrow`.
   Recreate Caddy using WP Agent's usual base and staging Compose files and its existing `.env`.
   Validate the active Caddy configuration and verify `/api/health`, sign-in, frontend assets,
   the event stream, and all WP Agent HTTPS routes. Record the new Caddy configuration as
   last-good using WP Agent's `record` deployment command only after those checks succeed.
7. Set `DEPLOY_DIR=/opt/super-sparrow` in Doppler's `super-sparrow/prd` config. Move the local
   recovery key from `~/.local/state/super-sparrow/staging/backup-identity.txt` to
   `~/.local/state/super-sparrow/backup-identity.txt`, preserving `0700` directory and `0600`
   file permissions. Archive the old deployment directory securely outside the active path.
   Release the locks, resume both pipelines, and run the production deployment check.

If the migration fails before the new Sparrow starts, restore the saved Compose files, recreate
its former proxy network after removing the new network's endpoints, and start the old project
against the untouched old volume. Once the new Sparrow has accepted writes, its new volume is
the source of truth: never restart the stale old volume. Stop the new service before copying
its complete data back for any manual reversal, verify the copied database, and reconnect the
old proxy before restarting. Keep both pipelines paused until recovery is verified.

`sparrow.env` on the host is generated from Doppler and readable only by root (`0600`).
Previous settings are retained with the same permissions for rollback. These are plaintext
runtime files, and Docker administrators can inspect the container environment. Do not edit
these files manually or commit secrets. The backup private key stays off the VPS.

Local recovery copies remain at `~/.local/state/super-sparrow/backup-identity.txt` and
`~/Documents/Super Sparrow Recovery/backup-private-key.txt`, with `0600` file permissions and
`0700` directories. The separate Doppler recovery project provides an off-device copy.
[Restoring](#restoring) documents recovery from encrypted R2 copies. The pre-deployment SQLite
snapshots are local recovery aids; they are not the encrypted off-site backups.

WP Agent records the shared proxy sites with its Caddy rollback snapshot. Automatic rollback
retains the Sparrow import even when the previous snapshot predates that import. Deliberately
redeploying WP Agent commits older than this protection requires preserving the production route
and network attachment manually.

## Run it with systemd

1. Download `sparrow-<version>-linux-amd64` and `sparrow-<version>-web.tar.gz` from the GitHub Release, or build both with `make build`. Install the binary at `/usr/local/bin/sparrow`, and unpack the frontend into `/srv/sparrow/web` (from a build, copy `web/dist/client` there).
2. Put the settings in `/etc/sparrow/sparrow.env`, readable by root only, with `APP_ENV=production`, `DATABASE_PATH=/var/lib/sparrow/sparrow.db`, and `WEB_DIR=/srv/sparrow/web`.
3. Copy `deploy/sparrow.service` to `/etc/systemd/system/`, then run `systemctl enable --now sparrow`.
4. Run `create-owner` once with the same settings: `sudo systemd-run --pty -p DynamicUser=yes -p StateDirectory=sparrow -p EnvironmentFile=/etc/sparrow/sparrow.env /usr/local/bin/sparrow create-owner --name "Your Name" --email you@example.com`.

## Reverse proxy

Forward everything to the server, and turn off response buffering for `/api/events/stream`, which stays open. The server already sends `X-Accel-Buffering: no` for nginx. For Caddy:

```
sparrow.example.com {
	reverse_proxy 127.0.0.1:8090 {
		flush_interval -1
	}
}
```

## Attachments

Issue attachments are stored in their own Cloudflare R2 bucket, separate from the backup bucket. The bucket stays private: the web app uploads to it with short-lived signed URLs from the server, and reads go through a redirect to a signed URL. Attachments are not backed up. If an object is lost, its attachment row stays and the file is gone, so keep the bucket's own protection (such as object versioning or lifecycle rules) in mind if that matters.

1. Create an R2 bucket for attachments, such as `sparrow-attachments`, and leave public access off.
2. Create an R2 API token with Object Read & Write on that bucket only, not the backup bucket. Set `ATTACHMENTS_R2_ACCOUNT_ID`, `ATTACHMENTS_R2_ACCESS_KEY_ID`, `ATTACHMENTS_R2_SECRET_ACCESS_KEY`, and `ATTACHMENTS_R2_BUCKET`. They are required in development as well, with a separate development bucket.
3. Add a CORS rule to the bucket, because the browser PUTs the file straight to it. Allow the `PUT` method from the `PUBLIC_URL` origin, plus the development origin, such as `http://localhost:3000`, with the allowed header `Content-Type`:

```json
[
  {
    "AllowedOrigins": ["https://sparrow.example.com", "http://localhost:3000"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

The server's Content-Security-Policy allows images, media, and connections to `https://<account>.r2.cloudflarestorage.com`, where `<account>` is `ATTACHMENTS_R2_ACCOUNT_ID`, so previews and uploads work without further proxy changes.

An upload is completed by a second request, and the server then reads the object's first bytes to recognize its type. An object that breaks the size or type rules is deleted.

## Backups

Two jobs run inside the server, always in production and in development when the backup settings are set. Each takes a consistent copy with `VACUUM INTO`, compresses it, encrypts it with [age](https://age-encryption.org) to the public key in `BACKUP_AGE_RECIPIENT`, and uploads it to R2. The server holds only the public key, so someone who takes the server or its settings still cannot read a backup.

- The **sync** runs when the server starts and then every hour, replacing `sync/sparrow.db.gz.age`. R2 replaces the old copy only once the new upload has finished.
- The **daily backup** runs at `BACKUP_DAILY_TIME` in `BACKUP_TIME_ZONE` (03:00 in `Asia/Dhaka` in production) as `daily/sparrow-YYYY-MM-DD.db.gz.age`, dated in that time zone, then deletes dated copies older than `BACKUP_KEEP_DAYS`. A daily backup that fails, or that was missed while the server was down, runs again after each hourly sync until one succeeds that day.

Each run is recorded in the database, and failures are logged.

Attached files are not part of these backups; see Attachments below.

To set them up:

1. Run `sparrow backup-keygen`. It prints a key pair: save the three lines it prints in the team's password manager, because a backup cannot be restored without the private key. Never put them on the server.
2. Create an R2 bucket, and an R2 API token with Object Read & Write on that bucket only.
3. Set `BACKUP_AGE_RECIPIENT` to the public key, starting with `age1`, that `backup-keygen` printed, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `BACKUP_DAILY_TIME` and `BACKUP_TIME_ZONE` (`03:00` and `Asia/Dhaka`), and `BACKUP_KEEP_DAYS` (`30` in production).

## Restoring

`sparrow restore` needs only the four `R2_` settings and the private key, so it runs on a fresh machine before the server is set up there.

1. Export the four R2 settings in the shell, and copy the private key from the password manager.
2. `sparrow restore --list` shows the copies.
3. `sparrow restore --copy sync --identity - --database /var/lib/sparrow/sparrow.db` restores the hourly copy, reading the private key from standard input, so paste it and press Ctrl-D. `--identity` also takes a file, such as one saved by `backup-keygen`; delete that file afterwards. Use `--copy daily/2026-03-01` for a dated copy. The command decrypts the copy, runs `PRAGMA integrity_check`, and only then writes the database file. It refuses to overwrite an existing database, so move a damaged one aside first. The copies are standard age files, so `age -d -i key.txt copy.db.gz.age | gunzip > sparrow.db` also works.

4. Start the server. It applies any newer migrations at startup.

A sync loses at most the last hour of changes. Restore a daily copy to undo a mistake that the sync has already copied, such as a bad delete.

## GitHub

GitHub sends Sparrow pull requests, reviews, comments, and check results through a GitHub App. With only `GITHUB_WEBHOOK_SECRET` set, a plain repository webhook still works: pull requests are stored from their deliveries and an issue is marked done when its pull request merges, but nothing is loaded from the API and checks are not tracked.

The webhook marks an issue done when its pull request merges. It finds the issue by the pull request's URL, or else by the branch name, as in `feat/wp-142-meta-comments`. Every change is recorded as the system actor.

### Create the GitHub App

1. Set `GITHUB_WEBHOOK_SECRET` to a random string of at least 20 characters, such as the output of `openssl rand -hex 32`.
2. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App** (an organization's settings for an organization's repositories). Set the webhook URL to `https://sparrow.example.com/api/webhooks/github` and the same secret.
3. Give it read-only repository permissions for **Pull requests**, **Checks**, **Commit statuses**, **Contents**, **Issues**, and **Metadata**, plus **Actions** (read-only), which is optional: it lets the Checks tab name each workflow and show each job's steps and logs, and without it those show a note and a link to GitHub, and subscribe to **Pull request**, **Pull request review**, **Pull request review comment**, **Pull request review thread**, **Issue comment**, **Check suite**, **Check run**, and **Status**. Installation events are sent to every App.
4. Generate a private key. Set `GITHUB_APP_ID` to the App ID, `GITHUB_APP_SLUG` to the name in the App's URL (`github.com/apps/<slug>`), and `GITHUB_APP_PRIVATE_KEY` to the key file's contents. Newlines may be written as `\n`, which Doppler and `.env` files need for a one-line value. The three settings go together.
5. Install the App on the repositories Sparrow should see. In **Settings → GitHub**, choose **Refresh from GitHub** if a repository is missing, then link each repository to a project. Linking loads its 50 most recently updated pull requests.

To move an App from a development tunnel to production, change its webhook URL in the App's settings; the ID, key, and secret stay the same.

### Reviewing pull requests

Pull requests open in the in-app reviewer, which reads through the App. To comment, resolve threads, or merge from the desktop app, install the [GitHub CLI](https://cli.github.com/), run `gh auth login` as the GitHub account set in your Super Sparrow profile, and keep `gh` on the `PATH` the desktop app starts with. The reviewer refuses to post when `gh` is signed in as a different account.

### Discord pull request news

Mention Sparrow in a Discord channel of an approved server with "post GitHub updates for WP here". Sparrow then posts there when a WP pull request is opened or marked ready for review, and when one merges. It mentions the people involved whose GitHub usernames are set in Sparrow and whose Discord accounts are linked in that server; a linked member can set their own by mentioning Sparrow with "my GitHub is octocat". Owners see and remove channels in **Settings → GitHub**.

## Discord

The optional Discord integration serves explicitly approved servers. Mappings and default
projects are specific to each Discord server, and all approved servers share one Sparrow workspace.
Newly installed servers—or servers where someone mentions Sparrow—appear as pending in
**Settings → Discord**, where a workspace owner approves or revokes access. Revoked servers are
ignored. You can also pre-approve server IDs in configuration with `DISCORD_GUILD_IDS` (or the
legacy single-server `DISCORD_GUILD_ID` setting).

Members of an approved server can mention Sparrow to link Discord accounts to Sparrow teammates by
name or choose a default project. Sparrow does not check that a member is the teammate they name,
so anyone in the server can claim a teammate who is not linked yet. Changing an existing teammate's
Discord mapping requires that member or a linked workspace owner. A linked member can ask about work
or draft an issue. Owners review and remove links in **Settings → Discord**. Replies are visible
to everyone who can read the channel, so approve only private servers with members you trust to
access the workspace.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an
   application. Copy its **Application ID** and **Public Key** from **General Information**.
   Enable **Guild Install** in **Installation** and add the app to each server with the `bot`
   scope. Give the bot **View Channel**, **Send Messages**, and **Read Message History** in the
   channels where it should reply. Sparrow receives mentions through the Discord Gateway with the
   standard Guilds and Guild Messages intents. If you plan to pre-approve servers via config, enable
   Developer Mode in Discord, right-click each server, and choose **Copy Server ID**.
2. Set `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `ANTHROPIC_API_KEY` (Sparrow uses
   `claude-haiku-5-5` and `Asia/Dhaka`), and `DISCORD_BOT_TOKEN` in your environment.
   `DISCORD_GUILD_IDS` is optional: set it to a comma-separated list of server IDs to pre-approve
   them from config (the legacy single-server `DISCORD_GUILD_ID` setting still works when
   `DISCORD_GUILD_IDS` is unset). Otherwise, newly installed servers appear as pending in
   **Settings → Discord** for an owner to approve.
3. Issue confirmation buttons use Discord's signed interactions endpoint at
   `/api/discord/interactions`. For a local or preconfigured tunnel, you can set
   `DISCORD_LISTEN_ADDR` to its loopback origin port (for example, if a tunnel for
   `sparrow.example.com` forwards to `http://localhost:8080`, set
   `DISCORD_LISTEN_ADDR=127.0.0.1:8080` and keep Sparrow's normal `LISTEN_ADDR` on port 8090).
   The reverse proxy or tunnel must allow Discord's POST requests without a login or challenge.
   Start or restart the server (`make dev-server` locally) after saving the settings.
4. In **General Information**, set **Interactions Endpoint URL** to
   `https://sparrow.example.com/api/discord/interactions` and save it. Discord verifies that
   Sparrow responds to the signed PING. To check routing first, send an unsigned POST with
   `curl -i -X POST https://sparrow.example.com/api/discord/interactions`. Sparrow should reply
   `401` with `invalid Discord signature`.
5. Unless you pre-approved the server with `DISCORD_GUILD_IDS`, open **Settings → Discord** as a
   workspace owner and approve the pending server (revoking it later causes Sparrow to ignore it).
   In a channel the bot can see, select the app’s mention and type a request, such as
   “@Sparrow link me to Shanto,” “@Sparrow set Checkout as the default,” or “@Sparrow what’s
   the status for today?” Use an exact Discord username, server nickname, or mention to
   distinguish teammates with similar names; changing an existing teammate's mapping requires that
   member or a linked workspace owner. To create an issue, ask Sparrow to draft it and confirm the
   preview. Only the requester can confirm their draft. Drafts expire after ten minutes or a server
   restart. Owners can remove a wrong link in **Settings → Discord**.

The provider receives the submitted prompt, the tool schemas, and compact project names and keys
when needed to resolve a project. Configure the provider's data use in line with Discord's
[Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service)
and [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy)
before connecting a team server.

## Importing from Linear

On the server, with the server's settings and a Linear personal API key in `LINEAR_API_KEY`:

`sparrow import-linear --project "Version 01"`

It imports the project, its milestones, its issues with their Linear numbers, labels, parents, and assignees matched by email, and every comment, with the original author and time written at its top. A comment in the review round format below also becomes a finished review round with its findings. The import is written as the system actor, and running it again imports only what is new. Pass `--team KEY` when the project belongs to several Linear teams. The command prints a warning for everything it skipped.

The review round format the importer reads is below. Labels can be bold or plain, findings can be headings or bold lines, and fields can come in any order. Review rounds do not require source-control metadata.

```md
## Review round 2

Plan coverage: Steps 1 to 3.

### R1 [Blocking] Text can arrive before its file

**Problem:** The worker sends whichever row it claims first.
**Fix:** Send both from one job.
**Evidence:** `apps/api/src/staff-reply.ts:189`
**Status:** fixed

### Summary

One blocking finding.
```

## Connecting agents

On a person's own computer, agents connect through the `sparrow` CLI, and nobody creates or pastes a token:

1. Download the CLI for your platform from `PUBLIC_URL/cli/` (for example `/cli/sparrow-linux-amd64`) and put it on `PATH` as `sparrow`. Release builds know their server; `sparrow update` installs later signed releases.
2. Run `sparrow setup`. It opens the desktop app on **Settings → Connect CLI** with a code; check that the code matches the terminal, then choose **Approve**. Without the app link (over SSH, for example) open that page yourself and type the code.
3. Setup registers `sparrow --agent claude-code mcp` with Claude Code (`claude mcp add --scope user super-sparrow`) and `sparrow --agent codex mcp` with Codex (`codex mcp add super-sparrow`), replacing an earlier `super-sparrow` entry, and checks that each answers as that person's agent. Restart agents that were already running.

The CLI keeps its session in the OS keychain, or an owner-only file where no keychain exists. The session lasts 30 days after its last use and appears with the person's other sessions in Settings, where it can be ended. `sparrow logout` ends it too. `sparrow login --email ADDRESS` signs in with an emailed code instead of the app.

Agents run as the person's own Claude Code or Codex actor. `sparrow mcp` forwards every MCP message to `/mcp` with the session and the agent's name; the agent never sees the session token. An agent may also send `Sparrow-Model: <model>` (`SPARROW_MODEL` for the CLI) to record the model on its changes. The server records the value as reported; it cannot verify it.

### Machines without a person

CI jobs and remote servers that no one signs in on use an agent token. Create one in Settings, one per agent and machine. It is shown once, expires after 90 days, and can be renewed or revoked there. Give the machine `SPARROW_URL` and `SPARROW_TOKEN`, from the machine's secret store, never from a repository or a chat. Agents must not create, renew, or revoke tokens themselves.

See [MCP.md](MCP.md) for the tool workflow, pagination, retry keys, structured errors, and connection verification. `sparrow tools` lists the tools and `sparrow help` lists every command.
