import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronsDownUp, ChevronsUpDown, MessageSquarePlus } from "lucide-react";
import {
  contextLines,
  skipGaps,
  splitLines,
  type DiffLine,
  type Gap,
  type PullRequestFile,
  type Token,
  type ViewedFile,
} from "../../lib/pr-diff";
import { highlightLines, parseFileDiff, prewarm } from "../../lib/pr-diff-pool";
import { isNoisyFile } from "../../lib/pr-file-utils";
import {
  closeComposer,
  draftKey,
  expandGap,
  openComposer,
  setDraft,
  setFocusedRow,
  clearDraft,
  useReviewStore,
  type Composer,
  type ReviewStore,
} from "../../lib/pr-review-store";
import {
  buildRows,
  changeRowIndexes,
  lineRowIndexes,
  noteRowIndexes,
  rowTarget,
  stepIndex,
  type DiffRow,
} from "../../lib/pr-rows";
import type { ReviewThread } from "../../lib/pull-request-review";
import type { Finding } from "../../lib/types";
import { fetchFileContent } from "../../queries/pull-request-review";
import { useShortcutKeys } from "../shortcuts";
import { Spinner } from "../skeleton";
import { buttonClass, CommentBox } from "./comment-box";
import { FindingNote } from "./finding-note";
import { Thread, type LinkedIssue } from "./thread";
import type { GitHubWrites, WriteAccess } from "./use-github-writes";

const EXPAND_STEP = 20;
const MIN_SPLIT_WIDTH = 780;

const rowHeights: Record<DiffRow["type"], number> = {
  hunk: 34,
  gap: 34,
  line: 22,
  split: 22,
  threads: 160,
  findings: 125,
  composer: 185,
};

type Props = {
  projectKey: string;
  pullID: number;
  file: PullRequestFile;
  /** The file's neighbours in the tree, parsed ahead so moving between files is instant. */
  neighbours: PullRequestFile[];
  headSHA: string;
  mergeBaseSHA: string;
  threads: ReviewThread[];
  findings: Finding[];
  viewed: ViewedFile | undefined;
  store: ReviewStore;
  writes: GitHubWrites;
  access: WriteAccess;
  /** Whether keyboard shortcuts for lines apply, false while another view has the keyboard. */
  active: boolean;
  /** The pull request's linked issue, which threads can be filed on as findings. */
  linkedIssue?: LinkedIssue;
};

/**
 * One file's diff as a virtual list: the changed hunks with expandable context, or the whole file
 * when asked, with GitHub threads, agent findings, and the comment composer, in unified or split
 * layout. Owns the line cursor's shortcuts.
 */
export function FileDiff(props: Props) {
  const { file } = props;

  if (file.binary) {
    return <Notice>Binary file — not shown. Download it from GitHub to inspect it.</Notice>;
  }
  if (file.status === "renamed" && !file.patch && !file.patch_missing) {
    return <Notice>Renamed without changes.</Notice>;
  }
  return <LoadedDiff {...props} />;
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="m-4 flex flex-wrap items-center gap-3 rounded-lg border border-[#262b34] bg-[#101317] px-4 py-3 text-[14px] text-[#a2aec2]">
      {children}
    </div>
  );
}

function LoadedDiff({
  projectKey,
  pullID,
  file,
  neighbours,
  headSHA,
  mergeBaseSHA,
  threads,
  findings,
  viewed,
  store,
  writes,
  access,
  active,
  linkedIssue,
}: Props) {
  const client = useQueryClient();
  const diffMode = useReviewStore(store, (state) => state.diffMode);
  const wrapLines = useReviewStore(store, (state) => state.wrapLines);
  const fullFile = useReviewStore(store, (state) => state.fullFile);
  const expanded = useReviewStore(store, (state) => state.expandedGaps[file.sha]);
  const hideWhitespace = useReviewStore(store, (state) => state.hideWhitespace);
  const composer = useReviewStore(store, (state) => state.composer);
  const focusedRow = useReviewStore(store, (state) => state.focusedRow);
  const [sinceViewed, setSinceViewed] = useState(false);
  const changedSinceViewed =
    !!viewed && viewed.file_sha !== file.sha && viewed.head_sha !== headSHA;
  const showingSinceViewed = sinceViewed && changedSinceViewed;
  const oldPath = file.previous_path ?? file.path;

  const readText = async (ref: string, path: string) => {
    const content = await fetchFileContent(client, projectKey, pullID, ref, path);
    if (content.too_large) throw new Error("This file is too large to show here.");
    if (content.binary) throw new Error("This file is binary.");
    return content.content;
  };

  // GitHub leaves out the patch of very large diffs, and "changes since viewed" compares two
  // heads, so both rebuild the diff from the file's text on each side.
  const diff = useQuery({
    queryKey: [
      "pr-diff",
      pullID,
      file.path,
      file.sha,
      mergeBaseSHA,
      hideWhitespace,
      showingSinceViewed ? viewed!.head_sha : "",
    ],
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    queryFn: async () => {
      if (showingSinceViewed) {
        const [oldText, newText] = await Promise.all([
          readText(viewed!.head_sha, file.path),
          readText(headSHA, file.path),
        ]);
        return parseFileDiff({
          key: `${viewed!.head_sha}..${file.sha}`,
          path: file.path,
          oldText,
          newText,
          ignoreWhitespace: hideWhitespace,
          priority: "high",
        });
      }
      if (file.patch_missing) {
        const [oldText, newText] = await Promise.all([
          file.status === "added" ? "" : readText(mergeBaseSHA, oldPath),
          file.status === "removed" ? "" : readText(headSHA, file.path),
        ]);
        return parseFileDiff({
          key: `${mergeBaseSHA}..${file.sha}:full`,
          path: file.path,
          oldText,
          newText,
          ignoreWhitespace: hideWhitespace,
          priority: "high",
        });
      }
      return parseFileDiff({
        key: `${mergeBaseSHA}..${file.sha}:${file.path}`,
        path: file.path,
        patch: file.patch ?? "",
        ignoreWhitespace: hideWhitespace,
        priority: "high",
      });
    },
  });

  // An added or removed file's patch is already the whole file.
  const needsContext = (item: PullRequestFile) =>
    item.status !== "added" && item.status !== "removed";
  const contextQuery = (item: PullRequestFile) => ({
    queryKey: ["pr-context", projectKey, pullID, headSHA, item.path],
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    queryFn: async () => {
      const text = await readText(headSHA, item.path);
      const tokens = await highlightLines(item.path, splitLines(text)).catch(() => null);
      return { text, tokens };
    },
  });

  useEffect(() => {
    if (fullFile) {
      for (const item of neighbours) {
        if (needsContext(item) && !item.binary && !isNoisyFile(item)) {
          void client.prefetchQuery(contextQuery(item));
        }
      }
    }
    prewarm(
      neighbours
        .filter((item) => item.patch && !item.binary && !isNoisyFile(item))
        .map((item) => ({
          key: `${mergeBaseSHA}..${item.sha}:${item.path}`,
          path: item.path,
          patch: item.patch,
        })),
    );
  }, [neighbours]);

  // The file's text is only needed to show the whole file or to expand the lines between hunks.
  const wantsContext = fullFile || (!!expanded && Object.keys(expanded).length > 0);
  const context = useQuery({
    ...contextQuery(file),
    enabled: needsContext(file) && wantsContext,
  });
  const loading = diff.isPending || (fullFile && needsContext(file) && context.isPending);

  const lineThreads = threads.filter(
    (thread) => thread.subject_type === "line" && !thread.is_outdated && thread.line !== null,
  );
  const looseThreads = threads.filter((thread) => !lineThreads.includes(thread));
  const fileComposer =
    composer?.path === file.path && composer.subjectType === "file" ? composer : null;
  const lineComposer =
    composer?.path === file.path && composer.subjectType === "line" ? composer : null;

  const scroller = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setPaneWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Two columns of code are unreadable in a narrow pane, so it shows one until it widens.
  const layout =
    diffMode === "split" && paneWidth > 0 && paneWidth < MIN_SPLIT_WIDTH ? "unified" : diffMode;

  const rows = useMemo<DiffRow[]>(() => {
    if (loading || !diff.data) return [];
    const full = context.data;
    const gaps = skipGaps(diff.data.hunks, full ? splitLines(full.text).length : null);
    const body = buildRows({
      hunks: diff.data.hunks,
      gaps,
      mode: layout,
      expanded: expanded ?? {},
      full: fullFile,
      contextFor: (gap: Gap, from: number, to: number) => {
        if (!full) return null;
        return contextLines(null, full.text, gap, from, to).map((line) => ({
          ...line,
          tokens: full.tokens?.[line.newLine! - 1] ?? line.tokens,
        }));
      },
      threads: showingSinceViewed ? [] : lineThreads,
      findings: showingSinceViewed ? [] : findings,
      composer: showingSinceViewed ? null : lineComposer,
    });
    const top: DiffRow[] = [];
    if (fileComposer) top.push({ type: "composer", key: "c:file" });
    if (looseThreads.length > 0)
      top.push({ type: "threads", key: "t:file", threads: looseThreads });
    return [...top, ...body];
  }, [diff.data, layout, loading, context.data, threads, findings, composer, showingSinceViewed]);

  const lineIndexes = useMemo(() => lineRowIndexes(rows), [rows]);
  const changeIndexes = useMemo(() => changeRowIndexes(rows), [rows]);
  const noteIndexes = useMemo(() => noteRowIndexes(rows), [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => rowHeights[rows[index]!.type],
    getItemKey: (index) => rows[index]!.key,
    // Draw well past the visible rows: the desktop webview scrolls before React renders the new
    // rows, and a short overscan showed blank bands while flicking through a long file.
    overscan: 80,
  });

  const focus = (index: number | null) => {
    setFocusedRow(store, index);
    if (index !== null) virtualizer.scrollToIndex(index, { align: "auto" });
  };

  const commentAt = (index: number | null, extend = false) => {
    if (index === null || showingSinceViewed) return;
    const target = rowTarget(rows[index]!);
    if (!target || !target.inHunk) return;
    const current = store.getState().composer;
    if (
      extend &&
      current?.subjectType === "line" &&
      current.path === file.path &&
      current.side === target.side &&
      current.line !== null &&
      current.line !== target.line
    ) {
      const start = Math.min(current.line, target.line);
      const end = Math.max(current.line, target.line);
      openComposer(store, { ...current, line: end, startLine: start });
      return;
    }
    openComposer(store, {
      path: file.path,
      line: target.line,
      startLine: null,
      side: target.side,
      subjectType: "line",
    });
  };

  useShortcutKeys(
    active
      ? {
          prNextLine: () => focus(stepIndex(lineIndexes, focusedRow, 1)),
          prPreviousLine: () => focus(stepIndex(lineIndexes, focusedRow, -1)),
          prNextHunk: () => focus(stepIndex(changeIndexes, focusedRow, 1)),
          prPreviousHunk: () => focus(stepIndex(changeIndexes, focusedRow, -1)),
          prNextThread: () => focus(stepIndex(noteIndexes, focusedRow, 1)),
          prPreviousThread: () => focus(stepIndex(noteIndexes, focusedRow, -1)),
          prComment: () => commentAt(focusedRow),
        }
      : {},
    ["prNextLine", "prPreviousLine", "prNextHunk", "prPreviousHunk"],
  );

  const maxChars = useMemo(() => {
    let longest = 0;
    for (const row of rows) {
      if (row.type === "line") longest = Math.max(longest, row.line.text.length);
    }
    return longest;
  }, [rows]);
  const scrollsSideways = layout === "unified" && !wrapLines;

  const renderRow = (row: DiffRow, index: number) => {
    const focused = index === focusedRow;
    switch (row.type) {
      case "hunk":
        return (
          <div className="flex h-[34px] items-center bg-[#111a2b] px-3 font-mono text-[13px] text-[#7f9bd6]">
            {row.header}
          </div>
        );
      case "gap":
        return (
          <GapRow
            hidden={row.hidden}
            canExpand={file.status !== "removed"}
            onExpand={(edge) => expandGap(store, file.sha, row.gap.beforeHunk, edge, EXPAND_STEP)}
            onExpandAll={() =>
              expandGap(store, file.sha, row.gap.beforeHunk, "top", Number.POSITIVE_INFINITY)
            }
          />
        );
      case "line":
        return (
          <UnifiedLine
            line={row.line}
            focused={focused}
            wrap={wrapLines}
            commentable={!showingSinceViewed && row.line.inHunk}
            onComment={(event) => {
              focus(index);
              commentAt(index, event.shiftKey);
            }}
            onFocus={() => setFocusedRow(store, index)}
          />
        );
      case "split":
        return (
          <SplitLine
            left={row.left}
            right={row.right}
            focused={focused}
            commentable={!showingSinceViewed}
            onComment={(side, event) => {
              focus(index);
              const line = side === "LEFT" ? row.left : row.right;
              if (!line?.inHunk) return;
              const target = side === "LEFT" ? line.oldLine : line.newLine;
              if (target === null) return;
              const current = store.getState().composer;
              if (
                event.shiftKey &&
                current?.side === side &&
                current.line !== null &&
                current.path === file.path
              ) {
                openComposer(store, {
                  ...current,
                  line: Math.max(current.line, target),
                  startLine: Math.min(current.line, target),
                });
                return;
              }
              openComposer(store, {
                path: file.path,
                line: target,
                startLine: null,
                side,
                subjectType: "line",
              });
            }}
          />
        );
      case "threads":
        return (
          <Wide width={paneWidth} sideways={scrollsSideways}>
            {row.threads.map((thread) => (
              <Thread
                key={thread.id}
                thread={thread}
                writes={writes}
                access={access}
                linkedIssue={linkedIssue}
                location={
                  thread.subject_type === "file"
                    ? "File comment"
                    : thread.is_outdated
                      ? `Outdated · line ${thread.original_line ?? "?"}`
                      : undefined
                }
              />
            ))}
          </Wide>
        );
      case "findings":
        return (
          <Wide width={paneWidth} sideways={scrollsSideways}>
            {row.findings.map((finding) => (
              <FindingNote key={finding.id} finding={finding} />
            ))}
          </Wide>
        );
      case "composer":
        return (
          <Wide width={paneWidth} sideways={scrollsSideways}>
            {composer && (
              <ComposerRow
                composer={composer}
                rows={rows}
                store={store}
                writes={writes}
                access={access}
                headSHA={headSHA}
              />
            )}
          </Wide>
        );
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {changedSinceViewed && (
        <div className="flex flex-wrap items-center gap-3 border-b border-[#3a3018] bg-[#1d190e] px-4 py-2 text-[13.5px] text-[#f2c464]">
          <span className="mr-auto">This file changed since you marked it viewed.</span>
          <button
            type="button"
            className={buttonClass}
            onClick={() => setSinceViewed((value) => !value)}
          >
            {showingSinceViewed
              ? "Show the full pull request diff"
              : "Show only changes since I viewed it"}
          </button>
        </div>
      )}
      {file.patch_missing && !showingSinceViewed && (
        <div className="border-b border-[#20242b] bg-[#101317] px-4 py-1.5 text-[13px] text-[#a7b3c5]">
          GitHub sent no diff for this file because it is large, so it was rebuilt from both
          versions.
        </div>
      )}
      {context.error && (
        <div
          role="alert"
          className="border-b border-[#3a3018] bg-[#1d190e] px-4 py-1.5 text-[13px] text-[#f2c464]"
        >
          Could not load the rest of the file. {context.error.message}
        </div>
      )}
      <div
        ref={scroller}
        role="grid"
        aria-label={`Diff of ${file.path}`}
        className="pr-diff min-h-0 flex-1 overflow-auto overscroll-contain bg-[#0b0d10]"
      >
        {loading && <Spinner label="Loading diff" />}
        {diff.error && (
          <p role="alert" className="m-4 text-[14px] text-[#f2a9ae]">
            {diff.error.message}
          </p>
        )}
        {!loading && diff.data && rows.length === 0 && <Notice>No changes to show.</Notice>}
        {rows.length > 0 && (
          <div
            className="relative"
            style={{
              height: virtualizer.getTotalSize(),
              width: scrollsSideways ? `max(100%, calc(${maxChars}ch + 150px))` : "100%",
            }}
          >
            {virtualizer.getVirtualItems().map((item) => (
              <div
                key={item.key}
                data-index={item.index}
                ref={
                  rows[item.index]!.type === "line" && !wrapLines
                    ? undefined
                    : virtualizer.measureElement
                }
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {renderRow(rows[item.index]!, item.index)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Keeps threads and the composer as wide as the visible pane while long lines scroll sideways. */
function Wide({
  width,
  sideways,
  children,
}: {
  width: number;
  sideways: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className="sticky left-0 bg-[#0b0d10] px-4 py-1 font-sans"
      style={sideways && width ? { width } : undefined}
    >
      <div className="max-w-[880px]">{children}</div>
    </div>
  );
}

function GapRow({
  hidden,
  canExpand,
  onExpand,
  onExpandAll,
}: {
  hidden: number | null;
  canExpand: boolean;
  onExpand: (edge: "top" | "bottom") => void;
  onExpandAll: () => void;
}) {
  return (
    <div className="flex h-[34px] items-center gap-2 bg-[#0f1216] px-3 text-[13px] text-[#9aa6b8]">
      {canExpand ? (
        <>
          <button
            type="button"
            aria-label="Show lines above"
            title="Show 20 lines above"
            className="grid place-items-center rounded border-0 bg-transparent p-0.5 hover:bg-[#1b2027] hover:text-[#eef2f8]"
            onClick={() => onExpand("bottom")}
          >
            <ChevronsUpDown aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Show lines below"
            title="Show 20 lines below"
            className="grid place-items-center rounded border-0 bg-transparent p-0.5 hover:bg-[#1b2027] hover:text-[#eef2f8]"
            onClick={() => onExpand("top")}
          >
            <ChevronsDownUp aria-hidden="true" className="size-4" />
          </button>
        </>
      ) : null}
      <span>
        {hidden === null ? "More lines" : `${hidden} hidden line${hidden === 1 ? "" : "s"}`}
      </span>
      {canExpand && (hidden === null || hidden > EXPAND_STEP) ? (
        <button
          type="button"
          className="rounded border-0 bg-transparent px-1.5 py-0.5 text-[13px] text-[#8fb0e8] hover:bg-[#1b2027] hover:text-[#c9dafb]"
          onClick={onExpandAll}
        >
          Show all
        </button>
      ) : null}
    </div>
  );
}

const lineBackgrounds: Record<DiffLine["kind"], string> = {
  context: "",
  add: "bg-[#10261a]",
  del: "bg-[#2a1215]",
};
const gutterBackgrounds: Record<DiffLine["kind"], string> = {
  context: "bg-[#0b0d10]",
  add: "bg-[#133020]",
  del: "bg-[#35161b]",
};
const markers: Record<DiffLine["kind"], string> = { context: " ", add: "+", del: "−" };

function Tokens({ tokens, text, kind }: { tokens: Token[]; text: string; kind: DiffLine["kind"] }) {
  if (tokens.length === 0) return <>{text}</>;
  return (
    <>
      {tokens.map(([className, value, changed], index) => (
        <span
          key={index}
          className={`${className}${changed ? (kind === "add" ? "tok-changed-add" : "tok-changed-del") : ""}`}
        >
          {value}
        </span>
      ))}
    </>
  );
}

function LineNumber({
  value,
  kind,
  commentable,
  onComment,
}: {
  value: number | null;
  kind: DiffLine["kind"];
  commentable: boolean;
  onComment: (event: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      disabled={!commentable || value === null}
      onClick={onComment}
      title={commentable ? "Comment on this line (Shift+click to extend)" : undefined}
      className={`relative w-[60px] shrink-0 border-0 px-2 text-right font-mono text-[12.5px] text-[#8b98ab] select-none enabled:cursor-pointer enabled:hover:text-[#eef2f8] ${gutterBackgrounds[kind]}`}
    >
      {commentable && value !== null && (
        <MessageSquarePlus
          aria-hidden="true"
          className="absolute top-[3px] left-1 hidden size-4 text-[#719bff] group-hover:block"
        />
      )}
      {value ?? ""}
    </button>
  );
}

function UnifiedLine({
  line,
  focused,
  wrap,
  commentable,
  onComment,
  onFocus,
}: {
  line: DiffLine;
  focused: boolean;
  wrap: boolean;
  commentable: boolean;
  onComment: (event: React.MouseEvent) => void;
  onFocus: () => void;
}) {
  return (
    <div
      role="row"
      aria-selected={focused}
      onMouseDown={onFocus}
      className={`group flex min-h-[22px] font-mono text-[13.5px] leading-[22px] ${lineBackgrounds[line.kind]} ${focused ? "outline outline-1 -outline-offset-1 outline-[#426fff]" : ""}`}
    >
      <LineNumber
        value={line.oldLine}
        kind={line.kind}
        commentable={commentable}
        onComment={onComment}
      />
      <LineNumber
        value={line.newLine}
        kind={line.kind}
        commentable={commentable}
        onComment={onComment}
      />
      <span className="w-5 shrink-0 text-center text-[#9aa6b8] select-none">
        {markers[line.kind]}
      </span>
      <code
        className={`min-w-0 flex-1 pr-4 text-[#eef2f8] ${wrap ? "wrap-anywhere whitespace-pre-wrap" : "whitespace-pre"}`}
      >
        <Tokens tokens={line.tokens} text={line.text} kind={line.kind} />
      </code>
    </div>
  );
}

function SplitLine({
  left,
  right,
  focused,
  commentable,
  onComment,
}: {
  left: DiffLine | null;
  right: DiffLine | null;
  focused: boolean;
  commentable: boolean;
  onComment: (side: "LEFT" | "RIGHT", event: React.MouseEvent) => void;
}) {
  const half = (line: DiffLine | null, side: "LEFT" | "RIGHT") => {
    const kind = line?.kind ?? "context";
    return (
      <div className={`group flex min-w-0 flex-1 ${line ? lineBackgrounds[kind] : "bg-[#0e1013]"}`}>
        <LineNumber
          value={line ? (side === "LEFT" ? line.oldLine : line.newLine) : null}
          kind={kind}
          commentable={commentable && !!line?.inHunk}
          onComment={(event) => onComment(side, event)}
        />
        <span className="w-5 shrink-0 text-center text-[#9aa6b8] select-none">
          {line ? markers[kind] : ""}
        </span>
        <code className="min-w-0 flex-1 pr-3 wrap-anywhere whitespace-pre-wrap text-[#eef2f8]">
          {line && <Tokens tokens={line.tokens} text={line.text} kind={kind} />}
        </code>
      </div>
    );
  };

  return (
    <div
      role="row"
      aria-selected={focused}
      className={`flex min-h-[22px] font-mono text-[13.5px] leading-[22px] ${focused ? "outline outline-1 -outline-offset-1 outline-[#426fff]" : ""}`}
    >
      {half(left, "LEFT")}
      <div className="w-px shrink-0 bg-[#20242b]" />
      {half(right, "RIGHT")}
    </div>
  );
}

/**
 * The open comment box under a line or range, or at the top of the file. Its text is a draft
 * kept per location, so switching files keeps it. "Suggest change" quotes the selected new lines.
 */
function ComposerRow({
  composer,
  rows,
  store,
  writes,
  access,
  headSHA,
}: {
  composer: Composer;
  rows: DiffRow[];
  store: ReviewStore;
  writes: GitHubWrites;
  access: WriteAccess;
  headSHA: string;
}) {
  const key = draftKey(composer);
  const text = useReviewStore(store, (state) => state.drafts[key] ?? "");
  const lineLabel =
    composer.subjectType === "file"
      ? "Comment on this file"
      : composer.startLine !== null
        ? `Comment on lines ${composer.startLine}–${composer.line}`
        : `Comment on line ${composer.line}`;

  const suggestion = () => {
    if (composer.side !== "RIGHT" || composer.line === null) return null;
    const start = composer.startLine ?? composer.line;
    const lines: string[] = [];
    for (const row of rows) {
      const line = row.type === "line" ? row.line : row.type === "split" ? row.right : null;
      if (
        line &&
        line.kind !== "del" &&
        line.newLine !== null &&
        line.newLine >= start &&
        line.newLine <= composer.line
      ) {
        lines.push(line.text);
      }
    }
    return lines.length > 0 ? lines.join("\n") : null;
  };
  const suggested = suggestion();

  const submit = () => {
    const target =
      composer.subjectType === "file"
        ? ({ subjectType: "file" } as const)
        : {
            subjectType: "line" as const,
            line: composer.line!,
            side: composer.side!,
            ...(composer.startLine !== null
              ? { startLine: composer.startLine, startSide: composer.side! }
              : {}),
          };
    writes.lineComment.mutate(
      { commitId: headSHA, path: composer.path, body: text, ...target },
      {
        onSuccess: () => {
          clearDraft(store, key);
          closeComposer(store);
        },
      },
    );
  };

  return (
    <div className="py-1.5">
      <p className="m-0 mb-1.5 text-[13px] font-[550] text-[#b6c2d3]">{lineLabel}</p>
      <CommentBox
        value={text}
        onChange={(value) => setDraft(store, key, value)}
        placeholder="Leave a comment"
        submitLabel="Comment"
        pending={writes.lineComment.isPending}
        disabledReason={access.ready ? null : access.reason}
        onCancel={() => closeComposer(store)}
        onSubmit={submit}
        extra={
          suggested !== null && (
            <button
              type="button"
              className={buttonClass}
              onClick={() =>
                setDraft(
                  store,
                  key,
                  `${text}${text && !text.endsWith("\n") ? "\n" : ""}\`\`\`suggestion\n${suggested}\n\`\`\`\n`,
                )
              }
            >
              Suggest change
            </button>
          )
        }
      />
    </div>
  );
}
