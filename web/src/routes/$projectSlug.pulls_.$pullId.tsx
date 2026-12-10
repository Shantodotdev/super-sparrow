import { useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { FileDiff } from "../components/pr-review/file-diff";
import { FileFinder } from "../components/pr-review/file-finder";
import { FileTree } from "../components/pr-review/file-tree";
import { ChecksTab } from "../components/pr-review/checks-tab";
import { CommitsTab } from "../components/pr-review/commits-tab";
import { Conversation } from "../components/pr-review/conversation";
import { usePresence } from "../hooks/use-presence";
import { IssuePanel } from "../components/pr-review/issue-panel";
import { MaterialIcon } from "../components/pr-review/material-icon";
import { ResizeHandle } from "../components/pr-review/resize-handle";
import { ViewedMark } from "../components/pr-review/viewed-mark";
import { ReviewHeader, ReviewToolbar } from "../components/pr-review/review-header";
import { useGitHubWrites, useWriteAccess } from "../components/pr-review/use-github-writes";
import { useShortcutKeys } from "../components/shortcuts";
import { FileTreeSkeleton, PullRequestSkeleton, Spinner } from "../components/skeleton";
import { useProject } from "../hooks/use-project";
import { formatCount, webUrl } from "../lib/format";
import type { PullRequestFile } from "../lib/pr-diff";
import { fileViewedStatus, sortFilesLikeTree } from "../lib/pr-file-utils";
import {
  createReviewStore,
  setDiffMode,
  setTreeWidth,
  toggleWrapLines,
  useReviewStore,
} from "../lib/pr-review-store";
import { findingsByThread, summarizeChecks, threadsByPath } from "../lib/pull-request-review";
import { useMediaQuery } from "../lib/use-media-query";
import type { Finding } from "../lib/types";
import { issueFindingsQuery } from "../queries/issue-resources";
import { meQuery } from "../queries/project";
import {
  pullRequestCommitsQuery,
  pullRequestFilesQuery,
  pullRequestReviewQuery,
  useSetFilesViewed,
} from "../queries/pull-request-review";

type ReviewSearch = {
  file?: string;
  view?: "conversation" | "commits" | "checks";
  check?: number;
  /** The commit whose diff the Commits tab shows, and the file of it that is selected. */
  commit?: string;
  commitFile?: string;
};

const views = new Set(["conversation", "commits", "checks"]);

export const Route = createFileRoute("/$projectSlug/pulls_/$pullId")({
  staticData: { section: "pulls" },
  validateSearch: (search: Record<string, unknown>): ReviewSearch => ({
    ...(typeof search.file === "string" && search.file ? { file: search.file } : {}),
    ...(typeof search.view === "string" && views.has(search.view)
      ? { view: search.view as ReviewSearch["view"] }
      : {}),
    ...(Number.isInteger(Number(search.check)) && Number(search.check) > 0
      ? { check: Number(search.check) }
      : {}),
    ...(typeof search.commit === "string" && /^[0-9a-f]{40}$/.test(search.commit)
      ? { commit: search.commit }
      : {}),
    ...(typeof search.commitFile === "string" && search.commitFile
      ? { commitFile: search.commitFile }
      : {}),
  }),
  component: PullRequestReviewPage,
});

const checkDot = {
  success: "bg-[#2ee68a]",
  failure: "bg-[#ff6b78]",
  pending: "bg-[#f2c464]",
} as const;

const countClass =
  "rounded-full bg-[#1d222b] px-1.5 py-px text-[12px] leading-4 font-medium text-[#b6c2d3]";

const tabClass =
  "relative inline-flex items-center gap-1.5 border-0 bg-transparent px-1 py-3.5 text-[14px] text-[#9eabbd] hover:text-[#e4eaf4] aria-selected:text-[#f5f6fa] aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:h-[2px] aria-selected:after:rounded-t aria-selected:after:bg-[#426fff] aria-selected:after:content-['']";

/**
 * Reviews one pull request in the app: its changed files as a tree beside the selected file's
 * diff, or its conversation, with GitHub threads, agent findings, and the linked issue's plan.
 */
function PullRequestReviewPage() {
  const project = useProject();
  const { pullId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const pullID = Number(pullId);

  const review = useQuery(pullRequestReviewQuery(project.key, pullID));
  const headSHA = review.data?.detail.head_sha ?? "";
  const files = useQuery({
    ...pullRequestFilesQuery(project.key, pullID, headSHA),
    enabled: headSHA !== "",
  });
  const commits = useQuery({
    ...pullRequestCommitsQuery(project.key, pullID, headSHA),
    enabled: headSHA !== "",
  });
  const pull = review.data?.pull_request;
  const findings = useQuery({
    ...issueFindingsQuery(pull?.issue_key ?? ""),
    enabled: !!pull?.issue_key,
  });
  const me = useQuery(meQuery);

  const store = useMemo(() => createReviewStore(String(pullID)), [pullID]);
  const hideViewed = useReviewStore(store, (state) => state.hideViewed);
  const treeWidth = useReviewStore(store, (state) => state.treeWidth);
  const treeRef = useRef<HTMLElement>(null);
  const [fitWidth, setFitWidth] = useState<number | null>(null);
  const access = useWriteAccess();
  const writes = useGitHubWrites(project.key, pullID, pull?.repository ?? "", pull?.number ?? 0);
  const setViewed = useSetFilesViewed(project.key, pullID);
  const [finderOpen, setFinderOpen] = useState(false);
  // The tree and the issue panel follow the window's width until the person toggles them.
  const docksIssuePanel = useMediaQuery("(min-width: 1440px)");
  const fitsTree = useMediaQuery("(min-width: 900px)");
  const [issuePanelChoice, setIssuePanelChoice] = useState<boolean | null>(null);
  const [treeChoice, setTreeChoice] = useState<boolean | null>(null);
  const issuePanelOpen = issuePanelChoice ?? docksIssuePanel;
  const issuePanel = usePresence(issuePanelOpen, 210);
  const treeOpen = treeChoice ?? fitsTree;

  const sorted = useMemo(() => sortFilesLikeTree(files.data?.files ?? []), [files.data]);
  const viewedByPath = useMemo(
    () => new Map((review.data?.viewed_files ?? []).map((file) => [file.path, file])),
    [review.data?.viewed_files],
  );
  const threadMap = useMemo(
    () => threadsByPath(review.data?.detail.threads ?? []),
    [review.data?.detail.threads],
  );
  const threadCounts = useMemo(
    () =>
      new Map(
        [...threadMap].map(([path, threads]) => [
          path,
          threads.filter((thread) => !thread.is_resolved).length,
        ]),
      ),
    [threadMap],
  );
  const findingsByPath = useMemo(() => {
    const map = new Map<string, Finding[]>();
    for (const finding of findings.data ?? []) {
      if (!finding.file_path || (finding.status !== "open" && finding.status !== "fix")) continue;
      const list = map.get(finding.file_path);
      if (list) list.push(finding);
      else map.set(finding.file_path, [finding]);
    }
    return map;
  }, [findings.data]);
  // A finding filed from a thread shows on its thread, not as a second note beside it.
  const filed = useMemo(
    () => findingsByThread(review.data?.detail.threads ?? [], findings.data ?? []),
    [review.data?.detail.threads, findings.data],
  );
  const noteFindings = useMemo(() => {
    const filedIDs = new Set([...filed.values()].map((finding) => finding.id));
    return new Map(
      [...findingsByPath].map(([path, list]) => [
        path,
        list.filter((finding) => !filedIDs.has(finding.id)),
      ]),
    );
  }, [findingsByPath, filed]);
  const findingCounts = useMemo(
    () => new Map([...findingsByPath].map(([path, list]) => [path, list.length])),
    [findingsByPath],
  );

  const navigable = sorted.filter(
    (file) =>
      !hideViewed || fileViewedStatus(file, viewedByPath) !== "viewed" || file.path === search.file,
  );
  const selected = sorted.find((file) => file.path === search.file) ?? navigable[0] ?? sorted[0];
  const selectedIndex = selected ? navigable.findIndex((file) => file.path === selected.path) : -1;
  const conversation = search.view === "conversation";
  const checksView = search.view === "checks";
  const commitsView = search.view === "commits";
  const filesView = !search.view;
  const canMarkViewed = me.data?.kind === "human";

  const select = (path: string) => void navigate({ search: { file: path }, replace: true });
  const step = (by: 1 | -1) => {
    const next = navigable[selectedIndex + by];
    if (next) select(next.path);
  };
  const markViewed = (list: PullRequestFile[], viewed: boolean) =>
    setViewed.mutate({
      files: list.map((file) => ({ path: file.path, file_sha: file.sha })),
      viewed,
    });

  useShortcutKeys({
    prFilesTab: () => {
      if (!filesView) void navigate({ search: { file: search.file } });
    },
    prConversationTab: () => {
      if (!conversation) void navigate({ search: { file: search.file, view: "conversation" } });
    },
    prChecksTab: () => {
      if (!checksView) void navigate({ search: { file: search.file, view: "checks" } });
    },
    prOpenGitHub: () => {
      const url = webUrl(pull?.url ?? "");
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    },
  });
  useShortcutKeys(
    !filesView
      ? {}
      : {
          prToggleTree: () => setTreeChoice(!treeOpen),
          prToggleIssue: () => setIssuePanelChoice(!issuePanelOpen),
          prToggleWrap: () => toggleWrapLines(store),
          prNextFile: () => step(1),
          prPreviousFile: () => step(-1),
          prToggleSplit: () =>
            setDiffMode(store, store.getState().diffMode === "split" ? "unified" : "split"),
          prFileFinder: () => setFinderOpen(true),
          prToggleViewed: () => {
            if (!selected || !canMarkViewed) return;
            const viewed = fileViewedStatus(selected, viewedByPath) === "viewed";
            markViewed([selected], !viewed);
            if (viewed) return;
            const nextUnviewed = [
              ...navigable.slice(selectedIndex + 1),
              ...navigable.slice(0, selectedIndex),
            ].find((file) => fileViewedStatus(file, viewedByPath) !== "viewed");
            if (nextUnviewed) select(nextUnviewed.path);
          },
        },
    ["prNextFile", "prPreviousFile"],
  );

  if (review.isPending) return <PullRequestSkeleton conversation={!filesView} />;
  if (review.error) {
    return (
      <div className="pr-review p-8 text-[14px] text-[#f2a9ae]" role="alert">
        {review.error.message}
      </div>
    );
  }
  const data = review.data;
  const checkSummary = summarizeChecks(data.detail.checks);
  const linkedIssue = data.pull_request.issue_key
    ? { issueKey: data.pull_request.issue_key, pullNumber: data.pull_request.number, filed }
    : undefined;

  return (
    <div className="pr-review flex min-h-0 flex-1 flex-col bg-[#08090b]">
      <ReviewHeader
        review={data}
        projectSlug={project.slug}
        writes={writes}
        access={access}
        filesCount={files.data?.files.length ?? data.pull_request.changed_files}
      />

      <div className="flex shrink-0 flex-wrap items-stretch gap-x-4 border-b border-[#1d2128] px-6">
        <div role="tablist" aria-label="Pull request views" className="flex items-stretch gap-6">
          <button
            type="button"
            role="tab"
            aria-selected={filesView}
            className={tabClass}
            onClick={() => void navigate({ search: { file: search.file } })}
          >
            Files <span className={countClass}>{sorted.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={conversation}
            className={tabClass}
            onClick={() => void navigate({ search: { file: search.file, view: "conversation" } })}
          >
            Conversation
            <span className={countClass}>
              {data.detail.comments.length + data.detail.threads.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={commitsView}
            className={tabClass}
            onClick={() => void navigate({ search: { file: search.file, view: "commits" } })}
          >
            Commits
            {commits.data && (
              <span className={countClass}>{formatCount(commits.data.commits.length)}</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={checksView}
            className={tabClass}
            onClick={() => void navigate({ search: { file: search.file, view: "checks" } })}
          >
            {checkSummary !== "none" && (
              <span
                aria-hidden="true"
                className={`inline-block size-2 shrink-0 rounded-full ${checkDot[checkSummary]}`}
              />
            )}
            Checks <span className={countClass}>{data.detail.checks.length}</span>
          </button>
        </div>
        {filesView && (
          <ReviewToolbar
            store={store}
            hasIssue={!!data.pull_request.issue_key}
            issuePanelOpen={issuePanelOpen}
            onToggleIssuePanel={() => setIssuePanelChoice(!issuePanelOpen)}
            treeOpen={treeOpen}
            onToggleTree={() => setTreeChoice(!treeOpen)}
            onOpenFinder={() => setFinderOpen(true)}
          />
        )}
      </div>

      {conversation ? (
        <Conversation
          store={store}
          review={data}
          writes={writes}
          access={access}
          onOpenFile={(path) => void navigate({ search: { file: path } })}
        />
      ) : commitsView ? (
        <CommitsTab
          review={data}
          projectKey={project.key}
          pullID={pullID}
          selectedSHA={search.commit}
          selectedPath={search.commitFile}
          onSelect={(commit) =>
            void navigate({ search: { file: search.file, view: "commits", commit } })
          }
          onSelectPath={(commitFile) =>
            void navigate({
              search: { file: search.file, view: "commits", commit: search.commit, commitFile },
              replace: true,
            })
          }
          writes={writes}
        />
      ) : checksView ? (
        <ChecksTab
          review={data}
          projectKey={project.key}
          pullID={pullID}
          selectedID={search.check}
          onSelect={(check) =>
            void navigate({ search: { file: search.file, view: "checks", check }, replace: true })
          }
          onOpenFile={(path) => void navigate({ search: { file: path } })}
        />
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <aside
            ref={treeRef}
            hidden={!treeOpen}
            style={
              treeWidth || fitWidth ? { width: treeWidth ?? fitWidth ?? undefined } : undefined
            }
            className="relative flex w-[320px] shrink-0 flex-col border-r border-[#1d2128] bg-[#0d0f12] max-[1600px]:w-[285px] max-[1100px]:w-[250px]"
          >
            {treeOpen && (
              <ResizeHandle
                pane={treeRef}
                width={treeWidth}
                min={220}
                max={720}
                rest={420}
                label="Resize the file tree"
                title="Drag to resize. Double-click to fit the file names."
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
                viewedByPath={viewedByPath}
                threadCounts={threadCounts}
                findingCounts={findingCounts}
                hideViewed={hideViewed}
                onSelect={select}
                onToggleViewed={markViewed}
                canMarkViewed={canMarkViewed}
                onFitWidth={setFitWidth}
              />
            )}
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            {selected ? (
              <>
                <FileHeader
                  file={selected}
                  viewed={fileViewedStatus(selected, viewedByPath)}
                  canMarkViewed={canMarkViewed}
                  onToggleViewed={(viewed) => markViewed([selected], viewed)}
                  onCommentOnFile={() =>
                    store.setState((state) => ({
                      ...state,
                      composer: {
                        path: selected.path,
                        line: null,
                        startLine: null,
                        side: null,
                        subjectType: "file",
                      },
                    }))
                  }
                />
                <FileDiff
                  key={selected.path}
                  projectKey={project.key}
                  pullID={pullID}
                  file={selected}
                  neighbours={[navigable[selectedIndex + 1], navigable[selectedIndex - 1]].filter(
                    (file): file is PullRequestFile => !!file,
                  )}
                  headSHA={headSHA}
                  mergeBaseSHA={files.data?.merge_base_sha || data.detail.merge_base_sha}
                  threads={threadMap.get(selected.path) ?? []}
                  findings={noteFindings.get(selected.path) ?? []}
                  viewed={viewedByPath.get(selected.path)}
                  store={store}
                  writes={writes}
                  access={access}
                  active={!finderOpen}
                  linkedIssue={linkedIssue}
                />
              </>
            ) : files.isPending ? (
              <Spinner label="Loading diff" />
            ) : (
              files.data && <p className="m-6 text-[14px] text-[#a7b3c5]">No changed files.</p>
            )}
          </main>

          {issuePanel.present && data.pull_request.issue_key && (
            <IssuePanel
              issueKey={data.pull_request.issue_key}
              projectSlug={project.slug}
              overlay={!docksIssuePanel}
              closing={issuePanel.closing}
              onClose={() => setIssuePanelChoice(false)}
              onOpenFile={(path) => {
                if (sorted.some((file) => file.path === path)) select(path);
              }}
            />
          )}
        </div>
      )}

      <FileFinder
        open={finderOpen}
        onClose={() => setFinderOpen(false)}
        files={sorted}
        viewedByPath={viewedByPath}
        threadCounts={threadCounts}
        onSelect={select}
      />
    </div>
  );
}

/** The selected file's path, status, size, and its Viewed and "Comment on file" controls. */
function FileHeader({
  file,
  viewed,
  canMarkViewed,
  onToggleViewed,
  onCommentOnFile,
}: {
  file: PullRequestFile;
  viewed: "unviewed" | "viewed" | "changed";
  canMarkViewed: boolean;
  onToggleViewed: (viewed: boolean) => void;
  onCommentOnFile: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[#1d2128] bg-[#0d0f12] px-4 py-2">
      <MaterialIcon path={file.path} />
      <h2 className="m-0 min-w-0 flex-1 truncate font-mono text-[14px] font-normal text-[#e3e9f2]">
        {file.previous_path && file.previous_path !== file.path ? (
          <>
            <span className="text-[#9aa6b8]">{file.previous_path} → </span>
            {file.path}
          </>
        ) : (
          file.path
        )}
      </h2>
      <span className="text-[13.5px]">
        <span className="font-semibold text-[#2ee68a]">+{formatCount(file.additions)}</span>{" "}
        <span className="font-semibold text-[#ff5c6a]">−{formatCount(file.deletions)}</span>
      </span>
      <button
        type="button"
        className="rounded-full border border-[#2a2f39] bg-transparent px-3.5 py-1 text-[13.5px] font-medium text-[#b6c2d3] hover:bg-[#171a20] hover:text-white"
        onClick={onCommentOnFile}
      >
        Comment on file
      </button>
      {canMarkViewed && (
        <button
          type="button"
          role="checkbox"
          aria-checked={viewed === "viewed"}
          title="Mark viewed (V)"
          onClick={() => onToggleViewed(viewed !== "viewed")}
          className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-[13.5px] font-medium ${
            viewed === "viewed"
              ? "border-[#1f6b45] bg-[#10281d] text-[#4ee39a]"
              : viewed === "changed"
                ? "border-[#6b5219] bg-[#241d0c] text-[#f2c464]"
                : "border-[#2a2f39] bg-transparent text-[#b6c2d3] hover:border-[#1f6b45] hover:text-white"
          }`}
        >
          <ViewedMark checked={viewed === "viewed"} />
          {viewed === "changed" ? "Changed since viewed" : "Viewed"}
        </button>
      )}
    </div>
  );
}
