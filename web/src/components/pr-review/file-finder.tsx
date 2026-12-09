import { useMemo, useState } from "react";
import { MessageSquare } from "lucide-react";
import type { PullRequestFile, ViewedFile } from "../../lib/pr-diff";
import { fileViewedStatus, fuzzyMatch } from "../../lib/pr-file-utils";
import { MaterialIcon } from "./material-icon";
import { Modal } from "../modal";
import { formatCount } from "../../lib/format";

const MAX_RESULTS = 60;

/** Highlights the matched characters of a path. */
function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark key={index} className="bg-transparent font-semibold text-[#8fa9ff]">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  });
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** A fuzzy finder over the changed files, opened with `T`. Enter opens the highlighted file. */
export function FileFinder({
  open,
  onClose,
  files,
  viewedByPath,
  threadCounts,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  files: PullRequestFile[];
  viewedByPath: Map<string, ViewedFile>;
  threadCounts: Map<string, number>;
  onSelect: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    if (!query.trim())
      return files
        .slice(0, MAX_RESULTS)
        .map((file) => ({ file, ranges: [] as [number, number][] }));
    return files
      .map((file) => ({ file, match: fuzzyMatch(query.trim(), file.path) }))
      .filter((item) => item.match !== null)
      .sort((a, b) => b.match!.score - a.match!.score)
      .slice(0, MAX_RESULTS)
      .map((item) => ({ file: item.file, ranges: item.match!.ranges }));
  }, [files, query]);

  const choose = (path: string) => {
    onSelect(path);
    setQuery("");
    setActive(0);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Find a changed file"
      className="w-[min(94vw,640px)] overflow-hidden rounded-xl border border-[#303641] bg-[#101317] shadow-[0_20px_70px_#000a]"
      overlayClassName="pt-[12vh]"
    >
      <input
        autoFocus
        type="text"
        value={query}
        placeholder="Find a changed file…"
        aria-label="Find a changed file"
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, results.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const result = results[active];
            if (result) choose(result.file.path);
          }
        }}
        className="w-full border-0 border-b border-[#20242b] bg-transparent px-4 py-3 text-[14px] text-[#e3e9f2] outline-none placeholder:text-[#8e9bae]"
      />
      <ul
        role="listbox"
        aria-label="Changed files"
        className="m-0 max-h-[50vh] list-none overflow-y-auto p-1"
      >
        {results.map(({ file, ranges }, index) => {
          const status = fileViewedStatus(file, viewedByPath);
          const threads = threadCounts.get(file.path) ?? 0;
          return (
            <li key={file.path} role="option" aria-selected={index === active}>
              <button
                type="button"
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(file.path)}
                className={`flex w-full items-center gap-2 rounded-md border-0 px-3 py-1.5 text-left text-[14px] ${index === active ? "bg-[#1a2133] text-white" : "bg-transparent text-[#c5cfdd]"}`}
              >
                <MaterialIcon path={file.path} />
                <span className="min-w-0 flex-1 truncate font-mono text-[14px]">
                  <Highlighted text={file.path} ranges={ranges} />
                </span>
                {threads > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[13px] text-[#a7b3c5]">
                    <MessageSquare aria-hidden="true" className="size-3.5" />
                    {threads}
                  </span>
                )}
                <span className="text-[13px] font-semibold text-[#2ee68a]">
                  +{formatCount(file.additions)}
                </span>
                <span className="text-[13px] font-semibold text-[#ff5c6a]">
                  −{formatCount(file.deletions)}
                </span>
                {status !== "unviewed" && (
                  <span
                    className={`text-[13px] ${status === "viewed" ? "text-[#719bff]" : "text-[#f2c464]"}`}
                  >
                    {status === "viewed" ? "Viewed" : "Changed"}
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {results.length === 0 && (
          <li className="px-3 py-2 text-[14px] text-[#a7b3c5]">No files match.</li>
        )}
      </ul>
    </Modal>
  );
}
