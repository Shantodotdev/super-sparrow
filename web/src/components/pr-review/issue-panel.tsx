import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { issueQuery } from "../../queries/issues";
import { issueFindingsQuery } from "../../queries/issue-resources";
import { MarkdownView } from "../markdown-view";
import { SeverityBadge } from "../severity-badge";

/**
 * The linked issue beside the diff: its plan, so the code can be checked against it, and its
 * open findings, each a link to the file and line it is about.
 */
export function IssuePanel({
  issueKey,
  projectSlug,
  overlay,
  onClose,
  onOpenFile,
}: {
  issueKey: string;
  projectSlug: string;
  /** Float over the diff instead of taking room beside it, for narrow windows. */
  overlay: boolean;
  onClose: () => void;
  onOpenFile: (path: string) => void;
}) {
  const issue = useQuery(issueQuery(issueKey));
  const findings = useQuery(issueFindingsQuery(issueKey));
  const open = (findings.data ?? []).filter(
    (finding) => finding.status === "open" || finding.status === "fix",
  );

  return (
    <aside
      aria-label="Linked issue"
      className={`flex w-[380px] max-w-[85%] shrink-0 flex-col border-l border-[#1d2128] bg-[#0d0f12] ${
        overlay ? "absolute inset-y-0 right-0 z-20 shadow-[-16px_0_40px_#000a]" : ""
      }`}
      onKeyDown={(event) => {
        if (overlay && event.key === "Escape") onClose();
      }}
    >
      <header className="flex items-center gap-2 border-b border-[#1d2128] px-3 py-2">
        <Link
          to="/$projectSlug/issues/$issue"
          params={{ projectSlug, issue: issueKey }}
          className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[#e3e9f2] hover:text-[#d2e0ff]"
        >
          {issueKey} · {issue.data?.title ?? "…"}
        </Link>
        <button
          type="button"
          aria-label="Close the issue panel"
          className="grid place-items-center rounded border-0 bg-transparent p-1 text-[#8a96a8] hover:bg-[#1b2027] hover:text-[#e3e9f2]"
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {open.length > 0 && (
          <section aria-label="Open findings" className="mb-5">
            <h2 className="m-0 mb-2 text-[13.5px] font-semibold tracking-wide text-[#9ba9bc] uppercase">
              Findings to address · {open.length}
            </h2>
            <ul className="m-0 list-none space-y-1.5 p-0">
              {open.map((finding) => (
                <li
                  key={finding.id}
                  className="rounded-md border border-[#262b34] bg-[#101317] px-2.5 py-2"
                >
                  <div className="flex items-center gap-1.5 text-[13.5px]">
                    <SeverityBadge value={finding.severity} />
                    <span className="text-[#8a96a8]">
                      Round {finding.round} · {finding.label}
                    </span>
                  </div>
                  <p className="m-0 mt-1 text-[14px] text-[#e3e9f2]">{finding.title}</p>
                  {finding.file_path && (
                    <button
                      type="button"
                      className="mt-1 border-0 bg-transparent p-0 text-left font-mono text-[13px] text-[#719bff] hover:text-[#d2e0ff]"
                      onClick={() => onOpenFile(finding.file_path)}
                    >
                      {finding.file_path}
                      {finding.line ? `:${finding.line}` : ""}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <h2 className="m-0 mb-2 text-[13.5px] font-semibold tracking-wide text-[#9ba9bc] uppercase">
          Plan
        </h2>
        {issue.data?.plan?.trim() ? (
          <MarkdownView markdown={issue.data.plan ?? ""} className="text-[14px]" />
        ) : (
          <p className="m-0 text-[14px] text-[#8a96a8]">
            {issue.isPending ? "Loading…" : "No plan written."}
          </p>
        )}
      </div>
    </aside>
  );
}
