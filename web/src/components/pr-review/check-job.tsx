import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, Clock, ExternalLink } from "lucide-react";
import { formatDuration, webUrl } from "../../lib/format";
import {
  logRows,
  parseAnsi,
  parseJobLog,
  stepRanges,
  type LogLine,
  type LogRow,
  type StepRange,
} from "../../lib/job-log";
import {
  checkState,
  type CheckJob,
  type CheckState,
  type JobStep,
  type PullRequestCheck,
} from "../../lib/pull-request-review";
import { checkJobQuery, checkLogQuery } from "../../queries/pull-request-review";
import { MarkdownView } from "../markdown-view";
import { Spinner } from "../skeleton";
import { CheckboxMark } from "./checkbox-mark";
import { CheckStateIcon } from "./checks-tab";

const POLL_MS = 5000;
const ROW_HEIGHT = 20;
const MAX_LOG_HEIGHT = 520;

/** The current time, refreshed every second while `active`, so a running job's clock ticks. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function elapsed(start: string | null, end: string | null, now: number): string {
  if (!start) return "";
  return formatDuration((end ? new Date(end).getTime() : now) - new Date(start).getTime());
}

/** A step's state in the same terms as a check's. */
function stepState(step: JobStep): CheckState {
  if (step.status !== "completed") return step.status === "in_progress" ? "pending" : "skipped";
  if (step.conclusion === "failure" || step.conclusion === "timed_out") return "failure";
  return step.conclusion === "skipped" || step.conclusion === "cancelled" ? "skipped" : "success";
}

/**
 * One check run as GitHub's Checks tab shows it: the job's state and clock, its annotations, and
 * its steps with their log. A running job refreshes every few seconds and follows its log.
 */
export function CheckJobPanel({
  check,
  projectKey,
  pullID,
  onOpenFile,
}: {
  check: PullRequestCheck;
  projectKey: string;
  pullID: number;
  onOpenFile: (path: string) => void;
}) {
  const client = useQueryClient();
  const job = useQuery({
    ...checkJobQuery(projectKey, pullID, check.id),
    refetchInterval: (query) =>
      query.state.status === "error" || (query.state.data?.status ?? check.status) === "completed"
        ? false
        : POLL_MS,
  });
  const status = job.data?.status ?? check.status;
  const running = status !== "completed";
  const hasSteps = job.data?.steps_status === "available";
  const log = useQuery({
    ...checkLogQuery(projectKey, pullID, check.id),
    enabled: hasSteps,
    refetchInterval: running ? POLL_MS : false,
  });
  const now = useNow(running);

  // Read the log once more when the job finishes, since GitHub completes it after the last step.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) {
      void client.invalidateQueries({
        queryKey: checkLogQuery(projectKey, pullID, check.id).queryKey,
      });
    }
    wasRunning.current = running;
  }, [running, client, projectKey, pullID, check.id]);

  const state = checkState({
    ...check,
    status,
    conclusion: job.data?.conclusion ?? check.conclusion,
  });
  const href = webUrl(check.html_url);
  const lines = useMemo(() => (log.data?.available ? parseJobLog(log.data.log) : []), [log.data]);
  const output = check.summary.trim() !== "" || check.title.trim() !== "";

  return (
    <section aria-label={check.name} className="min-w-0 flex-1">
      <header className="flex flex-wrap items-start gap-3 rounded-xl border border-[#262c37] bg-[#12151b] px-5 py-4">
        <span className="flex h-7 items-center">
          <CheckStateIcon state={state} className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 truncate text-[17px] leading-7 font-semibold text-white">
            {check.name}
          </h3>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 text-[13.5px] text-[#a7b3c5]">
            {check.workflow && <span>{check.workflow}</span>}
            <span>{statusText(status, job.data?.conclusion ?? check.conclusion)}</span>
            {(job.data?.started_at ?? check.started_at) && (
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden="true" className="size-3.5" />
                {elapsed(
                  job.data?.started_at ?? check.started_at,
                  job.data?.completed_at ?? check.completed_at,
                  now,
                )}
              </span>
            )}
          </p>
        </div>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2a2f39] px-3.5 py-1 text-[13.5px] font-medium text-[#b6c2d3] hover:bg-[#171a20] hover:text-white"
          >
            View on GitHub <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        )}
      </header>

      {job.isPending && <Spinner label="Loading the check" />}
      {job.error && (
        <p role="alert" className="m-0 mt-4 text-[14px] text-[#f2a9ae]">
          {job.error.message}
        </p>
      )}

      {job.data && job.data.annotations.length > 0 && (
        <Annotations job={job.data} onOpenFile={onOpenFile} />
      )}

      {output && (
        <div className="mt-4 rounded-xl border border-[#262c37] bg-[#12151b] px-5 py-4">
          {check.title.trim() && (
            <p className="m-0 mb-2 text-[14px] font-semibold text-white">{check.title}</p>
          )}
          {check.summary.trim() && (
            <MarkdownView markdown={check.summary} className="pr-comment-body text-[14px]" />
          )}
        </div>
      )}

      {job.data?.steps_status === "needs_actions_access" && (
        <Note>
          Steps and logs need the Super Sparrow GitHub App to have read access to Actions. Allow it
          in the app's permissions on GitHub, or open the run there.
        </Note>
      )}
      {job.data?.steps_status === "not_a_workflow_job" && (
        <Note>
          {check.source || "This app"} reported this check, so it has no steps or log here. Its
          output is above, and the full report is on GitHub.
        </Note>
      )}
      {hasSteps && job.data && (
        <Steps
          steps={job.data.steps}
          lines={lines}
          logPending={log.isPending}
          logAvailable={!!log.data?.available}
          truncated={!!log.data?.truncated}
          running={running}
          now={now}
        />
      )}
    </section>
  );
}

function statusText(status: string, conclusion: string): string {
  if (status === "queued" || status === "waiting" || status === "pending") return "Queued";
  if (status !== "completed") return "Running";
  return conclusion
    ? conclusion.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
    : "Completed";
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="m-0 mt-4 rounded-xl border border-[#3a3018] bg-[#1d190e] px-5 py-3 text-[14px] text-[#f2c464]">
      {children}
    </p>
  );
}

/**
 * An annotation's icon, drawn as filled shapes on a 16px grid so they stay sharp: a red circle
 * with a cross for a failure, an amber triangle for a warning, a blue circle with an "i" for a
 * notice. Outline icons scaled to 16px put their strokes between pixels and blur.
 */
function AnnotationIcon({ level }: { level: string }) {
  if (level === "warning") {
    return (
      <svg role="img" aria-label="Warning" viewBox="0 0 16 16" className="size-4 shrink-0">
        <path d="M8 1 15.5 14.5H0.5Z" fill="#f2c464" stroke="#f2c464" strokeLinejoin="round" />
        <rect x="7.25" y="5.5" width="1.5" height="5" rx="0.5" fill="#12151b" />
        <circle cx="8" cy="12.25" r="0.9" fill="#12151b" />
      </svg>
    );
  }
  if (level === "failure") {
    return (
      <svg role="img" aria-label="Failure" viewBox="0 0 16 16" className="size-4 shrink-0">
        <circle cx="8" cy="8" r="7" fill="#ff6b78" />
        <path d="M5.5 5.5l5 5m0-5l-5 5" stroke="#12151b" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg role="img" aria-label="Notice" viewBox="0 0 16 16" className="size-4 shrink-0">
      <circle cx="8" cy="8" r="7" fill="#719bff" />
      <rect x="7.25" y="7" width="1.5" height="4.5" rx="0.5" fill="#12151b" />
      <circle cx="8" cy="4.9" r="0.9" fill="#12151b" />
    </svg>
  );
}

function Annotations({ job, onOpenFile }: { job: CheckJob; onOpenFile: (path: string) => void }) {
  return (
    <section
      aria-label="Annotations"
      className="mt-4 overflow-hidden rounded-xl border border-[#262c37] bg-[#12151b]"
    >
      <h4 className="m-0 border-b border-[#1d2128] px-5 py-3 text-[14px] font-semibold text-white">
        Annotations <span className="font-normal text-[#a7b3c5]">{job.annotations.length}</span>
      </h4>
      <ul className="m-0 list-none divide-y divide-[#1b2028] p-0">
        {job.annotations.map((annotation, index) => (
          <li key={index} className="px-5 py-3 text-[14px]">
            <div className="flex items-center gap-2">
              <AnnotationIcon level={annotation.level} />
              <span className="font-semibold text-white">
                {annotation.title || annotation.level}
              </span>
            </div>
            <p className="m-0 mt-1 whitespace-pre-wrap text-[#c5cfdd]">{annotation.message}</p>
            <button
              type="button"
              className="mt-1 border-0 bg-transparent p-0 font-mono text-[13px] text-[#719bff] hover:text-[#d2e0ff]"
              onClick={() => onOpenFile(annotation.path)}
            >
              {annotation.path}:{annotation.start_line}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Steps({
  steps,
  lines,
  logPending,
  logAvailable,
  truncated,
  running,
  now,
}: {
  steps: JobStep[];
  lines: LogLine[];
  logPending: boolean;
  logAvailable: boolean;
  truncated: boolean;
  running: boolean;
  now: number;
}) {
  const ranges = useMemo(
    () => (lines.length > 0 ? stepRanges(lines, steps) : null),
    [lines, steps],
  );
  const [showTimes, setShowTimes] = useState(false);

  return (
    <section
      aria-label="Steps"
      className="mt-4 overflow-hidden rounded-xl border border-[#262c37] bg-[#12151b]"
    >
      <header className="flex items-center gap-3 border-b border-[#1d2128] px-5 py-3">
        <h4 className="m-0 flex-1 text-[14px] font-semibold text-white">Steps</h4>
        {logAvailable && (
          <button
            type="button"
            role="checkbox"
            aria-checked={showTimes}
            className="inline-flex items-center gap-2 border-0 bg-transparent p-0 text-[13.5px] text-[#a7b3c5] hover:text-white"
            onClick={() => setShowTimes(!showTimes)}
          >
            <CheckboxMark checked={showTimes} />
            Show timestamps
          </button>
        )}
      </header>
      {truncated && (
        <p className="m-0 border-b border-[#3a3018] bg-[#1d190e] px-5 py-2 text-[13.5px] text-[#f2c464]">
          The log is too long to show here. Open it on GitHub.
        </p>
      )}
      <ul className="m-0 list-none divide-y divide-[#1b2028] p-0">
        {steps.map((step) => (
          <StepRow
            key={step.number}
            step={step}
            range={ranges?.get(step.number) ?? null}
            lines={lines}
            now={now}
            showTimes={showTimes}
            followLog={running && step.status === "in_progress"}
            noLog={!logAvailable || ranges === null}
            logPending={logPending}
          />
        ))}
      </ul>
      {logAvailable && lines.length > 0 && ranges === null && (
        <FullLog lines={lines} showTimes={showTimes} follow={running} />
      )}
    </section>
  );
}

function StepRow({
  step,
  range,
  lines,
  now,
  showTimes,
  followLog,
  noLog,
  logPending,
}: {
  step: JobStep;
  range: StepRange | null;
  lines: LogLine[];
  now: number;
  showTimes: boolean;
  followLog: boolean;
  noLog: boolean;
  logPending: boolean;
}) {
  const state = stepState(step);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? (state === "failure" || state === "pending");
  const canOpen = state !== "skipped" && step.status !== "pending";

  return (
    <li>
      <button
        type="button"
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        className="flex w-full items-center gap-3 border-0 bg-transparent px-5 py-2.5 text-left text-[14px] text-[#d7dfeb] enabled:hover:bg-[#161a21] disabled:cursor-default disabled:opacity-100"
        onClick={() => setToggled(!open)}
      >
        <ChevronRight
          aria-hidden="true"
          className={`size-4 shrink-0 text-[#8e9bae] transition-transform ${canOpen ? "" : "invisible"} ${open ? "rotate-90" : ""}`}
        />
        <CheckStateIcon state={state} className="size-[18px]" />
        <span className="min-w-0 flex-1 truncate">{step.name}</span>
        <span className="text-[13.5px] text-[#a7b3c5]">
          {elapsed(step.started_at, step.completed_at, now)}
        </span>
      </button>
      {open && canOpen && (
        <div className="border-t border-[#1b2028] bg-[#0b0d10]">
          {range ? (
            <StepLog lines={lines} range={range} showTimes={showTimes} follow={followLog} />
          ) : noLog && logPending ? (
            <p className="m-0 px-5 py-3 text-[13.5px] text-[#8e9bae]">Waiting for the log…</p>
          ) : (
            <p className="m-0 px-5 py-3 text-[13.5px] text-[#8e9bae]">
              {noLog ? "The log is not available yet." : "This step wrote no output."}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function StepLog({
  lines,
  range,
  showTimes,
  follow,
}: {
  lines: LogLine[];
  range: StepRange;
  showTimes: boolean;
  follow: boolean;
}) {
  const [toggled, setToggled] = useState<ReadonlySet<number>>(new Set());
  const rows = useMemo(() => logRows(lines, range, toggled), [lines, range, toggled]);

  return (
    <LogView
      rows={rows}
      showTimes={showTimes}
      follow={follow}
      onToggleGroup={(number) =>
        setToggled((current) => {
          const next = new Set(current);
          if (next.has(number)) next.delete(number);
          else next.add(number);
          return next;
        })
      }
    />
  );
}

/** The whole log as one block, for a log whose lines could not be matched to the steps. */
function FullLog({
  lines,
  showTimes,
  follow,
}: {
  lines: LogLine[];
  showTimes: boolean;
  follow: boolean;
}) {
  return (
    <div className="border-t border-[#1d2128] bg-[#0b0d10]">
      <p className="m-0 px-5 py-2 text-[13.5px] font-semibold text-white">Full log</p>
      <StepLog
        lines={lines}
        range={{ from: 0, to: lines.length }}
        showTimes={showTimes}
        follow={follow}
      />
    </div>
  );
}

const rowClass: Record<LogLine["kind"], string> = {
  text: "text-[#d7dfeb]",
  command: "text-[#9fb6ff]",
  group: "font-semibold text-white",
  endgroup: "",
  error: "bg-[#2a1215] text-[#ff9aa2]",
  warning: "bg-[#2a2210] text-[#f2c464]",
  debug: "text-[#8e9bae]",
};

/** A virtual list of log rows that stays on the last line while a running log grows. */
function LogView({
  rows,
  showTimes,
  follow,
  onToggleGroup,
}: {
  rows: LogRow[];
  showTimes: boolean;
  follow: boolean;
  onToggleGroup: (number: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  useEffect(() => {
    if (follow && stuck.current && rows.length > 0) {
      virtualizer.scrollToIndex(rows.length - 1, { align: "end" });
    }
  }, [follow, rows.length, virtualizer]);

  return (
    <div
      ref={scroller}
      role="log"
      aria-label="Step log"
      className="overflow-auto overscroll-contain font-mono text-[13px]"
      style={{ height: Math.min(rows.length * ROW_HEIGHT + 8, MAX_LOG_HEIGHT) }}
      onScroll={(event) => {
        const element = event.currentTarget;
        stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
      }}
    >
      <div
        className="relative w-max min-w-full py-1"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!;
          return (
            <div
              key={`${row.line.number}`}
              className={`absolute left-0 flex w-full items-center leading-[20px] ${rowClass[row.line.kind]}`}
              style={{ top: item.start + 4, height: ROW_HEIGHT }}
            >
              <span className="w-12 shrink-0 pr-3 text-right text-[#6b7686] select-none">
                {row.line.number}
              </span>
              {showTimes && (
                <span className="w-[72px] shrink-0 text-[#6b7686] select-none">
                  {row.line.time.slice(11, 19)}
                </span>
              )}
              {row.group ? (
                <button
                  type="button"
                  aria-expanded={row.group.open}
                  className="flex items-center gap-1 border-0 bg-transparent p-0 text-left font-semibold text-inherit hover:text-[#d2e0ff]"
                  onClick={() => onToggleGroup(row.line.number)}
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={`size-4 shrink-0 transition-transform ${row.group.open ? "rotate-90" : ""}`}
                  />
                  {row.line.text}
                  {!row.group.open && row.group.size > 0 && (
                    <span className="ml-2 font-normal text-[#6b7686]">{row.group.size} lines</span>
                  )}
                </button>
              ) : (
                <span className={`whitespace-pre ${row.indent ? "pl-9" : "pl-5"}`}>
                  {parseAnsi(row.line.text).map((run, index) => (
                    <span key={index} className={run.className}>
                      {run.text}
                    </span>
                  ))}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
