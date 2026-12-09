import { useState } from "react";
import { Bot, ChevronDown, ChevronRight } from "lucide-react";
import { findingStatusLabel, severityDot, severityLabel } from "../../lib/finding-status";
import type { Finding } from "../../lib/types";
import { useChangeFindingStatus, type Decision } from "../../queries/findings";
import { ButtonContent } from "./button-content";
import { buttonClass } from "./comment-box";

const decisions: { status: Decision; label: string }[] = [
  { status: "fix", label: "Fix" },
  { status: "wontfix", label: "Won't fix" },
  { status: "later", label: "Later" },
];

/**
 * An agent finding at its line in the diff: one line that opens to the problem, with the decision
 * buttons while it is open. Decisions go through the same API as the issue's Findings tab.
 */
export function FindingNote({ finding }: { finding: Finding }) {
  const change = useChangeFindingStatus();
  const [expanded, setExpanded] = useState(false);
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <article className="my-1.5 max-w-[760px] overflow-hidden rounded-xl border border-[#332d56] bg-[#15131f] font-sans">
      <button
        type="button"
        aria-expanded={expanded}
        title={`${severityLabel[finding.severity]} · Round ${finding.round} · ${finding.label}`}
        className="flex w-full items-center gap-2.5 border-0 bg-transparent px-3.5 py-2.5 text-left text-[14px] hover:bg-[#1a1727]"
        onClick={() => setExpanded((value) => !value)}
      >
        <Bot aria-hidden="true" className="size-4 shrink-0 text-[#a594ff]" />
        <span
          aria-label={severityLabel[finding.severity]}
          className={`size-2 shrink-0 rounded-full ${severityDot[finding.severity]}`}
        />
        <span className="min-w-0 flex-1 truncate font-medium text-white">{finding.title}</span>
        <span className="text-[12.5px] text-[#a7b3c5]">{findingStatusLabel[finding.status]}</span>
        <Chevron aria-hidden="true" className="size-4 shrink-0 text-[#8e9bae]" />
      </button>

      {expanded && finding.problem && (
        <p className="m-0 px-3.5 pb-3 text-[14px] leading-relaxed whitespace-pre-wrap text-[#c5cfdd]">
          {finding.problem}
        </p>
      )}
      {finding.status === "open" && (
        <div className="flex flex-wrap gap-2 px-3.5 pb-3">
          {decisions.map((decision) => (
            <button
              key={decision.status}
              type="button"
              className={buttonClass}
              disabled={change.isPending}
              onClick={() => change.mutate({ finding, status: decision.status })}
            >
              <ButtonContent
                pending={change.isPending && change.variables?.status === decision.status}
              >
                {decision.label}
              </ButtonContent>
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
