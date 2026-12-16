import { useEffect, useMemo, useState } from "react";
import {
  formatDuration,
  formatMinutes,
  formatTimeRange,
  toDateKey,
} from "../../lib/personal-parse";
import { buildDailyPlanProposal, summarizeWeek } from "../../lib/personal-planner";
import type {
  CalendarCommitment,
  PersonalTask,
  PlanProposalChange,
  PlanningStrategy,
} from "../../lib/personal-types";
import type { Issue } from "../../lib/types";
import { Icon } from "../icon";
import { Modal } from "../modal";

type DailyPlannerModalProps = {
  open: boolean;
  onClose: () => void;
  dateKey?: string;
  tasks: PersonalTask[];
  commitments: CalendarCommitment[];
  assignedSharedIssues: Issue[];
  onApply: (changes: PlanProposalChange[]) => void;
  onAddLinkedIssueTask: (issue: Issue) => void;
  onMoveUnfinished: () => void;
};

const strategyOptions: Array<{ id: PlanningStrategy; label: string; hint: string }> = [
  { id: "balanced", label: "Balanced", hint: "Overdue & due today first, steady cadence" },
  { id: "deep-work-first", label: "Deep work first", hint: "Protect longer blocks early" },
  { id: "quick-wins", label: "Quick wins", hint: "Clear short tasks first for momentum" },
];

const hoursPresets = [
  { id: "early", label: "08:00 – 17:00", start: 8 * 60, end: 17 * 60 },
  { id: "standard", label: "09:00 – 18:00", start: 9 * 60, end: 18 * 60 },
  { id: "late", label: "10:00 – 19:00", start: 10 * 60, end: 19 * 60 },
] as const;

/**
 * Agent-assisted daily planning dialog: previews proposed schedule changes around fixed
 * commitments, lets the user adjust or regenerate, and applies atomically with full undo.
 */
export function DailyPlannerModal({
  open,
  onClose,
  dateKey = toDateKey(new Date()),
  tasks,
  commitments,
  assignedSharedIssues,
  onApply,
  onAddLinkedIssueTask,
  onMoveUnfinished,
}: DailyPlannerModalProps) {
  const [strategy, setStrategy] = useState<PlanningStrategy>("balanced");
  const [hoursPreset, setHoursPreset] = useState<(typeof hoursPresets)[number]["id"]>("standard");
  const [replanExisting, setReplanExisting] = useState(false);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [startOffsets, setStartOffsets] = useState<Record<string, number>>({});

  const preset = hoursPresets.find((item) => item.id === hoursPreset) ?? hoursPresets[1];

  const proposal = useMemo(
    () =>
      buildDailyPlanProposal({
        tasks,
        commitments,
        dateKey,
        strategy,
        workStart: preset.start,
        workEnd: preset.end,
        includeAlreadyScheduled: replanExisting,
      }),
    [tasks, commitments, dateKey, strategy, preset.start, preset.end, replanExisting],
  );

  useEffect(() => {
    setExcludedIds([]);
    setStartOffsets({});
  }, [strategy, hoursPreset, replanExisting, open]);

  const adjustedChanges = useMemo(
    () =>
      proposal.changes
        .filter((item) => !excludedIds.includes(item.taskId))
        .map((item) => {
          const offset = startOffsets[item.taskId] ?? 0;
          const clampedStart = Math.max(
            6 * 60,
            Math.min(22 * 60 - item.durationMinutes, item.toStartMinutes + offset),
          );
          return { ...item, toStartMinutes: clampedStart };
        }),
    [proposal.changes, excludedIds, startOffsets],
  );

  const weekSummary = useMemo(() => summarizeWeek(tasks), [tasks]);
  const linkedKeys = useMemo(
    () => new Set(tasks.map((t) => t.linkedRef?.key).filter(Boolean)),
    [tasks],
  );
  const unlinkedAssigned = assignedSharedIssues
    .filter((issue) => issue.status !== "done" && issue.status !== "canceled")
    .filter((issue) => !linkedKeys.has(issue.key))
    .slice(0, 4);

  const dayCommitments = commitments.filter((item) => item.date === dateKey);

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Plan my day"
      className="flex max-h-[86vh] w-[min(100%,760px)] flex-col overflow-hidden rounded-2xl border border-[#2d3442] bg-[#101319] shadow-[0_24px_80px_#000c]"
    >
      <div className="flex items-start justify-between gap-4 border-b border-[#1f242e] px-6 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-lg border border-[#34498a] bg-[#162242] text-[#8ba7ff]">
              <Icon name="sparkles" className="size-4" />
            </span>
            <h2 className="text-[17px] font-semibold text-[#edf0f6]">
              Agent-assisted daily planner
            </h2>
          </div>
          <p className="mt-1 text-[13px] text-[#94a3b8]">
            Previews a schedule for <strong className="text-[#dce4f2]">{dateKey}</strong> around
            your commitments. Nothing changes until you apply, and every apply can be undone.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close daily planner"
          className="grid size-8 place-items-center rounded-lg border-0 bg-transparent text-[#8290a5] hover:bg-[#1c212b] hover:text-white"
        >
          <Icon name="x" className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {/* Controls row */}
        <div className="grid grid-cols-[1fr_auto] items-end gap-4 max-[700px]:grid-cols-1">
          <div>
            <span className="mb-1.5 block text-[11px] font-medium tracking-wide text-[#8290a5] uppercase">
              Planning strategy
            </span>
            <div className="grid grid-cols-3 gap-2 max-[600px]:grid-cols-1">
              {strategyOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setStrategy(option.id)}
                  className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                    strategy === option.id
                      ? "border-[#4b6de0] bg-[#152140] text-[#edf0f6]"
                      : "border-[#232934] bg-[#0c0e13] text-[#9ba9be] hover:border-[#343d4d]"
                  }`}
                >
                  <div className="text-[13px] font-medium">{option.label}</div>
                  <div className="mt-0.5 text-[11px] text-[#7f8ea3]">{option.hint}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-[11px] font-medium tracking-wide text-[#8290a5] uppercase">
              Focus hours
            </span>
            <select
              aria-label="Working focus hours"
              value={hoursPreset}
              onChange={(event) =>
                setHoursPreset(event.target.value as (typeof hoursPresets)[number]["id"])
              }
              className="h-9 rounded-lg border border-[#2c3340] bg-[#0b0d11] px-3 text-[12px] text-[#e2e7f0]"
            >
              {hoursPresets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <label className="m-0 flex cursor-pointer items-center gap-2 text-[12px] font-normal text-[#9ba9be]">
              <input
                type="checkbox"
                checked={replanExisting}
                onChange={(event) => setReplanExisting(event.target.checked)}
                className="size-3.5 rounded border-[#3b4557]"
              />
              Re-optimize existing blocks
            </label>
          </div>
        </div>

        {/* Context strip: Commitments, Free focus time, Week summary */}
        <div className="grid grid-cols-3 gap-2.5 max-[700px]:grid-cols-1">
          <div className="rounded-xl border border-[#202631] bg-[#0c0f14] p-3">
            <div className="text-[11px] font-medium text-[#8290a5]">Calendar commitments</div>
            <div className="mt-1 text-[13px] font-medium text-[#dce4f2]">
              {dayCommitments.length
                ? dayCommitments
                    .map((c) => `${formatMinutes(c.startMinutes)} ${c.title}`)
                    .join(" · ")
                : "No fixed meetings"}
            </div>
          </div>
          <div className="rounded-xl border border-[#202631] bg-[#0c0f14] p-3">
            <div className="text-[11px] font-medium text-[#8290a5]">Open focus windows</div>
            <div className="mt-1 text-[13px] font-medium text-[#6be0ad]">
              {proposal.freeSlotsBefore.length
                ? proposal.freeSlotsBefore
                    .map((s) => `${formatMinutes(s.start)}–${formatMinutes(s.end)}`)
                    .join(", ")
                : "Fully booked"}
            </div>
          </div>
          <div className="rounded-xl border border-[#202631] bg-[#0c0f14] p-3">
            <div className="text-[11px] font-medium text-[#8290a5]">This week</div>
            <div className="mt-1 text-[12px] leading-snug text-[#b9c6d8]">
              {weekSummary.summaryLine}
            </div>
          </div>
        </div>

        {/* Proposed changes preview */}
        <section>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="m-0 text-[12px] font-semibold tracking-wide text-[#94a3b8] uppercase">
              Proposed schedule preview ({adjustedChanges.length} of {proposal.changes.length})
            </h3>
            <div className="flex items-center gap-2">
              {weekSummary.overdueCount > 0 && (
                <button
                  type="button"
                  onClick={onMoveUnfinished}
                  className="rounded-full border border-[#2e3c5e] bg-[#131d33] px-2.5 py-1 text-[11px] font-medium text-[#95b4ff] hover:bg-[#1a2847]"
                >
                  Move {weekSummary.overdueCount} unfinished to Today
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const order: PlanningStrategy[] = ["balanced", "deep-work-first", "quick-wins"];
                  const next = order[(order.indexOf(strategy) + 1) % order.length]!;
                  setStrategy(next);
                }}
                className="rounded-full border border-[#2c3340] bg-[#141820] px-2.5 py-1 text-[11px] font-medium text-[#c5cfdd] hover:bg-[#1d232e]"
              >
                Regenerate
              </button>
            </div>
          </div>

          {proposal.changes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#2b3039] bg-[#0c0e12] px-5 py-8 text-center">
              <p className="text-[14px] font-medium text-[#dce4f2]">
                Everything eligible is already scheduled for {dateKey}.
              </p>
              <p className="mt-1 text-[12px] text-[#8a99af]">
                Turn on &ldquo;Re-optimize existing blocks&rdquo; or add unscheduled tasks to build
                a new plan.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {proposal.changes.map((change) => {
                const included = !excludedIds.includes(change.taskId);
                const offset = startOffsets[change.taskId] ?? 0;
                const displayStart = Math.max(
                  6 * 60,
                  Math.min(22 * 60 - change.durationMinutes, change.toStartMinutes + offset),
                );
                return (
                  <div
                    key={change.taskId}
                    className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      included
                        ? "border-[#28344d] bg-[#111724]"
                        : "border-[#1f242d] bg-[#0c0e12] opacity-55"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={included}
                      aria-label={`Include ${change.taskTitle}`}
                      onChange={() =>
                        setExcludedIds((ids) =>
                          ids.includes(change.taskId)
                            ? ids.filter((id) => id !== change.taskId)
                            : [...ids, change.taskId],
                        )
                      }
                      className="size-4 shrink-0 rounded border-[#3f4b61]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-[#edf0f6]">
                          {change.taskTitle}
                        </span>
                        {change.linkedKey && (
                          <span className="rounded-full border border-[#2c3b5e] bg-[#131b2e] px-2 py-0.5 text-[10px] font-medium text-[#95b4ff]">
                            {change.linkedKey}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#8998ae]">{change.reason}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!included}
                        onClick={() =>
                          setStartOffsets((prev) => ({
                            ...prev,
                            [change.taskId]: (prev[change.taskId] ?? 0) - 15,
                          }))
                        }
                        aria-label={`Shift ${change.taskTitle} 15 minutes earlier`}
                        className="rounded-md border border-[#2a3140] bg-[#141821] px-1.5 py-0.5 text-[11px] text-[#a5b4c9] hover:bg-[#1e2431]"
                      >
                        -15m
                      </button>
                      <span className="min-w-[104px] rounded-full border border-[#2a4177] bg-[#14203c] px-2.5 py-1 text-center text-[12px] font-medium text-[#9cb8ff] tabular-nums">
                        {formatTimeRange(displayStart, change.durationMinutes)}
                      </span>
                      <button
                        type="button"
                        disabled={!included}
                        onClick={() =>
                          setStartOffsets((prev) => ({
                            ...prev,
                            [change.taskId]: (prev[change.taskId] ?? 0) + 15,
                          }))
                        }
                        aria-label={`Shift ${change.taskTitle} 15 minutes later`}
                        className="rounded-md border border-[#2a3140] bg-[#141821] px-1.5 py-0.5 text-[11px] text-[#a5b4c9] hover:bg-[#1e2431]"
                      >
                        +15m
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {proposal.unplacedTaskIds.length > 0 && (
            <p className="mt-2 text-[12px] text-[#f2c464]">
              {proposal.unplacedTaskIds.length} additional candidate{" "}
              {proposal.unplacedTaskIds.length === 1 ? "task did" : "tasks did"} not fit into your
              remaining focus hours today.
            </p>
          )}
        </section>

        {/* Assigned shared issues available to pull in without modifying team data */}
        {unlinkedAssigned.length > 0 && (
          <section className="rounded-xl border border-[#202631] bg-[#0c0f14] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="m-0 text-[12px] font-semibold tracking-wide text-[#94a3b8] uppercase">
                Assigned shared issues not yet in your day
              </h3>
              <span className="text-[11px] text-[#78879c]">
                Creates a private linked task; shared issue stays untouched
              </span>
            </div>
            <div className="grid gap-1.5">
              {unlinkedAssigned.map((issue) => (
                <div
                  key={issue.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#1d222c] bg-[#101319] px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="mr-2 font-mono text-[12px] text-[#8ba7ff]">{issue.key}</span>
                    <span className="truncate text-[13px] text-[#dbe3f0]">{issue.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddLinkedIssueTask(issue)}
                    className="shrink-0 rounded-full border border-[#2d3d64] bg-[#131d35] px-2.5 py-1 text-[11px] font-medium text-[#9cb8ff] hover:bg-[#1b294a]"
                  >
                    + Add to planner
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[#1f242e] bg-[#0c0f14] px-6 py-4">
        <span className="text-[12px] text-[#8b9ab0]">
          {adjustedChanges.length > 0
            ? `${adjustedChanges.length} blocks · ${formatDuration(adjustedChanges.reduce((sum, item) => sum + item.durationMinutes, 0))} focused work`
            : "No changes selected"}
        </span>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#303641] bg-[#14171c] px-4 py-2 text-[13px] font-[550] text-[#dce4f2] hover:bg-[#20242b]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={adjustedChanges.length === 0}
            onClick={() => {
              onApply(adjustedChanges);
              onClose();
            }}
            className="inline-flex items-center gap-2 rounded-full border border-[#5f7fff] bg-[#2455eb] px-4 py-2 text-[13px] font-[550] text-white shadow-[0_4px_14px_#2455eb38,inset_0_1px_#ffffff24] transition-colors hover:border-[#89a0ff] hover:bg-[#3566f6] disabled:opacity-40"
          >
            <Icon name="sparkles" className="size-3.5" />
            Apply schedule
          </button>
        </div>
      </div>
    </Modal>
  );
}
