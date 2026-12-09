import { useState } from "react";
import {
  CircleCheck,
  CircleSlash,
  CircleX,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
} from "lucide-react";
import { formatDuration, webUrl } from "../../lib/format";
import {
  checkGroupStateLabel,
  checkState,
  groupChecks,
  summarizeChecks,
  type CheckGroup,
  type CheckState,
  type PullRequestCheck,
  type PullRequestReview,
} from "../../lib/pull-request-review";
import { useRefreshPullRequest } from "../../queries/pull-request-review";
import { MarkdownView } from "../markdown-view";
import { ButtonContent } from "./button-content";

const stateIcon: Record<CheckState, React.ReactNode> = {
  success: <CircleCheck aria-label="Passed" className="size-[18px] shrink-0 text-[#2ee68a]" />,
  failure: <CircleX aria-label="Failed" className="size-[18px] shrink-0 text-[#ff6b78]" />,
  pending: (
    <LoaderCircle
      aria-label="Running"
      className="size-[18px] shrink-0 animate-spin text-[#f2c464] motion-reduce:animate-none"
    />
  ),
  skipped: <CircleSlash aria-label="Skipped" className="size-[18px] shrink-0 text-[#8e9bae]" />,
};

const buttonClass =
  "inline-flex items-center justify-center rounded-full border border-[#2a2f39] bg-transparent px-3.5 py-1 text-[13.5px] font-medium text-[#b6c2d3] hover:bg-[#171a20] hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

/**
 * The pull request's checks as GitHub's Checks tab shows them: a summary, then each workflow's
 * jobs with their state, run time, and output.
 */
export function ChecksTab({
  review,
  projectKey,
  pullID,
}: {
  review: PullRequestReview;
  projectKey: string;
  pullID: number;
}) {
  const refresh = useRefreshPullRequest(projectKey, pullID);
  const checks = review.detail.checks;
  const groups = groupChecks(checks);
  const summary = summarizeChecks(checks);
  const counts = (["failure", "pending", "skipped", "success"] as const)
    .map((state) => ({
      state,
      count: checks.filter((check) => checkState(check) === state).length,
    }))
    .filter((entry) => entry.count > 0);
  const headline =
    summary === "success"
      ? "All checks have passed"
      : summary === "failure"
        ? "Some checks were not successful"
        : summary === "pending"
          ? "Some checks haven't completed yet"
          : "No checks";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-280 px-6 py-6">
        <section
          aria-label="Checks summary"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-[#262c37] bg-[#12151b] px-5 py-4"
        >
          {summary !== "none" &&
            stateIcon[
              summary === "success" ? "success" : summary === "failure" ? "failure" : "pending"
            ]}
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-[16px] font-semibold text-white">{headline}</h2>
            {counts.length > 0 && (
              <p className="m-0 mt-1 text-[14px] text-[#a7b3c5]">
                {counts
                  .map((entry) => `${entry.count} ${checkGroupStateLabel[entry.state]}`)
                  .join(", ")}
              </p>
            )}
          </div>
          <button
            type="button"
            className={buttonClass}
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <ButtonContent pending={refresh.isPending}>Refresh</ButtonContent>
          </button>
        </section>
        {refresh.error && (
          <p role="alert" className="m-0 mt-3 text-[14px] text-[#f2a9ae]">
            {refresh.error.message}
          </p>
        )}

        {checks.length === 0 && (
          <p className="m-0 mt-5 text-[14px] text-[#a7b3c5]">
            This pull request has no checks yet.
          </p>
        )}
        <div className="mt-5 grid gap-4">
          {groups.map((group) => (
            <Group key={group.key} group={group} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Group({ group }: { group: CheckGroup }) {
  const runUrl = webUrl(group.url);

  return (
    <section
      aria-label={group.title}
      className="overflow-hidden rounded-xl border border-[#262c37] bg-[#12151b]"
    >
      <header className="flex items-center gap-2.5 border-b border-[#1d2128] px-4 py-3">
        {stateIcon[group.state]}
        <h3 className="m-0 min-w-0 truncate text-[15px] font-semibold text-white">{group.title}</h3>
        {group.subtitle && <span className="text-[13.5px] text-[#8e9bae]">{group.subtitle}</span>}
        {runUrl && (
          <a
            href={runUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="ml-auto inline-flex items-center gap-1 text-[13.5px] text-[#719bff] hover:text-[#d2e0ff]"
          >
            View run <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        )}
      </header>
      <ul className="m-0 list-none divide-y divide-[#1b2028] p-0">
        {group.checks.map((check, index) => (
          <CheckRow key={`${check.name}:${index}`} check={check} />
        ))}
      </ul>
    </section>
  );
}

/** How long a check ran, "Running" while it has not finished, or "" when GitHub gave no times. */
function runtime(check: PullRequestCheck): string {
  if (!check.started_at) return "";
  if (!check.completed_at) return check.status === "completed" ? "" : "Running";
  return formatDuration(
    new Date(check.completed_at).getTime() - new Date(check.started_at).getTime(),
  );
}

function CheckRow({ check }: { check: PullRequestCheck }) {
  const state = checkState(check);
  const hasOutput = check.summary.trim() !== "" || check.title.trim() !== "";
  const [open, setOpen] = useState(state === "failure" && hasOutput);
  const href = webUrl(check.html_url);
  const time = runtime(check);

  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-2.5 text-[14px] text-[#d7dfeb]">
        {stateIcon[state]}
        {hasOutput ? (
          <button
            type="button"
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit hover:text-white"
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight
              aria-hidden="true"
              className={`size-4 shrink-0 text-[#8e9bae] transition-transform ${open ? "rotate-90" : ""}`}
            />
            <span className="truncate">{check.name}</span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate">{check.name}</span>
        )}
        {time && <span className="text-[13.5px] text-[#a7b3c5]">{time}</span>}
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[13.5px] text-[#719bff] hover:text-[#d2e0ff]"
          >
            Details
          </a>
        )}
      </div>
      {open && hasOutput && (
        <div className="border-t border-[#1b2028] bg-[#0e1115] px-5 py-3">
          {check.title.trim() && (
            <p className="m-0 mb-2 text-[14px] font-semibold text-white">{check.title}</p>
          )}
          {check.summary.trim() && (
            <MarkdownView markdown={check.summary} className="pr-comment-body text-[14px]" />
          )}
        </div>
      )}
    </li>
  );
}
