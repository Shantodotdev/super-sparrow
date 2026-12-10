import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, GitCommitHorizontal } from "lucide-react";
import { formatCount, formatDate, formatRelative } from "../../lib/format";
import type { PullRequestFile } from "../../lib/pr-diff";
import { sortFilesLikeTree } from "../../lib/pr-file-utils";
import {
  createReviewStore,
  setDiffMode,
  setTreeWidth,
  toggleWrapLines,
  useReviewStore,
} from "../../lib/pr-review-store";
import type { PullRequestCommit, PullRequestReview } from "../../lib/pull-request-review";
import { useMediaQuery } from "../../lib/use-media-query";
import {
  pullRequestCommitFilesQuery,
  pullRequestCommitsQuery,
} from "../../queries/pull-request-review";
import { useShortcutKeys } from "../shortcuts";
import { FileTreeSkeleton, Spinner } from "../skeleton";
import { FileDiff } from "./file-diff";
import { FileFinder } from "./file-finder";
import { FileTree } from "./file-tree";
import { GitHubAvatar } from "./github-author";
import { MaterialIcon } from "./material-icon";
import { ResizeHandle } from "./resize-handle";
import { ReviewToolbar } from "./review-header";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const noViewed = new Map();
const noCounts = new Map<string, number>();

// A commit's diff is not the pull request's diff, so GitHub's line comments would land on the
// wrong lines; comments are written on the Files tab.
const readOnly: WriteAccess = {
  ready: false,
  reason: "Comment on the Files tab; a single commit's diff takes no comments.",
};

/** The first line of a commit message. */
function headline(message: string): string {
  return message.split("\n", 1)[0] ?? "";
}

/** A commit message's lines after the first, without the blank line between them. */
function description(message: string): string {
  return message.slice(headline(message).length).trim();
}

/** The person a commit names: its linked GitHub account, or the name in the commit. */
function commitAuthor(commit: PullRequestCommit): { name: string; avatar: string } {
  return {
    name: commit.author?.login ?? commit.author_name,
    avatar: commit.author?.avatar_url ?? "",
  };
}

/**
 * The pull request's commits as GitHub's Commits tab shows them, grouped by the day they were
 * committed, or one commit's own diff when one is selected.
 */
export function CommitsTab({
  review,
  projectKey,
  pullID,
  selectedSHA,
  selectedPath,
  onSelect,
  onSelectPath,
  writes,
}: {
  review: PullRequestReview;
  projectKey: string;
  pullID: number;
  selectedSHA: string | undefined;
  selectedPath: string | undefined;
  onSelect: (sha: string | undefined) => void;
  onSelectPath: (path: string) => void;
  writes: GitHubWrites;
}) {
  const commits = useQuery(pullRequestCommitsQuery(projectKey, pullID, review.detail.head_sha));

  if (commits.isPending) return <Spinner label="Loading commits" />;
  if (commits.error) {
    return (
      <p role="alert" className="m-6 text-[14px] text-[#f2a9ae]">
        {commits.error.message}
      </p>
    );
  }

  const list = commits.data.commits;
  const index = selectedSHA ? list.findIndex((commit) => commit.sha === selectedSHA) : -1;
  if (index >= 0) {
    return (
      <CommitDiff
        key={list[index]!.sha}
        projectKey={projectKey}
        pullID={pullID}
        commit={list[index]!}
        position={{ index, total: list.length }}
        previous={list[index - 1]}
        next={list[index + 1]}
        selectedPath={selectedPath}
        onSelect={onSelect}
        onSelectPath={onSelectPath}
        writes={writes}
      />
    );
  }

  return (
    <CommitList
      commits={list}
      truncated={commits.data.truncated}
      missing={!!selectedSHA}
      onSelect={onSelect}
    />
  );
}

/** Every commit, newest day first like GitHub, each a row that opens its diff. */
function CommitList({
  commits,
  truncated,
  missing,
  onSelect,
}: {
  commits: PullRequestCommit[];
  truncated: boolean;
  missing: boolean;
  onSelect: (sha: string) => void;
}) {
  const days = useMemo(() => {
    const groups: { day: string; commits: PullRequestCommit[] }[] = [];
    for (const commit of [...commits].reverse()) {
      const day = formatDate(commit.committed_at);
      const last = groups.at(-1);
      if (last?.day === day) last.commits.push(commit);
      else groups.push({ day, commits: [commit] });
    }
    return groups;
  }, [commits]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-300 px-6 py-6">
        {missing && (
          <p className="m-0 mb-4 rounded-lg border border-[#3a3018] bg-[#1d190e] px-4 py-2 text-[13.5px] text-[#f2c464]">
            That commit is no longer part of this pull request.
          </p>
        )}
        {truncated && (
          <p className="m-0 mb-4 rounded-lg border border-[#3a3018] bg-[#1d190e] px-4 py-2 text-[13.5px] text-[#f2c464]">
            GitHub lists at most 250 commits; the rest are only on GitHub.
          </p>
        )}
        {commits.length === 0 && (
          <p className="m-0 text-[14px] text-[#a7b3c5]">This pull request has no commits.</p>
        )}
        {days.map((group) => (
          <section key={group.day} aria-label={`Commits on ${group.day}`} className="mb-6">
            <h2 className="m-0 mb-2 flex items-center gap-2 text-[13.5px] font-semibold text-[#a7b3c5]">
              <GitCommitHorizontal aria-hidden="true" className="size-4 text-[#7d8899]" />
              Commits on {group.day}
            </h2>
            <ul className="m-0 list-none overflow-hidden rounded-xl border border-[#262c37] p-0">
              {group.commits.map((commit) => (
                <li key={commit.sha} className="border-b border-[#1d2128] last:border-b-0">
                  <CommitRow commit={commit} onSelect={() => onSelect(commit.sha)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function CommitRow({ commit, onSelect }: { commit: PullRequestCommit; onSelect: () => void }) {
  const author = commitAuthor(commit);

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-center gap-4 border-0 bg-[#0f1115] px-4 py-3 text-left hover:bg-[#151920]"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14.5px] font-medium text-[#e9eef6]">
          {headline(commit.message)}
        </span>
        <span className="mt-1 flex items-center gap-2 text-[13px] text-[#93a0b3]">
          <GitHubAvatar name={author.name} url={author.avatar} className="size-5" />
          <span className="font-medium text-[#c3cddb]">{author.name}</span>
          <span title={commit.committed_at}>committed {formatRelative(commit.committed_at)}</span>
        </span>
      </span>
      <code className="shrink-0 rounded-md border border-[#2a2f39] px-2 py-0.5 font-mono text-[12.5px] text-[#b6c2d3]">
        {commit.sha.slice(0, 7)}
      </code>
    </button>
  );
}

/**
 * One commit's message and its changes against its first parent, as a file tree beside the
 * selected file's diff, with buttons to step to the commits before and after it.
 */
function CommitDiff({
  projectKey,
  pullID,
  commit,
  position,
  previous,
  next,
  selectedPath,
  onSelect,
  onSelectPath,
  writes,
}: {
  projectKey: string;
  pullID: number;
  commit: PullRequestCommit;
  position: { index: number; total: number };
  previous: PullRequestCommit | undefined;
  next: PullRequestCommit | undefined;
  selectedPath: string | undefined;
  onSelect: (sha: string | undefined) => void;
  onSelectPath: (path: string) => void;
  writes: GitHubWrites;
}) {
  const files = useQuery(pullRequestCommitFilesQuery(projectKey, pullID, commit.sha));
  // Expanded lines and the line cursor belong to one diff, so each commit has its own store.
  const store = useMemo(() => createReviewStore(`${pullID}@${commit.sha}`), [pullID, commit.sha]);
  const fitsTree = useMediaQuery("(min-width: 900px)");
  const [treeChoice, setTreeChoice] = useState<boolean | null>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  const treeOpen = treeChoice ?? fitsTree;
  const treeWidth = useReviewStore(store, (state) => state.treeWidth);
  const treeRef = useRef<HTMLElement>(null);

  const sorted = useMemo(() => sortFilesLikeTree(files.data?.files ?? []), [files.data]);
  const selected = sorted.find((file) => file.path === selectedPath) ?? sorted[0];
  const selectedIndex = selected ? sorted.indexOf(selected) : -1;
  const author = commitAuthor(commit);
  const body = description(commit.message);
  const additions = sorted.reduce((sum, file) => sum + file.additions, 0);
  const deletions = sorted.reduce((sum, file) => sum + file.deletions, 0);

  useShortcutKeys(
    {
      prToggleTree: () => setTreeChoice(!treeOpen),
      prToggleWrap: () => toggleWrapLines(store),
      prNextFile: () => {
        const file = sorted[selectedIndex + 1];
        if (file) onSelectPath(file.path);
      },
      prPreviousFile: () => {
        const file = sorted[selectedIndex - 1];
        if (file) onSelectPath(file.path);
      },
      prToggleSplit: () =>
        setDiffMode(store, store.getState().diffMode === "split" ? "unified" : "split"),
      prFileFinder: () => setFinderOpen(true),
    },
    ["prNextFile", "prPreviousFile"],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-[#1d2128] px-6 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSelect(undefined)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2f39] bg-transparent px-3 py-1 text-[13px] text-[#b6c2d3] hover:bg-[#171a20] hover:text-white"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            All commits
          </button>
          <span className="ml-auto text-[13px] text-[#93a0b3]">
            Commit {position.index + 1} of {position.total}
          </span>
          <div className="inline-flex gap-[2px] rounded-[12px] border border-[#2a2f39] p-[2px]">
            <button
              type="button"
              disabled={!previous}
              onClick={() => previous && onSelect(previous.sha)}
              className="inline-flex items-center gap-1 rounded-[9px] border-0 bg-transparent px-2.5 py-1 text-[13px] text-[#b6c2d3] hover:text-white disabled:opacity-40 disabled:hover:text-[#b6c2d3]"
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
              Previous
            </button>
            <button
              type="button"
              disabled={!next}
              onClick={() => next && onSelect(next.sha)}
              className="inline-flex items-center gap-1 rounded-[9px] border-0 bg-transparent px-2.5 py-1 text-[13px] text-[#b6c2d3] hover:text-white disabled:opacity-40 disabled:hover:text-[#b6c2d3]"
            >
              Next
              <ChevronRight aria-hidden="true" className="size-4" />
            </button>
          </div>
        </div>

        <h2 className="m-0 mt-3 text-[16px] leading-6 font-semibold wrap-break-word text-white">
          {headline(commit.message)}
        </h2>
        {body && (
          <pre className="m-0 mt-1.5 max-h-40 overflow-y-auto font-sans text-[13.5px] leading-5 whitespace-pre-wrap text-[#a7b3c5]">
            {body}
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="m-0 flex items-center gap-2 py-2.5 text-[13px] text-[#93a0b3]">
            <GitHubAvatar name={author.name} url={author.avatar} className="size-5" />
            <span className="font-medium text-[#c3cddb]">{author.name}</span>
            <span title={commit.committed_at}>committed {formatRelative(commit.committed_at)}</span>
            <code className="rounded-md border border-[#2a2f39] px-2 py-0.5 font-mono text-[12.5px] text-[#b6c2d3]">
              {commit.sha.slice(0, 7)}
            </code>
            {files.data && (
              <span>
                {formatCount(sorted.length)} {sorted.length === 1 ? "file" : "files"}{" "}
                <span className="font-semibold text-[#2ee68a]">+{formatCount(additions)}</span>{" "}
                <span className="font-semibold text-[#ff5c6a]">−{formatCount(deletions)}</span>
              </span>
            )}
          </p>
          <ReviewToolbar
            store={store}
            hasIssue={false}
            issuePanelOpen={false}
            onToggleIssuePanel={() => undefined}
            treeOpen={treeOpen}
            onToggleTree={() => setTreeChoice(!treeOpen)}
            onOpenFinder={() => setFinderOpen(true)}
          />
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside
          ref={treeRef}
          hidden={!treeOpen}
          style={treeWidth ? { width: treeWidth } : undefined}
          className="relative flex w-[300px] shrink-0 flex-col border-r border-[#1d2128] bg-[#0d0f12] max-[1100px]:w-[250px]"
        >
          {treeOpen && (
            <ResizeHandle
              pane={treeRef}
              width={treeWidth}
              min={220}
              max={720}
              rest={420}
              label="Resize the file tree"
              title="Drag to resize. Double-click to reset."
              onResize={(width, persist) => setTreeWidth(store, width, persist)}
            />
          )}
          {files.isPending && <FileTreeSkeleton />}
          {files.error && (
            <p role="alert" className="m-3 text-[14px] text-[#f2a9ae]">
              {files.error.message}
            </p>
          )}
          {files.data?.truncated && (
            <p className="m-0 border-b border-[#3a3018] bg-[#1d190e] px-3 py-2 text-[13.5px] text-[#f2c464]">
              GitHub lists at most 3,000 files; the rest are only on GitHub.
            </p>
          )}
          {files.data && (
            <FileTree
              files={sorted}
              selectedPath={selected?.path ?? null}
              viewedByPath={noViewed}
              threadCounts={noCounts}
              findingCounts={noCounts}
              hideViewed={false}
              onSelect={onSelectPath}
              onToggleViewed={() => undefined}
              canMarkViewed={false}
            />
          )}
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {selected && files.data ? (
            <>
              <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[#1d2128] bg-[#0d0f12] px-4 py-2">
                <MaterialIcon path={selected.path} />
                <h3 className="m-0 min-w-0 flex-1 truncate font-mono text-[14px] font-normal text-[#e3e9f2]">
                  {selected.previous_path && selected.previous_path !== selected.path ? (
                    <>
                      <span className="text-[#9aa6b8]">{selected.previous_path} → </span>
                      {selected.path}
                    </>
                  ) : (
                    selected.path
                  )}
                </h3>
                <span className="text-[13.5px]">
                  <span className="font-semibold text-[#2ee68a]">
                    +{formatCount(selected.additions)}
                  </span>{" "}
                  <span className="font-semibold text-[#ff5c6a]">
                    −{formatCount(selected.deletions)}
                  </span>
                </span>
              </div>
              <FileDiff
                key={selected.path}
                projectKey={projectKey}
                pullID={pullID}
                file={selected}
                neighbours={[sorted[selectedIndex + 1], sorted[selectedIndex - 1]].filter(
                  (file): file is PullRequestFile => !!file,
                )}
                headSHA={files.data.head_sha}
                mergeBaseSHA={files.data.merge_base_sha}
                threads={[]}
                findings={[]}
                viewed={undefined}
                store={store}
                writes={writes}
                access={readOnly}
                active={!finderOpen}
              />
            </>
          ) : files.isPending ? (
            <Spinner label="Loading diff" />
          ) : (
            files.data && <p className="m-6 text-[14px] text-[#a7b3c5]">No changed files.</p>
          )}
        </main>
      </div>

      <FileFinder
        open={finderOpen}
        onClose={() => setFinderOpen(false)}
        files={sorted}
        viewedByPath={noViewed}
        threadCounts={noCounts}
        onSelect={onSelectPath}
      />
    </div>
  );
}
