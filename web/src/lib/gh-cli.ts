import { desktopInvoke } from "./desktop";

/** What the desktop app learned about the local `gh` CLI. */
export type GhStatus = {
  available: boolean;
  authenticated: boolean;
  login: string | null;
  error: string | null;
};

/** A comment as GitHub returns it after a write. Only the fields the page reads are typed. */
export type GhComment = {
  id: number;
  node_id: string;
  html_url: string;
  body: string;
  [field: string]: unknown;
};

/** Which side of the diff a line is on. */
export type DiffSide = "LEFT" | "RIGHT";

/** Whether a comment is on the pull request's conversation or on its diff. */
export type CommentKind = "review" | "issue";

/** The way a pull request is merged. */
export type MergeMethod = "merge" | "squash" | "rebase";

/** The comment's place in the diff: a line or range, or a whole file. */
export type LineCommentTarget =
  | { subjectType: "file" }
  | {
      subjectType: "line";
      line: number;
      side?: DiffSide;
      startLine?: number;
      startSide?: DiffSide;
    };

/** The message shown when a write is attempted outside the desktop app. */
const NOT_DESKTOP_MESSAGE = "Open the Super Sparrow desktop app to post on GitHub.";

/**
 * Calls a `gh` command of the desktop app. The app reports failures as plain strings, which become
 * errors here; a person who cancels a native confirmation gets an error whose message is "cancelled".
 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = desktopInvoke();
  if (!invoke) throw new Error(NOT_DESKTOP_MESSAGE);

  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw normalizeError(error);
  }
}

/** Turns whatever a rejected invoke carries into an Error. */
function normalizeError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === "string") return new Error(error);
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return new Error(error.message);
  }
  return new Error("The GitHub command failed.");
}

/** Whether the person cancelled a native confirmation dialog. */
export function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.message === "cancelled";
}

/** Reports whether `gh` is installed and signed in, and as whom. */
export function ghStatus(): Promise<GhStatus> {
  return call<GhStatus>("gh_status");
}

/** Posts a comment on the pull request's conversation. */
export function postComment(input: {
  repo: string;
  prNumber: number;
  body: string;
}): Promise<GhComment> {
  return call<GhComment>("gh_pr_comment", input);
}

/** Posts a review comment on a line, a range of lines, or a whole file of the diff. */
export function postLineComment(
  input: {
    repo: string;
    prNumber: number;
    commitId: string;
    path: string;
    body: string;
  } & LineCommentTarget,
): Promise<GhComment> {
  return call<GhComment>("gh_pr_line_comment", input);
}

/** Replies to a review comment. */
export function replyToComment(input: {
  repo: string;
  prNumber: number;
  commentId: number;
  body: string;
}): Promise<GhComment> {
  return call<GhComment>("gh_pr_reply", input);
}

/** Edits the text of a comment. */
export function editComment(input: {
  repo: string;
  commentId: number;
  kind: CommentKind;
  body: string;
}): Promise<GhComment> {
  return call<GhComment>("gh_comment_edit", input);
}

/** Deletes a comment. */
export async function deleteComment(input: {
  repo: string;
  commentId: number;
  kind: CommentKind;
}): Promise<void> {
  await call<unknown>("gh_comment_delete", input);
}

/** Resolves or reopens a review thread by its GraphQL node ID. */
export async function setThreadResolved(input: {
  threadId: string;
  resolved: boolean;
}): Promise<void> {
  await call<unknown>("gh_thread_resolve", input);
}

/**
 * Merges the pull request after the person confirms in a native dialog. `sha` is the head the
 * person saw; GitHub refuses the merge if the head has moved.
 */
export async function mergePullRequest(input: {
  repo: string;
  prNumber: number;
  sha: string;
  mergeMethod: MergeMethod;
}): Promise<void> {
  await call<unknown>("gh_pr_merge", input);
}

/** Opens or closes the pull request. Closing asks the person to confirm in a native dialog. */
export async function setPullRequestState(input: {
  repo: string;
  prNumber: number;
  state: "open" | "closed";
}): Promise<void> {
  await call<unknown>("gh_pr_set_state", input);
}
