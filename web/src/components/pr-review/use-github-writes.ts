import { useMutation, useQuery } from "@tanstack/react-query";
import {
  deleteComment,
  editComment,
  ghStatus,
  isCancelled,
  mergePullRequest,
  postComment,
  postLineComment,
  replyToComment,
  setPullRequestState,
  setThreadResolved,
  type CommentKind,
  type LineCommentTarget,
  type MergeMethod,
} from "../../lib/gh-cli";
import { isDesktop } from "../../lib/desktop";
import { githubAccountsQuery } from "../../queries/github";
import { meQuery } from "../../queries/project";
import { useRefreshPullRequest } from "../../queries/pull-request-review";
import { useToast } from "../toast";

/** Whether `gh` can post for the signed-in person, and why not when it cannot. */
export type WriteAccess = { ready: true; login: string } | { ready: false; reason: string };

/** The desktop `gh` sign-in, checked once a minute so signing in elsewhere is noticed. */
const ghStatusQuery = {
  queryKey: ["gh-status"],
  queryFn: ghStatus,
  staleTime: 60_000,
  retry: false,
} as const;

/**
 * Decides whether this person can post to GitHub from here: the desktop app must find `gh`
 * signed in as the GitHub account linked to them, so nobody posts under someone else's name.
 */
export function useWriteAccess(): WriteAccess {
  const desktop = isDesktop();
  const status = useQuery({ ...ghStatusQuery, enabled: desktop });
  const me = useQuery(meQuery);
  const accounts = useQuery(githubAccountsQuery);

  if (!desktop) return { ready: false, reason: "Open the desktop app to post on GitHub." };
  if (status.isPending) return { ready: false, reason: "Checking the GitHub CLI…" };
  if (status.error) return { ready: false, reason: status.error.message };
  const gh = status.data;
  if (!gh.available) return { ready: false, reason: "Install the GitHub CLI (gh) to post." };
  if (!gh.authenticated || !gh.login) {
    return { ready: false, reason: "Sign in to the GitHub CLI with `gh auth login` to post." };
  }

  const linked = accounts.data?.find((account) => account.person_id === me.data?.id)?.login;
  if (!linked) {
    return {
      ready: false,
      reason: "Link your GitHub account in Settings → GitHub before posting.",
    };
  }
  if (linked.toLowerCase() !== gh.login.toLowerCase()) {
    return {
      ready: false,
      reason: `gh is signed in as @${gh.login}, but your linked account is @${linked}.`,
    };
  }
  return { ready: true, login: gh.login };
}

/**
 * The GitHub writes of one pull request. Each runs through the desktop `gh` CLI, then refreshes
 * the pull request from GitHub so the change shows without waiting for the webhook.
 */
export function useGitHubWrites(projectKey: string, pullID: number, repo: string, number: number) {
  const refresh = useRefreshPullRequest(projectKey, pullID);
  const after = () => refresh.mutate();

  return {
    comment: useWrite(after, (body: string) => postComment({ repo, prNumber: number, body })),
    lineComment: useWrite(
      after,
      (input: { commitId: string; path: string; body: string } & LineCommentTarget) =>
        postLineComment({ repo, prNumber: number, ...input }),
    ),
    reply: useWrite(after, (input: { commentId: number; body: string }) =>
      replyToComment({ repo, prNumber: number, ...input }),
    ),
    edit: useWrite(after, (input: { commentId: number; kind: CommentKind; body: string }) =>
      editComment({ repo, ...input }),
    ),
    remove: useWrite(
      after,
      (input: { commentId: number; kind: CommentKind }) => deleteComment({ repo, ...input }),
      "Comment deleted",
    ),
    resolve: useWrite(after, (input: { threadId: string; resolved: boolean }) =>
      setThreadResolved(input),
    ),
    merge: useWrite(
      after,
      (input: { sha: string; mergeMethod: MergeMethod }) =>
        mergePullRequest({ repo, prNumber: number, ...input }),
      "Pull request merged",
    ),
    setState: useWrite(after, (state: "open" | "closed") =>
      setPullRequestState({ repo, prNumber: number, state }),
    ),
  };
}

/** One GitHub write: reports failures (but not a cancelled confirmation) and refreshes after. */
function useWrite<Input>(
  after: () => void,
  run: (input: Input) => Promise<unknown>,
  done?: string,
) {
  const { notify } = useToast();

  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      if (done) notify(done);
      after();
    },
    onError: (error) => {
      if (!isCancelled(error)) notify(error.message);
    },
  });
}

export type GitHubWrites = ReturnType<typeof useGitHubWrites>;
