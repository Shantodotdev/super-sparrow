import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder, MessageSquare } from "lucide-react";
import type { PullRequestFile, ViewedFile } from "../../lib/pr-diff";
import {
  buildFileTree,
  fileViewedStatus,
  type FileTreeNode,
  type ViewedStatus,
} from "../../lib/pr-file-utils";
import { FileTypeIcon } from "../file-type-icon";

const statusLetters: Record<string, { letter: string; className: string }> = {
  added: { letter: "A", className: "text-[#65dca4]" },
  removed: { letter: "D", className: "text-[#f2a9ae]" },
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

  const filesUnder = (node: FileTreeNode): PullRequestFile[] =>
    node.file ? [node.file] : node.children.flatMap(filesUnder);

  const renderNode = (node: FileTreeNode, depth: number): React.ReactNode => {
    const indent = { paddingLeft: 8 + depth * 14 };
    if (!node.file) {
      const isCollapsed = collapsed.has(node.path);
      const inside = filesUnder(node);
      const allViewed = inside.every((file) => statusOf(file) === "viewed");
      return (
        <li key={`d:${node.path}`}>
          <div
            className="group flex h-7 items-center gap-1.5 pr-2 text-[12.5px] text-[#9ba9bc] hover:bg-[#14181e]"
            style={indent}
          >
            <button
              type="button"
              aria-expanded={!isCollapsed}
              className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit"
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
                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <Folder aria-hidden="true" className="size-3.5 shrink-0 text-[#6f7c8f]" />
              <span className="truncate">{node.name}</span>
            </button>
            {canMarkViewed && (
              <input
                type="checkbox"
                aria-label={`Mark every file in ${node.path} viewed`}
                title="Mark folder viewed"
                checked={allViewed}
                onChange={() => onToggleViewed(inside, !allViewed)}
                className="size-3.5 cursor-pointer accent-[#426fff] opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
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
          className={`group flex h-7 items-center gap-1.5 pr-2 text-[12.5px] ${selected ? "bg-[#1a2133] text-white" : "text-[#c5cfdd] hover:bg-[#14181e]"} ${status === "viewed" && !selected ? "opacity-60" : ""}`}
          style={indent}
        >
          <button
            type="button"
            aria-current={selected ? "true" : undefined}
            title={file.previous_path ? `${file.previous_path} → ${file.path}` : file.path}
            className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 pl-[18px] text-left text-inherit"
            onClick={() => onSelect(file.path)}
          >
            <FileTypeIcon filename={file.path} contentType="" className="size-3.5 shrink-0" />
            <span className="truncate">{node.name}</span>
            {status === "changed" && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-[#f2c464]"
                title="Changed since you viewed it"
              />
            )}
          </button>
          {findings > 0 && (
            <span
              className="text-[11px] text-[#a594ff]"
              title={`${findings} finding${findings === 1 ? "" : "s"}`}
            >
              ◆{findings}
            </span>
          )}
          {threads > 0 && (
            <span
              className="inline-flex items-center gap-0.5 text-[11px] text-[#8a96a8]"
              title={`${threads} thread${threads === 1 ? "" : "s"}`}
            >
              <MessageSquare aria-hidden="true" className="size-3" />
              {threads}
            </span>
          )}
          {letter && (
            <span className={`w-3 text-center text-[11px] font-semibold ${letter.className}`}>
              {letter.letter}
            </span>
          )}
          {canMarkViewed && (
            <input
              type="checkbox"
              aria-label={`Mark ${file.path} viewed`}
              title={status === "changed" ? "Changed since viewed" : "Viewed"}
              checked={status === "viewed"}
              onChange={() => onToggleViewed([file], status !== "viewed")}
              className="size-3.5 cursor-pointer accent-[#426fff]"
            />
          )}
        </div>
      </li>
    );
  };

  return (
    <nav aria-label="Changed files" className="flex min-h-0 flex-col">
      <div className="border-b border-[#1d2128] p-2">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter files"
          aria-label="Filter files"
          className="w-full rounded-md border border-[#262b34] bg-[#0d0f12] px-2.5 py-1.5 text-[12.5px] text-[#e3e9f2] outline-none placeholder:text-[#6f7c8f] focus:border-[#3a4a78]"
        />
        <div className="mt-2 flex items-center gap-2 text-[11.5px] text-[#8a96a8]">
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
      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain p-0 py-1">
        {tree.map((node) => renderNode(node, 0))}
        {visible.length === 0 && (
          <li className="px-3 py-2 text-[12.5px] text-[#8a96a8]">No files match.</li>
        )}
      </ul>
    </nav>
  );
}
