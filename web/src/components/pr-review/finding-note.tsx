import { Bot } from "lucide-react";
import { findingStatusLabel } from "../../lib/finding-status";
import type { Finding } from "../../lib/types";
import { useChangeFindingStatus, type Decision } from "../../queries/findings";
import { SeverityBadge } from "../severity-badge";
import { buttonClass } from "./comment-box";

const decisions: { status: Decision; label: string }[] = [
  { status: "fix", label: "Fix" },
  { status: "wontfix", label: "Won't fix" },
  { status: "later", label: "Later" },
];

/**
 * An agent finding shown at its line in the diff, with the decision buttons while it is open.
 * Decisions go through the same API as the issue's Findings tab.
 */
export function FindingNote({ finding }: { finding: Finding }) {
  const change = useChangeFindingStatus();

  return (
    <article className="my-1.5 rounded-lg border border-[#3a3164] bg-[#14121f] px-3 py-2.5 font-sans">
      <header className="flex flex-wrap items-center gap-2 text-[12px]">
        <Bot aria-hidden="true" className="size-3.5 text-[#a594ff]" />
        <span className="font-semibold text-[#c8bfff]">
          Round {finding.round} · {finding.label}
        </span>
        <SeverityBadge value={finding.severity} />
        <span className="text-[#8a96a8]">{findingStatusLabel[finding.status]}</span>
      </header>
      <p className="m-0 mt-1.5 text-[13px] font-[550] text-[#e3e9f2]">{finding.title}</p>
      {finding.problem && (
        <p className="m-0 mt-1 line-clamp-4 text-[12.5px] whitespace-pre-wrap text-[#a2aec2]">
          {finding.problem}
        </p>
      )}
      {finding.status === "open" && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {decisions.map((decision) => (
            <button
              key={decision.status}
              type="button"
              className={buttonClass}
              disabled={change.isPending}
              onClick={() => change.mutate({ finding, status: decision.status })}
            >
              {decision.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
