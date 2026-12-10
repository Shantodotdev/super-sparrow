import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiWrite } from "../lib/api";
import type { ViewedFile } from "../lib/pr-diff";
import type {
  CheckJob,
  CheckLog,
  FileContent,
  PullRequestCheck,
  PullRequestCommits,
  PullRequestFiles,
  PullRequestReview,
} from "../lib/pull-request-review";

const base = (projectKey: string, pullID: number) =>
  `/api/projects/${encodeURIComponent(projectKey)}/pull-requests/${pullID}`;

/**
 * One pull request with its GitHub discussion, checks, merge state, and the person's viewed
 * files. Keyed by pull request id after the resource name so live events can refresh it.
 */
export const pullRequestReviewQuery = (projectKey: string, pullID: number) =>
  queryOptions({
    queryKey: ["pull-request", pullID, projectKey],
    queryFn: () => apiGet<PullRequestReview>(base(projectKey, pullID)),
  });

/** The changed files at one head commit. A commit's diff never changes, so it is never stale. */
export const pullRequestFilesQuery = (projectKey: string, pullID: number, headSHA: string) =>
  queryOptions({
    queryKey: ["pull-request-files", pullID, headSHA, projectKey],
    queryFn: () => apiGet<PullRequestFiles>(`${base(projectKey, pullID)}/files`),
    staleTime: Infinity,
  });

/** The pull request's commits at one head, oldest first; fixed for that head, so never stale. */
export const pullRequestCommitsQuery = (projectKey: string, pullID: number, headSHA: string) =>
  queryOptions({
    queryKey: ["pull-request-commits", pullID, headSHA, projectKey],
    queryFn: () => apiGet<PullRequestCommits>(`${base(projectKey, pullID)}/commits`),
    staleTime: Infinity,
  });

/** The files one commit changes against its first parent. A commit never changes. */
export const pullRequestCommitFilesQuery = (projectKey: string, pullID: number, sha: string) =>
  queryOptions({
    queryKey: ["pull-request-commit-files", pullID, sha, projectKey],
    queryFn: () =>
      apiGet<PullRequestFiles>(
        `${base(projectKey, pullID)}/commits/${encodeURIComponent(sha)}/files`,
      ),
    staleTime: Infinity,
  });

/** One file's text at a commit, for expanding context and rebuilding diffs. */
export const pullRequestFileContentQuery = (
  projectKey: string,
  pullID: number,
  ref: string,
  path: string,
) =>
  queryOptions({
    queryKey: ["pull-request-file", pullID, ref, path, projectKey],
    queryFn: () =>
      apiGet<FileContent>(
        `${base(projectKey, pullID)}/file-content?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`,
      ),
    staleTime: Infinity,
  });

/** Fetches a file's text through the query cache, so repeated reads share one request. */
export function fetchFileContent(
  client: ReturnType<typeof useQueryClient>,
  projectKey: string,
  pullID: number,
  ref: string,
  path: string,
): Promise<FileContent> {
  return client.fetchQuery(pullRequestFileContentQuery(projectKey, pullID, ref, path));
}

/** The pull request's checks read from GitHub now, for following a run that is going. */
export const pullRequestChecksQuery = (projectKey: string, pullID: number) =>
  queryOptions({
    queryKey: ["pull-request-checks", pullID, projectKey],
    queryFn: () => apiGet<{ checks: PullRequestCheck[] }>(`${base(projectKey, pullID)}/checks`),
  });

/** One check run with its job's steps and annotations. */
export const checkJobQuery = (projectKey: string, pullID: number, checkID: number) =>
  queryOptions({
    queryKey: ["pull-request-check", pullID, checkID, projectKey],
    queryFn: () => apiGet<CheckJob>(`${base(projectKey, pullID)}/checks/${checkID}`),
  });

/** The text log of one check run's job, as far as GitHub has it. */
export const checkLogQuery = (projectKey: string, pullID: number, checkID: number) =>
  queryOptions({
    queryKey: ["pull-request-check-log", pullID, checkID, projectKey],
    queryFn: () => apiGet<CheckLog>(`${base(projectKey, pullID)}/checks/${checkID}/log`),
  });

/** Marks files viewed or not viewed for the signed-in person, updating the cache optimistically. */
export function useSetFilesViewed(projectKey: string, pullID: number) {
  const client = useQueryClient();
  const key = pullRequestReviewQuery(projectKey, pullID).queryKey;

  return useMutation({
    mutationFn: (input: { files: { path: string; file_sha: string }[]; viewed: boolean }) =>
      apiWrite<{ viewed_files: ViewedFile[] }>(
        `${base(projectKey, pullID)}/viewed-files`,
        "PUT",
        input,
      ),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<PullRequestReview>(key);
      if (previous) {
        const paths = new Set(input.files.map((file) => file.path));
        const kept = previous.viewed_files.filter((file) => !paths.has(file.path));
        const added = input.viewed
          ? input.files.map((file) => ({
              path: file.path,
              file_sha: file.file_sha,
              head_sha: previous.detail.head_sha,
              viewed_at: new Date().toISOString(),
            }))
          : [];
        client.setQueryData<PullRequestReview>(key, {
          ...previous,
          viewed_files: [...kept, ...added],
        });
      }
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(key, context.previous);
    },
    onSuccess: (result) => {
      client.setQueryData<PullRequestReview>(key, (current) =>
        current ? { ...current, viewed_files: result.viewed_files } : current,
      );
    },
  });
}

/** Asks the server to re-read the pull request from GitHub, used right after a write. */
export function useRefreshPullRequest(projectKey: string, pullID: number) {
  const client = useQueryClient();

  return useMutation({
    mutationFn: () => apiWrite<PullRequestReview>(`${base(projectKey, pullID)}/refresh`, "POST"),
    onSuccess: (review) => {
      client.setQueryData(pullRequestReviewQuery(projectKey, pullID).queryKey, review);
    },
  });
}
