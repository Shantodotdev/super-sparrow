import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { severityDot, severityLabel } from "../../lib/finding-status";
import { issueQuery } from "../../queries/issues";
import { issueFindingsQuery } from "../../queries/issue-resources";
import { MarkdownView } from "../markdown-view";
import { MaterialIcon } from "./material-icon";
import { TextSkeleton } from "../skeleton";

/**
 * The linked issue beside the diff: its plan, so the code can be checked against it, and its
 * open findings, each a link to the file and line it is about.
 */
export function IssuePanel({
  issueKey,
  projectSlug,
  overlay,
  closing,
  onClose,
  onOpenFile,
}: {
  issueKey: string;
  projectSlug: string;
  /** Float over the diff instead of taking room beside it, for narrow windows. */
  overlay: boolean;
  /** Plays the exit; the page unmounts the panel once it has finished. */
  closing: boolean;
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
      data-closing={closing || undefined}
      className={`flex shrink-0 flex-col overflow-hidden border-l border-[#1d2128] bg-[#0d0f12] duration-210 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none ${
        overlay
          ? "absolute inset-y-0 right-0 z-20 w-[380px] max-w-[85%] translate-x-0 shadow-[-16px_0_40px_#000a] transition-[translate,opacity] data-closing:translate-x-full data-closing:opacity-0 starting:translate-x-full starting:opacity-0"
          : "w-[380px] transition-[width,opacity] data-closing:w-0 data-closing:opacity-0 starting:w-0 starting:opacity-0"
      }`}
      onKeyDown={(event) => {
        if (overlay && event.key === "Escape") onClose();
      }}
    >
      <div className={`flex min-h-0 flex-1 flex-col ${overlay ? "" : "w-[380px] shrink-0"}`}>
        <header className="flex items-center gap-2 border-b border-[#1d2128] px-5 py-3.5">
          <Link
            to="/$projectSlug/issues/$issue"
            params={{ projectSlug, issue: issueKey }}
            className="min-w-0 flex-1 truncate text-[15px] font-semibold text-white hover:text-[#d2e0ff]"
          >
            <span className="font-medium text-[#9aa6b8]">{issueKey}</span> {issue.data?.title}
          </Link>
          <button
            type="button"
            aria-label="Close the issue panel"
            className="grid place-items-center rounded-lg border-0 bg-transparent p-1.5 text-[#a7b3c5] hover:bg-[#1b2027] hover:text-white"
            onClick={onClose}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          {open.length > 0 && (
            <section aria-label="Open findings" className="mb-8">
              <h2 className="m-0 mb-3 flex items-center gap-2 text-[14px] font-semibold text-white">
                Findings to address
                <span className="rounded-full bg-[#1d222b] px-2 py-px text-[12.5px] font-medium text-[#b6c2d3]">
                  {open.length}
                </span>
              </h2>
              <ul className="m-0 list-none space-y-3 p-0">
                {open.map((finding) => (
                  <li key={finding.id}>
                    <button
                      type="button"
                      className="block w-full rounded-xl border-0 bg-[#14171d] px-4 py-3.5 text-left enabled:hover:bg-[#1a1f28] disabled:cursor-default disabled:opacity-100"
                      disabled={!finding.file_path}
                      title={finding.file_path || undefined}
                      onClick={() => onOpenFile(finding.file_path)}
                    >
                      <span className="block text-[14.5px] leading-snug font-medium text-white">
                        {finding.title}
                      </span>
                      {finding.file_path && (
                        <span className="mt-2.5 flex items-center gap-2 text-[13px] text-[#a7b3c5]">
                          <MaterialIcon path={finding.file_path} className="size-4 shrink-0" />
                          <span className="truncate">
                            {finding.file_path.slice(finding.file_path.lastIndexOf("/") + 1)}
                            {finding.line ? `:${finding.line}` : ""}
                          </span>
                        </span>
                      )}
                      <span className="mt-2.5 flex items-center gap-2 text-[12.5px]">
                        <span
                          aria-hidden="true"
                          className={`size-2 rounded-full ${severityDot[finding.severity]}`}
                        />
                        <span className="text-[#d7dfeb]">{severityLabel[finding.severity]}</span>
                        <span className="ml-auto text-[#8e9bae]">
                          Round {finding.round} · {finding.label}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <h2 className="m-0 mb-3 text-[14px] font-semibold text-white">Plan</h2>
          {issue.data?.plan?.trim() ? (
            <MarkdownView markdown={issue.data.plan ?? ""} className="text-[14px]" />
          ) : issue.isPending ? (
            <TextSkeleton label="Loading plan" />
          ) : (
            <p className="m-0 text-[14px] text-[#a7b3c5]">No plan written.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
