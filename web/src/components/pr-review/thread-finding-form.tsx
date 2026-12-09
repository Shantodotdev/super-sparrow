import { useId, useState } from "react";
import { Bot } from "lucide-react";
import {
  findingProblemFromThread,
  findingTitleFromThread,
  type ReviewThread,
} from "../../lib/pull-request-review";
import type { FindingSeverity } from "../../lib/types";
import { useCreateFindingFromThread } from "../../queries/reviews";
import { ButtonContent } from "./button-content";
import { buttonClass, primaryButtonClass } from "./comment-box";

const severities: { value: FindingSeverity; label: string }[] = [
  { value: "blocking", label: "Blocking" },
  { value: "should_fix", label: "Should fix" },
  { value: "nit", label: "Nit" },
];

const fieldClass =
  "w-full rounded-md border border-[#303641] bg-[#0d0f12] px-2.5 py-1.5 text-[14px] text-[#e3e9f2] placeholder:text-[#5f6b7d] focus:border-[#4b5b78] focus:outline-none";

/**
 * Files a GitHub review thread as a finding on the pull request's linked issue, marked Fix so an
 * agent works on it. The thread's comments become the problem; the title and fix are editable.
 */
export function ThreadFindingForm({
  thread,
  issueKey,
  pullNumber,
  onClose,
}: {
  thread: ReviewThread;
  issueKey: string;
  pullNumber: number;
  onClose: () => void;
}) {
  const create = useCreateFindingFromThread(issueKey);
  const [severity, setSeverity] = useState<FindingSeverity>("should_fix");
  const [title, setTitle] = useState(() => findingTitleFromThread(thread));
  const [fix, setFix] = useState("Address the review comment, then reply on the GitHub thread.");
  const titleId = useId();
  const fixId = useId();
  const line = thread.line ?? thread.original_line ?? undefined;
  const ready = title.trim() !== "" && fix.trim() !== "";

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || create.isPending) return;

    create.mutate({
      severity,
      title: title.trim(),
      problem: findingProblemFromThread(thread),
      fix: fix.trim(),
      evidence: thread.comments[0]?.html_url ?? "",
      file_path: thread.path,
      line: thread.subject_type === "line" ? line : undefined,
      roundSummary: `Filed from a GitHub review thread on pull request #${pullNumber}.`,
    });
  }

  if (create.isSuccess) {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 border-t border-[#1d2128] bg-[#14121f] px-3 py-2 text-[14px] text-[#c8bfff]"
      >
        <Bot aria-hidden="true" className="size-4 text-[#a594ff]" />
        <span className="mr-auto">
          Filed as round {create.data.round} · {create.data.label} on {issueKey}, marked Fix.
        </span>
        <button type="button" className={buttonClass} onClick={onClose}>
          Done
        </button>
      </div>
    );
  }

  return (
    <form
      aria-label="Create finding"
      className="grid gap-2 border-t border-[#1d2128] bg-[#121119] px-3 py-2.5 text-[14px]"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#c8bfff]">
          <Bot aria-hidden="true" className="size-4 text-[#a594ff]" />
          Finding on {issueKey}
        </span>
        <div role="radiogroup" aria-label="Severity" className="ml-auto flex gap-1">
          {severities.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={severity === option.value}
              className={`rounded-full border px-2.5 py-0.5 text-[13.5px] ${
                severity === option.value
                  ? "border-[#6a5acd] bg-[#2a2450] text-white"
                  : "border-[#303641] bg-transparent text-[#b6c2d3] hover:text-[#e3e9f2]"
              }`}
              onClick={() => setSeverity(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-1">
        <label htmlFor={titleId} className="m-0 text-[#b6c2d3]">
          Title
        </label>
        <input
          id={titleId}
          className={fieldClass}
          value={title}
          maxLength={200}
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div className="grid gap-1">
        <label htmlFor={fixId} className="m-0 text-[#b6c2d3]">
          What to do
        </label>
        <textarea
          id={fixId}
          className={`${fieldClass} min-h-16 resize-y`}
          value={fix}
          onChange={(event) => setFix(event.target.value)}
        />
      </div>

      <p className="m-0 text-[13.5px] text-[#9aa6b8]">
        The thread's {thread.comments.length} comment
        {thread.comments.length === 1 ? " becomes" : "s become"} the problem, with a link back to
        GitHub.
      </p>

      {create.isError && (
        <p role="alert" className="m-0 text-[14px] text-[#f2a9ae]">
          {create.error.message}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-1.5">
        <button type="button" className={buttonClass} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className={primaryButtonClass} disabled={!ready || create.isPending}>
          <ButtonContent pending={create.isPending}>Create finding</ButtonContent>
        </button>
      </div>
    </form>
  );
}
