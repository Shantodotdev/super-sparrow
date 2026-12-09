import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleSlash, CircleX, LoaderCircle } from "lucide-react";
import { formatDuration } from "../../lib/format";
import {
  checkGroupStateLabel,
  checkState,
  groupChecks,
  summarizeChecks,
  type CheckState,
  type PullRequestCheck,
  type PullRequestReview,
} from "../../lib/pull-request-review";
import { pullRequestChecksQuery, pullRequestReviewQuery } from "../../queries/pull-request-review";
import { CheckJobPanel } from "./check-job";

const POLL_MS = 6000;

/** The icon for a check or step state: a check, a cross, a spinner while running, or a slash. */
export function CheckStateIcon({ state, className }: { state: CheckState; className: string }) {
  switch (state) {
    case "success":
      return <CircleCheck aria-label="Passed" className={`${className} shrink-0 text-[#2ee68a]`} />;
    case "failure":
      return <CircleX aria-label="Failed" className={`${className} shrink-0 text-[#ff6b78]`} />;
    case "pending":
      return (
        <LoaderCircle
          aria-label="Running"
          className={`${className} shrink-0 animate-spin text-[#f2c464] motion-reduce:animate-none`}
        />
      );
    case "skipped":
      return (
        <CircleSlash aria-label="Skipped" className={`${className} shrink-0 text-[#8e9bae]`} />
      );
  }
}

/**
 * The pull request's checks as GitHub's Checks tab shows them: the workflows and their jobs on the
 * left, and the selected job's steps and log on the right. While anything runs, the list refreshes
 * every few seconds.
 */
export function ChecksTab({
  review,
  projectKey,
  pullID,
  selectedID,
  onSelect,
  onOpenFile,
}: {
  review: PullRequestReview;
  projectKey: string;
  pullID: number;
  selectedID: number | undefined;
  onSelect: (checkID: number) => void;
  onOpenFile: (path: string) => void;
}) {
  const client = useQueryClient();
  const live = useQuery({
    ...pullRequestChecksQuery(projectKey, pullID),
    refetchInterval: (query) =>
      summarizeChecks(query.state.data?.checks ?? review.detail.checks) === "pending"
        ? POLL_MS
        : false,
  });
  const checks = live.data?.checks ?? review.detail.checks;
  const summary = summarizeChecks(checks);
  const groups = useMemo(() => groupChecks(checks), [checks]);

  // The page header and tab dot read the pull request, so refresh it once the checks settle.
  const settled = summary !== "pending" && !!live.data;
  useEffect(() => {
    if (settled) {
      void client.invalidateQueries({
        queryKey: pullRequestReviewQuery(projectKey, pullID).queryKey,
      });
    }
  }, [settled, summary, client, projectKey, pullID]);

  const counts = (["failure", "pending", "skipped", "success"] as const)
    .map((state) => ({
      state,
      count: checks.filter((check) => checkState(check) === state).length,
    }))
    .filter((entry) => entry.count > 0);
  const selected =
    checks.find((check) => check.id === selectedID && check.id > 0) ??
    groups.flatMap((group) => group.checks).find((check) => check.id > 0);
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
      <div className="mx-auto max-w-400 px-6 py-6">
        <section
          aria-label="Checks summary"
          className="flex flex-wrap items-start gap-3 rounded-xl border border-[#262c37] bg-[#12151b] px-5 py-4"
        >
          {summary !== "none" && (
            <span className="flex h-6 items-center">
              <CheckStateIcon
                state={summary === "pending" ? "pending" : summary}
                className="size-[22px]"
              />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-[16px] leading-6 font-semibold text-white">{headline}</h2>
            {counts.length > 0 && (
              <p className="m-0 mt-1 text-[14px] text-[#a7b3c5]">
                {counts
                  .map((entry) => `${entry.count} ${checkGroupStateLabel[entry.state]}`)
                  .join(", ")}
              </p>
            )}
          </div>
        </section>

        {checks.length === 0 && (
          <p className="m-0 mt-5 text-[14px] text-[#a7b3c5]">
            This pull request has no checks yet.
          </p>
        )}
        {checks.length > 0 && (
          <div className="mt-5 flex flex-col gap-5 min-[900px]:flex-row min-[900px]:items-start">
            <nav
              aria-label="Workflows and jobs"
              className="w-full shrink-0 min-[900px]:sticky min-[900px]:top-0 min-[900px]:w-[300px]"
            >
              {groups.map((group) => (
                <section key={group.key} aria-label={group.title} className="mb-4">
                  <h3 className="m-0 mb-1.5 flex items-center gap-2 px-2 text-[13.5px] font-semibold text-[#a7b3c5]">
                    <span className="truncate">{group.title}</span>
                    {group.subtitle && (
                      <span className="font-normal text-[#6b7686]">{group.subtitle}</span>
                    )}
                  </h3>
                  <ul className="m-0 list-none p-0">
                    {group.checks.map((check, index) => (
                      <JobItem
                        key={`${check.id}:${index}`}
                        check={check}
                        selected={check.id === selected?.id}
                        onSelect={onSelect}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </nav>
            {selected ? (
              <CheckJobPanel
                key={selected.id}
                check={checks.find((check) => check.id === selected.id) ?? selected}
                projectKey={projectKey}
                pullID={pullID}
                onOpenFile={onOpenFile}
              />
            ) : (
              <p className="m-0 text-[14px] text-[#a7b3c5]">
                These checks were reported as commit statuses, so they have no steps or log here.
                Use their Details link on GitHub.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function JobItem({
  check,
  selected,
  onSelect,
}: {
  check: PullRequestCheck;
  selected: boolean;
  onSelect: (checkID: number) => void;
}) {
  const duration =
    check.started_at && check.completed_at
      ? formatDuration(
          new Date(check.completed_at).getTime() - new Date(check.started_at).getTime(),
        )
      : "";

  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        disabled={check.id <= 0}
        className={`flex w-full items-center gap-2.5 rounded-lg border-0 px-2.5 py-2 text-left text-[14px] disabled:cursor-default disabled:opacity-100 ${
          selected
            ? "bg-[#1a2133] text-white"
            : "bg-transparent text-[#c5cfdd] enabled:hover:bg-[#14181e]"
        }`}
        onClick={() => onSelect(check.id)}
      >
        <CheckStateIcon state={checkState(check)} className="size-[18px]" />
        <span className="min-w-0 flex-1 truncate">{check.name}</span>
        {duration && <span className="text-[13px] text-[#8e9bae]">{duration}</span>}
      </button>
    </li>
  );
}
