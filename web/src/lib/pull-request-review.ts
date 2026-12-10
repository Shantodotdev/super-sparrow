import type { PullRequestFile, ViewedFile } from "./pr-diff";
import type { Finding, PullRequest } from "./types";

export type ReviewComment = {
  id: number;
  node_id: string;
  author_login: string;
  author_name: string;
  author_avatar_url: string;
  body: string;
  created_at: string;
  updated_at: string;
  html_url: string;
};

export type ReviewThread = {
  id: string;
  path: string;
  line: number | null;
  start_line: number | null;
  side: "LEFT" | "RIGHT";
  start_side: "LEFT" | "RIGHT" | null;
  original_line: number | null;
  subject_type: "line" | "file";
  is_resolved: boolean;
  is_outdated: boolean;
  comments: ReviewComment[];
  diff_hunk: string;
};

export type PullRequestCheck = {
  id: number;
  name: string;
  status: string;
  conclusion: string;
  html_url: string;
  source: string;
  suite_id: number;
  workflow: string;
  run_url: string;
  started_at: string | null;
  completed_at: string | null;
  title: string;
  summary: string;
};

export type PullRequestReviewSummary = {
  id: number;
  author_login: string;
  author_name: string;
  author_avatar_url: string;
  state: string;
  body: string;
  submitted_at: string;
  html_url: string;
};

export type MergeMethod = "merge" | "squash" | "rebase";

export type GitHubAuthor = { login: string; name: string; avatar_url: string };

export type PullRequestDetail = {
  author: GitHubAuthor;
  body: string;
  base_sha: string;
  head_sha: string;
  merge_base_sha: string;
  mergeable: "mergeable" | "conflicting" | "unknown";
  merge_state: string;
  merge_methods: MergeMethod[];
  threads: ReviewThread[];
  comments: ReviewComment[];
  reviews: PullRequestReviewSummary[];
  checks: PullRequestCheck[];
};

export type PullRequestReview = {
  pull_request: PullRequest;
  detail: PullRequestDetail;
  viewed_files: ViewedFile[];
};

export type PullRequestFiles = {
  head_sha: string;
  merge_base_sha: string;
  truncated: boolean;
  files: PullRequestFile[];
};

export type PullRequestCommit = {
  sha: string;
  /** The commit's first parent, empty for a root commit. */
  parent_sha: string;
  message: string;
  /** The GitHub account the commit is linked to, or null when GitHub links it to none. */
  author: GitHubAuthor | null;
  author_name: string;
  authored_at: string;
  committed_at: string;
};

export type PullRequestCommits = {
  head_sha: string;
  truncated: boolean;
  commits: PullRequestCommit[];
};

export type FileContent = {
  path: string;
  ref: string;
  content: string;
  binary: boolean;
  too_large: boolean;
};

export type CheckSummary = "none" | "pending" | "success" | "failure";

/** Rolls the check runs up the way GitHub's status dot does: any failure, then anything running. */
export function summarizeChecks(checks: PullRequestCheck[]): CheckSummary {
  if (checks.length === 0) return "none";
  if (checks.some((check) => checkOutcome(check) === "failure")) return "failure";
  if (checks.some((check) => checkOutcome(check) === "pending")) return "pending";
  return "success";
}

/** Whether one check run passed, failed, or is still running. Skipped and neutral runs pass. */
export function checkOutcome(check: PullRequestCheck): Exclude<CheckSummary, "none"> {
  if (check.status !== "completed") return "pending";
  return ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(
    check.conclusion,
  )
    ? "failure"
    : "success";
}

export type JobStep = {
  number: number;
  name: string;
  status: string;
  conclusion: string;
  started_at: string | null;
  completed_at: string | null;
};

export type CheckAnnotation = {
  path: string;
  start_line: number;
  end_line: number;
  level: string;
  title: string;
  message: string;
};

/** One check run with the steps of its workflow job and its annotations. */
export type CheckJob = {
  id: number;
  status: string;
  conclusion: string;
  started_at: string | null;
  completed_at: string | null;
  steps_status: "available" | "needs_actions_access" | "not_a_workflow_job";
  steps: JobStep[];
  annotations: CheckAnnotation[];
};

export type CheckLog = { log: string; available: boolean; truncated: boolean };

export type CheckState = "failure" | "pending" | "skipped" | "success";

/** Whether a check failed, is still running, was skipped, or passed. */
export function checkState(check: PullRequestCheck): CheckState {
  if (checkOutcome(check) === "pending") return "pending";
  if (checkOutcome(check) === "failure") return "failure";
  return ["skipped", "neutral"].includes(check.conclusion) ? "skipped" : "success";
}

/** The word for a state in a count, such as "2 failing". */
export const checkGroupStateLabel: Record<CheckState, string> = {
  failure: "failing",
  pending: "in progress",
  skipped: "skipped",
  success: "successful",
};

const stateOrder: CheckState[] = ["failure", "pending", "success", "skipped"];

/** The checks one workflow run (or one reporting app) sent, with the state the worst of them gives. */
export type CheckGroup = {
  key: string;
  title: string;
  subtitle: string;
  url: string;
  state: CheckState;
  checks: PullRequestCheck[];
};

/**
 * Groups checks by the workflow run that reported them, or by app for commit statuses. Failing
 * groups come first, then running, successful, and skipped ones, and so do the checks inside.
 */
export function groupChecks(checks: PullRequestCheck[]): CheckGroup[] {
  const groups = new Map<string, CheckGroup>();
  for (const check of checks) {
    const key = check.suite_id > 0 ? `suite:${check.suite_id}` : `source:${check.source}`;
    const group = groups.get(key) ?? {
      key,
      title: check.workflow || check.source || "Checks",
      subtitle: check.workflow ? check.source : "",
      url: check.run_url,
      state: "skipped" as CheckState,
      checks: [],
    };
    group.checks.push(check);
    groups.set(key, group);
  }

  const rank = (state: CheckState) => stateOrder.indexOf(state);
  for (const group of groups.values()) {
    group.checks.sort(
      (a, b) => rank(checkState(a)) - rank(checkState(b)) || a.name.localeCompare(b.name),
    );
    group.state = checkState(group.checks[0]!);
  }
  return [...groups.values()].sort((a, b) => rank(a.state) - rank(b.state));
}

/** Explains why GitHub will not merge the pull request yet, or returns null when it can. */
export function mergeBlocker(detail: PullRequestDetail): string | null {
  if (detail.mergeable === "conflicting" || detail.merge_state === "dirty") {
    return "This branch has conflicts with the base branch.";
  }
  if (detail.merge_methods.length === 0) return "The repository allows no merge method.";
  switch (detail.merge_state) {
    case "blocked":
      return "Required reviews or checks have not passed.";
    case "behind":
      return "The branch is behind its base and must be updated first.";
    case "draft":
      return "Draft pull requests cannot be merged.";
    case "unstable":
    case "clean":
    case "has_hooks":
      return null;
    default:
      return detail.mergeable === "mergeable" ? null : "GitHub is still checking mergeability.";
  }
}

export const mergeMethodLabels: Record<MergeMethod, string> = {
  merge: "Create a merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

/** Groups threads by file path, leaving out none so every file can count its discussion. */
export function threadsByPath(threads: ReviewThread[]): Map<string, ReviewThread[]> {
  const grouped = new Map<string, ReviewThread[]>();
  for (const thread of threads) {
    const list = grouped.get(thread.path);
    if (list) list.push(thread);
    else grouped.set(thread.path, [thread]);
  }
  return grouped;
}

/**
 * Where a thread sits in the current diff: the line on its side, or null for file-level and
 * outdated threads, which are listed above the file's diff instead.
 */
export function threadAnchor(
  thread: ReviewThread,
): { side: "LEFT" | "RIGHT"; line: number } | null {
  if (thread.subject_type === "file" || thread.is_outdated || thread.line === null) return null;
  return { side: thread.side, line: thread.line };
}

/** Whether a GitHub comment was written by the given login, compared the way GitHub does. */
export function isOwnComment(comment: ReviewComment, login: string | null | undefined): boolean {
  return !!login && comment.author_login.toLowerCase() === login.toLowerCase();
}

const maxFindingTitle = 120;

/**
 * A finding title taken from a thread's first comment: its first line of prose, with Markdown
 * markers and suggestion blocks left out, cut to a readable length. Empty when it has no prose.
 */
export function findingTitleFromThread(thread: ReviewThread): string {
  const body = thread.comments[0]?.body ?? "";
  let inFence = false;

  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const text = line
      .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "")
      .replace(/[*_`~]/g, "")
      .trim();
    if (text === "") continue;

    return text.length > maxFindingTitle
      ? `${text.slice(0, maxFindingTitle - 1).trimEnd()}…`
      : text;
  }

  return "";
}

/** The thread's comments as a finding's problem text, each under its author's login. */
export function findingProblemFromThread(thread: ReviewThread): string {
  return thread.comments
    .map(
      (comment) =>
        `${comment.author_name || `@${comment.author_login}`} on GitHub:\n\n${comment.body.trim()}`,
    )
    .join("\n\n---\n\n");
}

/**
 * The findings filed from review threads, by thread ID: such a finding's evidence is the link to
 * one of the thread's comments. The thread then shows it instead of the diff showing both.
 */
export function findingsByThread(
  threads: ReviewThread[],
  findings: Finding[],
): Map<string, Finding> {
  const threadByUrl = new Map<string, string>();
  for (const thread of threads) {
    for (const comment of thread.comments) threadByUrl.set(comment.html_url, thread.id);
  }

  const filed = new Map<string, Finding>();
  for (const finding of findings) {
    const threadID = threadByUrl.get(finding.evidence.trim());
    if (threadID) filed.set(threadID, finding);
  }
  return filed;
}

export type TimelineItem =
  | { kind: "comment"; at: string; comment: ReviewComment }
  | { kind: "review"; at: string; review: PullRequestReviewSummary }
  | { kind: "thread"; at: string; thread: ReviewThread };

/**
 * The conversation, newest first: general comments, line comment threads placed by their latest
 * reply, and reviews. GitHub wraps every single line comment in a "commented"
 * review with no text; those are left out.
 */
export function conversationTimeline(detail: PullRequestDetail): TimelineItem[] {
  const items: TimelineItem[] = [
    ...detail.comments.map((comment): TimelineItem => ({
      kind: "comment",
      at: comment.created_at,
      comment,
    })),
    ...detail.reviews
      .filter((review) => review.state !== "commented" || review.body.trim())
      .map((review): TimelineItem => ({ kind: "review", at: review.submitted_at, review })),
    ...detail.threads.map((thread): TimelineItem => ({
      kind: "thread",
      at: thread.comments.at(-1)?.created_at ?? "",
      thread,
    })),
  ];

  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
