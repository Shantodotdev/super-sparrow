//! The write bridge to GitHub for the pull request reviewer. The desktop app runs the person's own
//! `gh` CLI, so writes go out under their GitHub account without Super Sparrow holding a token.
//! Every command validates its input, builds an argument list for `gh api`, and sends all
//! user-written text as JSON on stdin; no shell is ever involved. Merging and closing a pull
//! request first ask the person in a native dialog the page cannot click.

use std::io::{Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// How long a `gh` call may run before it is killed.
const GH_TIMEOUT: Duration = Duration::from_secs(60);
/// How often a running `gh` call is checked for completion.
const POLL_INTERVAL: Duration = Duration::from_millis(25);
/// The exit code `gh` uses when it is not signed in.
const GH_AUTH_EXIT_CODE: i32 = 4;
const MAX_REPO_LENGTH: usize = 200;
const MAX_BODY_CHARS: usize = 65_536;
const MAX_PATH_LENGTH: usize = 1024;
const MAX_ERROR_CHARS: usize = 300;
const COMMIT_HASH_LENGTH: usize = 40;
const MAX_THREAD_ID_LENGTH: usize = 128;

/// GraphQL mutation that resolves a review thread; the thread ID is a variable, never spliced in.
const RESOLVE_THREAD_QUERY: &str = "mutation($threadId: ID!) { resolveReviewThread(input: {threadId: $threadId}) { thread { id isResolved } } }";
/// GraphQL mutation that reopens a resolved review thread.
const UNRESOLVE_THREAD_QUERY: &str = "mutation($threadId: ID!) { unresolveReviewThread(input: {threadId: $threadId}) { thread { id isResolved } } }";

/// What the page learns about the local `gh` CLI.
#[derive(Serialize)]
pub struct GhStatus {
    available: bool,
    authenticated: bool,
    login: Option<String>,
    error: Option<String>,
}

/// A `gh` invocation: its arguments and the JSON it reads from stdin, if any.
#[derive(Debug, PartialEq)]
struct GhCall {
    args: Vec<String>,
    input: Option<String>,
}

/// Why a `gh` call failed, kept apart so the page can tell the person what to fix.
#[derive(Debug, PartialEq)]
enum GhError {
    NotInstalled,
    NotSignedIn,
    Failed(String),
}

impl GhError {
    fn message(&self) -> String {
        match self {
            GhError::NotInstalled => "gh is not installed".to_string(),
            GhError::NotSignedIn => "gh is not signed in (run `gh auth login`)".to_string(),
            GhError::Failed(message) => message.clone(),
        }
    }
}

/// The captured result of a finished `gh` process.
struct GhOutput {
    status: ExitStatus,
    stdout: String,
    stderr: String,
}

/// Reports whether `gh` is installed and signed in, and as whom.
#[tauri::command]
pub async fn gh_status() -> GhStatus {
    let call = GhCall {
        args: strings(&["api", "user", "--jq", ".login"]),
        input: None,
    };
    let result = tauri::async_runtime::spawn_blocking(move || run_gh(&call)).await;
    match result {
        Ok(Ok(login)) => GhStatus {
            available: true,
            authenticated: true,
            login: Some(login.trim().to_string()),
            error: None,
        },
        Ok(Err(GhError::NotInstalled)) => status_without_login(false, GhError::NotInstalled),
        Ok(Err(GhError::NotSignedIn)) => status_without_login(true, GhError::NotSignedIn),
        Ok(Err(error)) => status_without_login(true, error),
        Err(error) => status_without_login(true, GhError::Failed(format!("run gh: {error}"))),
    }
}

/// The status of a `gh` that could not name a login.
fn status_without_login(available: bool, error: GhError) -> GhStatus {
    GhStatus {
        available,
        authenticated: false,
        login: None,
        error: Some(error.message()),
    }
}

/// Posts a comment on the pull request's conversation and returns the created comment.
#[tauri::command]
pub async fn gh_pr_comment(repo: String, pr_number: u64, body: String) -> Result<Value, String> {
    let call = pr_comment_call(&repo, pr_number, &body)?;
    execute(call).await
}

/// Posts a review comment on a line or a whole file of the diff and returns the created comment.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn gh_pr_line_comment(
    repo: String,
    pr_number: u64,
    commit_id: String,
    path: String,
    subject_type: String,
    line: Option<u64>,
    side: Option<String>,
    start_line: Option<u64>,
    start_side: Option<String>,
    body: String,
) -> Result<Value, String> {
    let call = line_comment_call(
        &repo,
        pr_number,
        &commit_id,
        &path,
        &subject_type,
        line,
        side.as_deref(),
        start_line,
        start_side.as_deref(),
        &body,
    )?;
    execute(call).await
}

/// Replies to a review comment and returns the created reply.
#[tauri::command]
pub async fn gh_pr_reply(
    repo: String,
    pr_number: u64,
    comment_id: u64,
    body: String,
) -> Result<Value, String> {
    let call = reply_call(&repo, pr_number, comment_id, &body)?;
    execute(call).await
}

/// Edits the text of a review comment or a conversation comment and returns the updated comment.
#[tauri::command]
pub async fn gh_comment_edit(
    repo: String,
    comment_id: u64,
    kind: String,
    body: String,
) -> Result<Value, String> {
    let call = comment_edit_call(&repo, comment_id, &kind, &body)?;
    execute(call).await
}

/// Deletes a review comment or a conversation comment.
#[tauri::command]
pub async fn gh_comment_delete(
    repo: String,
    comment_id: u64,
    kind: String,
) -> Result<Value, String> {
    let call = comment_delete_call(&repo, comment_id, &kind)?;
    execute(call).await
}

/// Resolves or reopens a review thread by its GraphQL node ID.
#[tauri::command]
pub async fn gh_thread_resolve(thread_id: String, resolved: bool) -> Result<Value, String> {
    let call = thread_resolve_call(&thread_id, resolved)?;
    execute(call).await
}

/// Merges the pull request after the person confirms in a native dialog. GitHub refuses the merge
/// when the head is no longer `sha`.
#[tauri::command]
pub async fn gh_pr_merge(
    app: AppHandle,
    repo: String,
    pr_number: u64,
    sha: String,
    merge_method: String,
) -> Result<Value, String> {
    let call = merge_call(&repo, pr_number, &sha, &merge_method)?;
    let question = format!("Merge {repo}#{pr_number} with {merge_method}?");
    confirm(app, "Merge pull request", question).await?;
    execute(call).await
}

/// Opens or closes the pull request. Closing asks the person in a native dialog first.
#[tauri::command]
pub async fn gh_pr_set_state(
    app: AppHandle,
    repo: String,
    pr_number: u64,
    state: String,
) -> Result<Value, String> {
    let call = set_state_call(&repo, pr_number, &state)?;
    if state == "closed" {
        let question = format!("Close {repo}#{pr_number}?");
        confirm(app, "Close pull request", question).await?;
    }
    execute(call).await
}

/// Shows a blocking native OK/Cancel dialog and fails with "cancelled" unless the person accepts.
async fn confirm(app: AppHandle, title: &str, question: String) -> Result<(), String> {
    let title = title.to_string();
    let accepted = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(question)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
    })
    .await
    .map_err(|error| format!("show confirmation: {error}"))?;
    if accepted {
        Ok(())
    } else {
        Err("cancelled".to_string())
    }
}

/// Runs a call off the async runtime's threads and parses its JSON output; empty output, such as
/// a delete's, becomes null.
async fn execute(call: GhCall) -> Result<Value, String> {
    let output = tauri::async_runtime::spawn_blocking(move || run_gh(&call))
        .await
        .map_err(|error| format!("run gh: {error}"))?
        .map_err(|error| error.message())?;
    if output.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&output).map_err(|error| format!("read GitHub's response: {error}"))
}

/// Runs `gh` with the call's arguments and stdin, killing it after the timeout, and returns its
/// stdout when it succeeds.
fn run_gh(call: &GhCall) -> Result<String, GhError> {
    let mut child = Command::new("gh")
        .args(&call.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => GhError::NotInstalled,
            _ => GhError::Failed(format!("start gh: {error}")),
        })?;

    // The pipes are drained on their own threads so a full pipe cannot stall the child.
    let writer = feed_stdin(&mut child, call.input.clone());
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());
    let status = wait_with_timeout(&mut child)?;
    let output = GhOutput {
        status,
        stdout: collect(stdout),
        stderr: collect(stderr),
    };
    if let Some(writer) = writer {
        let _ = writer.join();
    }

    interpret(&output)
}

/// Writes the input to the child's stdin on a thread and closes it.
fn feed_stdin(child: &mut Child, input: Option<String>) -> Option<JoinHandle<()>> {
    let mut stdin = child.stdin.take()?;
    Some(std::thread::spawn(move || {
        if let Some(input) = input {
            // A write that fails because gh exited early shows up in gh's own error.
            let _ = stdin.write_all(input.as_bytes());
        }
    }))
}

/// Reads a pipe to its end on a thread.
fn drain<R: Read + Send + 'static>(pipe: Option<R>) -> Option<JoinHandle<String>> {
    let mut pipe = pipe?;
    Some(std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    }))
}

/// Joins a drain thread and returns what it read.
fn collect(handle: Option<JoinHandle<String>>) -> String {
    handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default()
}

/// Waits for the child to exit, killing it when it outlives the timeout.
fn wait_with_timeout(child: &mut Child) -> Result<ExitStatus, GhError> {
    let deadline = Instant::now() + GH_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(GhError::Failed(format!(
                    "gh did not finish within {} seconds",
                    GH_TIMEOUT.as_secs()
                )));
            }
            Ok(None) => std::thread::sleep(POLL_INTERVAL),
            Err(error) => return Err(GhError::Failed(format!("wait for gh: {error}"))),
        }
    }
}

/// Turns a finished process into its stdout or a classified error.
fn interpret(output: &GhOutput) -> Result<String, GhError> {
    if output.status.success() {
        return Ok(output.stdout.clone());
    }
    if output.status.code() == Some(GH_AUTH_EXIT_CODE) || mentions_auth(&output.stderr) {
        return Err(GhError::NotSignedIn);
    }

    Err(GhError::Failed(error_message(
        &output.stdout,
        &output.stderr,
    )))
}

/// Whether gh's error text says it has no signed-in account.
fn mentions_auth(stderr: &str) -> bool {
    let text = stderr.to_lowercase();
    text.contains("gh auth login") || text.contains("not logged in")
}

/// Picks the message to show: GitHub's own "message" when the response carries one, otherwise the
/// first line of gh's stderr, shortened.
fn error_message(stdout: &str, stderr: &str) -> String {
    if let Ok(Value::Object(response)) = serde_json::from_str::<Value>(stdout)
        && let Some(Value::String(message)) = response.get("message")
        && !message.trim().is_empty()
    {
        return shorten(message.trim());
    }
    let first_line = stderr.lines().map(str::trim).find(|line| !line.is_empty());
    match first_line {
        Some(line) => shorten(line),
        None => "gh failed without an error message".to_string(),
    }
}

/// Cuts a message to the length the page shows.
fn shorten(text: &str) -> String {
    if text.chars().count() <= MAX_ERROR_CHARS {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(MAX_ERROR_CHARS - 1).collect();
    cut.push('…');
    cut
}

/// Copies string literals into the owned argument list.
fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| part.to_string()).collect()
}

/// Builds `gh api --method <method> <endpoint> --input -`, with the JSON body on stdin when given.
fn api_call(method: &str, endpoint: String, body: Option<Value>) -> GhCall {
    let mut args = vec![
        "api".to_string(),
        "--method".to_string(),
        method.to_string(),
        endpoint,
    ];
    let input = body.map(|body| body.to_string());
    if input.is_some() {
        args.push("--input".to_string());
        args.push("-".to_string());
    }
    GhCall { args, input }
}

fn pr_comment_call(repo: &str, pr_number: u64, body: &str) -> Result<GhCall, String> {
    validate_repo(repo)?;
    validate_number("pr_number", pr_number)?;
    validate_body(body)?;

    Ok(api_call(
        "POST",
        format!("repos/{repo}/issues/{pr_number}/comments"),
        Some(json!({ "body": body })),
    ))
}

#[allow(clippy::too_many_arguments)]
fn line_comment_call(
    repo: &str,
    pr_number: u64,
    commit_id: &str,
    path: &str,
    subject_type: &str,
    line: Option<u64>,
    side: Option<&str>,
    start_line: Option<u64>,
    start_side: Option<&str>,
    body: &str,
) -> Result<GhCall, String> {
    validate_repo(repo)?;
    validate_number("pr_number", pr_number)?;
    validate_hash("commit_id", commit_id)?;
    validate_path(path)?;
    validate_body(body)?;

    let endpoint = format!("repos/{repo}/pulls/{pr_number}/comments");
    match subject_type {
        "file" => Ok(api_call(
            "POST",
            endpoint,
            Some(json!({
                "commit_id": commit_id,
                "path": path,
                "subject_type": "file",
                "body": body,
            })),
        )),
        "line" => {
            let line = line.ok_or("line is required for a line comment")?;
            validate_number("line", line)?;
            if let Some(side) = side {
                validate_side("side", side)?;
            }
            if let Some(start_side) = start_side {
                validate_side("start_side", start_side)?;
            }
            if let Some(start_line) = start_line {
                validate_number("start_line", start_line)?;
                if start_line >= line {
                    return Err("start_line must be before line".to_string());
                }
            } else if start_side.is_some() {
                return Err("start_side needs start_line".to_string());
            }

            // GitHub refuses `subject_type: "line"` although its documentation lists it; a line
            // comment is one that names a line.
            let mut payload = json!({
                "commit_id": commit_id,
                "path": path,
                "line": line,
                "body": body,
            });
            let fields = payload.as_object_mut().ok_or("build the comment payload")?;
            if let Some(side) = side {
                fields.insert("side".to_string(), json!(side));
            }
            if let Some(start_line) = start_line {
                fields.insert("start_line".to_string(), json!(start_line));
            }
            if let Some(start_side) = start_side {
                fields.insert("start_side".to_string(), json!(start_side));
            }
            Ok(api_call("POST", endpoint, Some(payload)))
        }
        other => Err(format!(
            "subject_type must be line or file, not {}",
            shorten(other)
        )),
    }
}

fn reply_call(repo: &str, pr_number: u64, comment_id: u64, body: &str) -> Result<GhCall, String> {
    validate_repo(repo)?;
    validate_number("pr_number", pr_number)?;
    validate_number("comment_id", comment_id)?;
    validate_body(body)?;

    Ok(api_call(
        "POST",
        format!("repos/{repo}/pulls/{pr_number}/comments/{comment_id}/replies"),
        Some(json!({ "body": body })),
    ))
}

/// The REST path of a review comment or a conversation comment.
fn comment_endpoint(repo: &str, comment_id: u64, kind: &str) -> Result<String, String> {
    validate_repo(repo)?;
    validate_number("comment_id", comment_id)?;
    match kind {
        "review" => Ok(format!("repos/{repo}/pulls/comments/{comment_id}")),
        "issue" => Ok(format!("repos/{repo}/issues/comments/{comment_id}")),
        other => Err(format!(
            "kind must be review or issue, not {}",
            shorten(other)
        )),
    }
}

fn comment_edit_call(
    repo: &str,
    comment_id: u64,
    kind: &str,
    body: &str,
) -> Result<GhCall, String> {
    let endpoint = comment_endpoint(repo, comment_id, kind)?;
    validate_body(body)?;

    Ok(api_call("PATCH", endpoint, Some(json!({ "body": body }))))
}

fn comment_delete_call(repo: &str, comment_id: u64, kind: &str) -> Result<GhCall, String> {
    let endpoint = comment_endpoint(repo, comment_id, kind)?;

    Ok(api_call("DELETE", endpoint, None))
}

fn thread_resolve_call(thread_id: &str, resolved: bool) -> Result<GhCall, String> {
    validate_thread_id(thread_id)?;
    let query = if resolved {
        RESOLVE_THREAD_QUERY
    } else {
        UNRESOLVE_THREAD_QUERY
    };

    Ok(GhCall {
        args: vec![
            "api".to_string(),
            "graphql".to_string(),
            "-f".to_string(),
            format!("query={query}"),
            "-f".to_string(),
            format!("threadId={thread_id}"),
        ],
        input: None,
    })
}

fn merge_call(repo: &str, pr_number: u64, sha: &str, merge_method: &str) -> Result<GhCall, String> {
    validate_repo(repo)?;
    validate_number("pr_number", pr_number)?;
    validate_hash("sha", sha)?;
    if !matches!(merge_method, "merge" | "squash" | "rebase") {
        return Err(format!(
            "merge_method must be merge, squash, or rebase, not {}",
            shorten(merge_method)
        ));
    }

    Ok(api_call(
        "PUT",
        format!("repos/{repo}/pulls/{pr_number}/merge"),
        Some(json!({ "sha": sha, "merge_method": merge_method })),
    ))
}

fn set_state_call(repo: &str, pr_number: u64, state: &str) -> Result<GhCall, String> {
    validate_repo(repo)?;
    validate_number("pr_number", pr_number)?;
    if !matches!(state, "open" | "closed") {
        return Err(format!(
            "state must be open or closed, not {}",
            shorten(state)
        ));
    }

    Ok(api_call(
        "PATCH",
        format!("repos/{repo}/pulls/{pr_number}"),
        Some(json!({ "state": state })),
    ))
}

/// Accepts `owner/name` made of letters, digits, dots, underscores, and hyphens.
fn validate_repo(repo: &str) -> Result<(), String> {
    let allowed = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    let valid = repo.len() <= MAX_REPO_LENGTH
        && !repo.contains("..")
        && repo
            .split_once('/')
            .is_some_and(|(owner, name)| allowed(owner) && allowed(name));
    if valid {
        Ok(())
    } else {
        Err("repo must look like owner/name".to_string())
    }
}

fn validate_number(field: &str, value: u64) -> Result<(), String> {
    if value == 0 {
        return Err(format!("{field} must be a positive number"));
    }
    Ok(())
}

/// Accepts a full 40-character lowercase hex commit hash.
fn validate_hash(field: &str, value: &str) -> Result<(), String> {
    let valid = value.len() == COMMIT_HASH_LENGTH
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if valid {
        Ok(())
    } else {
        Err(format!("{field} must be a 40-character lowercase hex hash"))
    }
}

fn validate_side(field: &str, value: &str) -> Result<(), String> {
    if matches!(value, "LEFT" | "RIGHT") {
        Ok(())
    } else {
        Err(format!("{field} must be LEFT or RIGHT"))
    }
}

fn validate_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > MAX_PATH_LENGTH || path.contains('\0') {
        return Err(format!(
            "path must be 1 to {MAX_PATH_LENGTH} characters without NUL"
        ));
    }
    Ok(())
}

fn validate_body(body: &str) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("body must not be empty".to_string());
    }
    if body.chars().count() > MAX_BODY_CHARS {
        return Err(format!("body must be at most {MAX_BODY_CHARS} characters"));
    }
    Ok(())
}

/// Accepts a GraphQL node ID of letters, digits, underscores, equals signs, and hyphens.
fn validate_thread_id(thread_id: &str) -> Result<(), String> {
    let valid = !thread_id.is_empty()
        && thread_id.len() <= MAX_THREAD_ID_LENGTH
        && thread_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '=' | '-'));
    if valid {
        Ok(())
    } else {
        Err("thread_id is not a valid review thread ID".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HASH: &str = "0123456789abcdef0123456789abcdef01234567";

    fn input_json(call: &GhCall) -> Value {
        serde_json::from_str(call.input.as_deref().expect("the call has stdin")).unwrap()
    }

    #[test]
    fn repo_accepts_owner_and_name_only() {
        assert!(validate_repo("octo-org/hello.world_1").is_ok());
        for bad in [
            "", "octo", "a/b/c", "a/", "/b", "a/..", "a b/c", "a/b;ls", "../x",
        ] {
            assert!(validate_repo(bad).is_err(), "{bad}");
        }
        assert!(validate_repo(&format!("a/{}", "b".repeat(200))).is_err());
    }

    #[test]
    fn numbers_must_be_positive() {
        assert!(validate_number("pr_number", 1).is_ok());
        assert!(validate_number("pr_number", 0).is_err());
    }

    #[test]
    fn hashes_must_be_forty_lowercase_hex() {
        assert!(validate_hash("sha", HASH).is_ok());
        assert!(validate_hash("sha", &HASH.to_uppercase()).is_err());
        assert!(validate_hash("sha", &HASH[..39]).is_err());
        assert!(validate_hash("sha", &format!("{}g", &HASH[..39])).is_err());
    }

    #[test]
    fn sides_paths_and_bodies_are_checked() {
        assert!(validate_side("side", "LEFT").is_ok());
        assert!(validate_side("side", "right").is_err());
        assert!(validate_path("src/main.rs").is_ok());
        assert!(validate_path("").is_err());
        assert!(validate_path("a\0b").is_err());
        assert!(validate_path(&"a".repeat(1025)).is_err());
        assert!(validate_body("fine").is_ok());
        assert!(validate_body("  \n ").is_err());
        assert!(validate_body(&"é".repeat(65_536)).is_ok());
        assert!(validate_body(&"é".repeat(65_537)).is_err());
    }

    #[test]
    fn thread_ids_allow_node_id_characters_only() {
        assert!(validate_thread_id("PRRT_kwDOAbc123-_=").is_ok());
        for bad in ["", "a b", "a\"b", "a$b", &"a".repeat(129)] {
            assert!(validate_thread_id(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn comment_puts_the_body_on_stdin() {
        let call = pr_comment_call("o/r", 7, "hello \"world\"").unwrap();
        assert_eq!(
            call.args,
            strings(&[
                "api",
                "--method",
                "POST",
                "repos/o/r/issues/7/comments",
                "--input",
                "-"
            ])
        );
        assert_eq!(input_json(&call), json!({ "body": "hello \"world\"" }));
        assert!(pr_comment_call("o/r", 0, "x").is_err());
        assert!(pr_comment_call("o/r", 7, " ").is_err());
    }

    #[test]
    fn line_comment_sends_the_range_it_was_given() {
        let call = line_comment_call(
            "o/r",
            7,
            HASH,
            "a.rs",
            "line",
            Some(10),
            Some("RIGHT"),
            Some(8),
            Some("RIGHT"),
            "hi",
        )
        .unwrap();
        assert_eq!(call.args[3], "repos/o/r/pulls/7/comments");
        assert_eq!(
            input_json(&call),
            json!({
                "commit_id": HASH, "path": "a.rs", "line": 10,
                "side": "RIGHT", "start_line": 8, "start_side": "RIGHT", "body": "hi",
            })
        );

        let single = line_comment_call(
            "o/r",
            7,
            HASH,
            "a.rs",
            "line",
            Some(3),
            None,
            None,
            None,
            "hi",
        )
        .unwrap();
        assert_eq!(
            input_json(&single),
            json!({ "commit_id": HASH, "path": "a.rs", "line": 3, "body": "hi" })
        );
    }

    #[test]
    fn file_comment_sends_no_line_fields() {
        let call = line_comment_call(
            "o/r",
            7,
            HASH,
            "a.rs",
            "file",
            Some(3),
            Some("LEFT"),
            None,
            None,
            "hi",
        )
        .unwrap();
        assert_eq!(
            input_json(&call),
            json!({ "commit_id": HASH, "path": "a.rs", "subject_type": "file", "body": "hi" })
        );
    }

    #[test]
    fn line_comment_rejects_bad_ranges_and_enums() {
        let build = |subject: &str, line, side, start_line, start_side| {
            line_comment_call(
                "o/r", 7, HASH, "a.rs", subject, line, side, start_line, start_side, "hi",
            )
        };
        assert!(build("line", None, None, None, None).is_err());
        assert!(build("line", Some(0), None, None, None).is_err());
        assert!(build("line", Some(5), None, Some(5), None).is_err());
        assert!(build("line", Some(5), None, Some(6), None).is_err());
        assert!(build("line", Some(5), None, Some(0), None).is_err());
        assert!(build("line", Some(5), Some("MIDDLE"), None, None).is_err());
        assert!(build("line", Some(5), None, Some(2), Some("up")).is_err());
        assert!(build("line", Some(5), None, None, Some("LEFT")).is_err());
        assert!(build("thread", Some(5), None, None, None).is_err());
        assert!(
            line_comment_call(
                "o/r", 7, "abc", "a.rs", "file", None, None, None, None, "hi"
            )
            .is_err()
        );
    }

    #[test]
    fn reply_targets_the_comment() {
        let call = reply_call("o/r", 7, 99, "ok").unwrap();
        assert_eq!(call.args[3], "repos/o/r/pulls/7/comments/99/replies");
        assert_eq!(input_json(&call), json!({ "body": "ok" }));
        assert!(reply_call("o/r", 7, 0, "ok").is_err());
    }

    #[test]
    fn edit_and_delete_pick_the_endpoint_by_kind() {
        let review = comment_edit_call("o/r", 5, "review", "new").unwrap();
        assert_eq!(
            review.args[..4],
            strings(&["api", "--method", "PATCH", "repos/o/r/pulls/comments/5"])[..]
        );
        let issue = comment_edit_call("o/r", 5, "issue", "new").unwrap();
        assert_eq!(issue.args[3], "repos/o/r/issues/comments/5");
        assert!(comment_edit_call("o/r", 5, "other", "new").is_err());
        assert!(comment_edit_call("o/r", 5, "issue", "").is_err());

        let delete = comment_delete_call("o/r", 5, "issue").unwrap();
        assert_eq!(
            delete.args,
            strings(&["api", "--method", "DELETE", "repos/o/r/issues/comments/5"])
        );
        assert_eq!(delete.input, None);
        assert!(comment_delete_call("o/r", 0, "issue").is_err());
        assert!(comment_delete_call("o/r", 5, "x").is_err());
    }

    #[test]
    fn thread_resolution_passes_the_id_as_a_variable() {
        let resolve = thread_resolve_call("PRRT_abc", true).unwrap();
        assert_eq!(resolve.args[..3], strings(&["api", "graphql", "-f"])[..]);
        assert!(resolve.args[3].contains("resolveReviewThread"));
        assert!(!resolve.args[3].contains("PRRT_abc"));
        assert_eq!(resolve.args[5], "threadId=PRRT_abc");
        let reopen = thread_resolve_call("PRRT_abc", false).unwrap();
        assert!(reopen.args[3].contains("unresolveReviewThread"));
        assert!(thread_resolve_call("bad id", true).is_err());
    }

    #[test]
    fn merge_and_state_validate_their_enums() {
        let merge = merge_call("o/r", 7, HASH, "squash").unwrap();
        assert_eq!(merge.args[2], "PUT");
        assert_eq!(merge.args[3], "repos/o/r/pulls/7/merge");
        assert_eq!(
            input_json(&merge),
            json!({ "sha": HASH, "merge_method": "squash" })
        );
        assert!(merge_call("o/r", 7, HASH, "fast-forward").is_err());
        assert!(merge_call("o/r", 7, "abc", "merge").is_err());

        let close = set_state_call("o/r", 7, "closed").unwrap();
        assert_eq!(close.args[2], "PATCH");
        assert_eq!(close.args[3], "repos/o/r/pulls/7");
        assert_eq!(input_json(&close), json!({ "state": "closed" }));
        assert!(set_state_call("o/r", 7, "merged").is_err());
    }

    #[test]
    fn errors_prefer_githubs_message_then_the_first_stderr_line() {
        assert_eq!(
            error_message(
                r#"{"message":"Validation Failed","errors":[]}"#,
                "gh: Validation Failed (HTTP 422)"
            ),
            "Validation Failed"
        );
        assert_eq!(
            error_message("", "\n  gh: Not Found (HTTP 404)\nmore"),
            "gh: Not Found (HTTP 404)"
        );
        assert_eq!(
            error_message("not json", ""),
            "gh failed without an error message"
        );
        assert_eq!(error_message("", &"x".repeat(400)).chars().count(), 300);
    }

    #[test]
    fn auth_failures_are_recognised() {
        assert!(mentions_auth(
            "To get started with GitHub CLI, please run:  gh auth login"
        ));
        assert!(mentions_auth("You are not logged in to any GitHub hosts"));
        assert!(!mentions_auth("gh: Not Found (HTTP 404)"));
    }
}
