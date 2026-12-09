import { useMemo, useState, useEffect, useRef } from "react";
import { ChevronDown, ChevronRight, MessageSquare } from "lucide-react";
import type { PullRequestFile, ViewedFile } from "../../lib/pr-diff";
import {
  buildFileTree,
  fileViewedStatus,
  type FileTreeNode,
  type ViewedStatus,
} from "../../lib/pr-file-utils";
import { fitTreeWidth, treeRows } from "../../lib/tree-width";
import { MaterialIcon } from "./material-icon";
import { ViewedMark } from "./viewed-mark";

const statusLetters: Record<string, { letter: string; className: string }> = {
  added: { letter: "A", className: "text-[#2ee68a]" },
  modified: { letter: "M", className: "text-[#d9a45f]" },
  changed: { letter: "M", className: "text-[#d9a45f]" },
  removed: { letter: "D", className: "text-[#ff5c6a]" },
  renamed: { letter: "R", className: "text-[#a594ff]" },
  copied: { letter: "C", className: "text-[#a594ff]" },
};

type Props = {
  files: PullRequestFile[];
  selectedPath: string | null;
  viewedByPath: Map<string, ViewedFile>;
  threadCounts: Map<string, number>;
  findingCounts: Map<string, number>;
  hideViewed: boolean;
  onSelect: (path: string) => void;
  onToggleViewed: (files: PullRequestFile[], viewed: boolean) => void;
  canMarkViewed: boolean;
  /** Called with the width that fits the longest file name, when the window or the files change. */
  onFitWidth?: (width: number) => void;
};

/**
 * The changed files as a folder tree with a filter, viewed progress, per-file status and counts,
 * and viewed checkboxes on files and folders.
 */
export function FileTree({
  files,
  selectedPath,
  viewedByPath,
  threadCounts,
  findingCounts,
  hideViewed,
  onSelect,
  onToggleViewed,
  canMarkViewed,
  onFitWidth,
}: Props) {
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const statusOf = (file: PullRequestFile): ViewedStatus => fileViewedStatus(file, viewedByPath);
  const viewedCount = files.filter((file) => statusOf(file) === "viewed").length;

  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return files.filter(
      (file) =>
        (!query || file.path.toLowerCase().includes(query)) &&
        (!hideViewed ||
          fileViewedStatus(file, viewedByPath) !== "viewed" ||
          file.path === selectedPath),
    );
  }, [files, filter, hideViewed, viewedByPath, selectedPath]);
  const tree = useMemo(() => buildFileTree(visible), [visible]);

  // The width that shows the longest name is worked out from the whole tree with its folders
  // open, so filtering and folding do not move it.
  const nav = useRef<HTMLElement>(null);
  const fullTree = useMemo(() => buildFileTree(files), [files]);
  useEffect(() => {
    if (!onFitWidth) return;
    let cancelled = false;
    const fit = () => {
      const context = document.createElement("canvas").getContext("2d");
      if (!context || !nav.current) return;
      context.font = `14px ${getComputedStyle(nav.current).fontFamily}`;
      const rows = treeRows(
        fullTree,
        (path) => (threadCounts.get(path) ? 1 : 0) + (findingCounts.get(path) ? 1 : 0),
      );
      onFitWidth(
        fitTreeWidth(rows, (text) => context.measureText(text).width, {
          min: 260,
          max: Math.min(560, Math.floor(window.innerWidth * 0.45)),
        }),
      );
    };

    fit();
    window.addEventListener("resize", fit);
    void document.fonts?.ready.then(() => {
      if (!cancelled) fit();
    });
    return () => {
      cancelled = true;
      window.removeEventListener("resize", fit);
    };
  }, [fullTree, threadCounts, findingCounts, onFitWidth]);

  // Keeps the open file in view when shortcuts move through the tree.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedPath]);

  const filesUnder = (node: FileTreeNode): PullRequestFile[] =>
    node.file ? [node.file] : node.children.flatMap(filesUnder);

  const renderNode = (node: FileTreeNode, depth: number): React.ReactNode => {
    const indent = { paddingLeft: 10 + depth * 16 };
    if (!node.file) {
      const isCollapsed = collapsed.has(node.path);
      const inside = filesUnder(node);
      const allViewed = inside.every((file) => statusOf(file) === "viewed");
      return (
        <li key={`d:${node.path}`}>
          <div
            className="group relative flex h-8 items-center gap-1.5 pr-7 text-[14px] text-[#b6c2d3] hover:bg-[#14181e]"
            style={indent}
          >
            <button
              type="button"
              aria-expanded={!isCollapsed}
              className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit after:absolute after:inset-0 after:content-['']"
              onClick={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
              }
            >
              {isCollapsed ? (
                <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
              )}
              <MaterialIcon path={node.path} folder={isCollapsed ? "closed" : "open"} />
              <span className="truncate">{node.name}</span>
            </button>
            {canMarkViewed && (
              <ViewedToggle
                checked={allViewed}
                label={`Mark every file in ${node.path} viewed`}
                title={allViewed ? "Folder viewed" : "Mark folder viewed"}
                onToggle={() => onToggleViewed(inside, !allViewed)}
              />
            )}
          </div>
          {!isCollapsed && (
            <ul className="m-0 list-none p-0">
              {node.children.map((child) => renderNode(child, depth + 1))}
            </ul>
          )}
        </li>
      );
    }

    const file = node.file;
    const status = statusOf(file);
    const letter = statusLetters[file.status];
    const threads = threadCounts.get(file.path) ?? 0;
    const findings = findingCounts.get(file.path) ?? 0;
    const selected = file.path === selectedPath;
    return (
      <li key={`f:${file.path}`}>
        <div
          className={`group relative flex h-8 items-center gap-1.5 pr-7 text-[14px] ${selected ? "bg-[#1a2133] text-white" : "text-[#c5cfdd] hover:bg-[#14181e]"}`}
          style={indent}
        >
          {/* The viewed mark sits in the space a folder's chevron takes, before the icon. */}
          <span className="grid w-4 shrink-0 place-items-center">
            {canMarkViewed && (
              <ViewedToggle
                checked={status === "viewed"}
                label={`Mark ${file.path} viewed`}
                title={status === "viewed" ? "Viewed" : "Mark viewed"}
                onToggle={() => onToggleViewed([file], status !== "viewed")}
              />
            )}
          </span>
          <button
            type="button"
            aria-current={selected ? "true" : undefined}
            title={file.previous_path ? `${file.previous_path} → ${file.path}` : file.path}
            className={`flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit after:absolute after:inset-0 after:content-[''] ${status === "viewed" && !selected ? "opacity-60" : ""}`}
            onClick={() => onSelect(file.path)}
          >
            <MaterialIcon path={file.path} />
            <span className={`truncate ${letter?.className ?? ""}`}>{node.name}</span>
            {status === "changed" && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-[#f2c464]"
                title="Changed since you viewed it"
              />
            )}
          </button>
          {findings > 0 && (
            <span
              className="text-[13px] text-[#a594ff]"
              title={`${findings} finding${findings === 1 ? "" : "s"}`}
            >
              ◆{findings}
            </span>
          )}
          {threads > 0 && (
            <span
              className="inline-flex items-center gap-0.5 text-[13px] text-[#a7b3c5]"
              title={`${threads} thread${threads === 1 ? "" : "s"}`}
            >
              <MessageSquare aria-hidden="true" className="size-3.5" />
              {threads}
            </span>
          )}
          {letter && (
            <span className={`w-3.5 text-center text-[13px] font-semibold ${letter.className}`}>
              {letter.letter}
            </span>
          )}
        </div>
      </li>
    );
  };

  return (
    <nav ref={nav} aria-label="Changed files" className="flex min-h-0 flex-col">
      <div className="border-b border-[#1d2128] p-2">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter files"
          aria-label="Filter files"
          className="w-full rounded-md border border-[#262b34] bg-[#0d0f12] px-2.5 py-1.5 text-[14px] text-[#e3e9f2] outline-none placeholder:text-[#8e9bae] focus:border-[#3a4a78]"
        />
        <div className="mt-2 flex items-center gap-2 text-[13px] text-[#a7b3c5]">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#1b2027]">
            <div
              className="h-full bg-[#426fff]"
              style={{ width: `${files.length ? (viewedCount / files.length) * 100 : 0}%` }}
            />
          </div>
          <span>
            {viewedCount} / {files.length} viewed
          </span>
        </div>
      </div>
      <ul
        ref={list}
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain p-0 py-1"
      >
        {tree.map((node) => renderNode(node, 0))}
        {visible.length === 0 && (
          <li className="px-3 py-2 text-[14px] text-[#a7b3c5]">No files match.</li>
        )}
      </ul>
    </nav>
  );
}

/**
 * A viewed mark: a green check once viewed, and otherwise a faint circle that appears while the
 * row is hovered or the mark has the keyboard.
 */
function ViewedToggle({
  checked,
  label,
  title,
  onToggle,
}: {
  checked: boolean;
  label: string;
  title: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={title}
      onClick={onToggle}
      className={`relative z-10 grid size-4 shrink-0 place-items-center border-0 bg-transparent p-0 focus-visible:opacity-100 ${
        checked
          ? "text-[#1f9d5c]"
          : "text-[#8e9bae] opacity-0 group-hover:opacity-100 hover:text-[#2ee68a]"
      }`}
    >
      <ViewedMark checked={checked} />
    </button>
  );
}
