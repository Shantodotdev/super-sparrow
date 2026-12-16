import { addDays } from "date-fns";
import { formatDuration, formatMinutes, toDateKey } from "./personal-parse";
import type {
  CalendarCommitment,
  PersonalPriority,
  PersonalTask,
  PersonalView,
  PlanProposalChange,
  PlanningStrategy,
} from "./personal-types";

export const personalPriorities: PersonalPriority[] = ["urgent", "high", "medium", "low"];

export const personalPriorityLabel: Record<PersonalPriority, string> = {
  "": "No priority",
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const personalPriorityColor: Record<PersonalPriority, string> = {
  "": "text-[#6f7d92]",
  urgent: "text-[#f38b8b]",
  high: "text-[#f2a65a]",
  medium: "text-[#f2c464]",
  low: "text-[#6395ff]",
};

export const recurrenceLabel: Record<string, string> = {
  "": "Does not repeat",
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Every week",
  monthly: "Every month",
};

const priorityWeight: Record<PersonalPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
  "": 0,
};

/** Returns whether an active task is overdue relative to `todayKey`. */
export function isTaskOverdue(task: PersonalTask, todayKey: string): boolean {
  if (task.completed) return false;
  if (task.dueDate && task.dueDate < todayKey) return true;
  if (task.scheduledDate && task.scheduledDate < todayKey) return true;
  return false;
}

/** Checks whether a task belongs in the requested personal planning view. */
export function matchesPersonalView(
  task: PersonalTask,
  view: PersonalView,
  now: Date = new Date(),
): boolean {
  const todayKey = toDateKey(now);
  const tomorrowKey = toDateKey(addDays(now, 1));

  switch (view) {
    case "inbox":
      return !task.someday && task.listId === "inbox" && !task.scheduledDate && !task.dueDate;
    case "today":
      return (
        !task.someday &&
        (task.scheduledDate === todayKey ||
          task.dueDate === todayKey ||
          isTaskOverdue(task, todayKey))
      );
    case "tomorrow":
      return !task.someday && (task.scheduledDate === tomorrowKey || task.dueDate === tomorrowKey);
    case "upcoming": {
      const target = task.scheduledDate ?? task.dueDate;
      return !task.someday && target !== null && target >= todayKey;
    }
    case "important":
      return task.important || task.priority === "urgent";
    case "someday":
      return task.someday;
    case "all":
      return true;
  }
}

/** Counts open tasks across each primary view for sidebar and view-rail badges. */
export function countPersonalViews(
  tasks: PersonalTask[],
  now: Date = new Date(),
): Record<PersonalView, number> {
  const open = tasks.filter((task) => !task.completed);
  return {
    inbox: open.filter((task) => matchesPersonalView(task, "inbox", now)).length,
    today: open.filter((task) => matchesPersonalView(task, "today", now)).length,
    tomorrow: open.filter((task) => matchesPersonalView(task, "tomorrow", now)).length,
    upcoming: open.filter((task) => matchesPersonalView(task, "upcoming", now)).length,
    important: open.filter((task) => matchesPersonalView(task, "important", now)).length,
    someday: open.filter((task) => matchesPersonalView(task, "someday", now)).length,
    all: open.length,
  };
}

export type TimeInterval = { start: number; end: number };

/** Computes available focus intervals within [workStart, workEnd] after subtracting busy intervals. */
export function findFreeFocusSlots(
  busy: TimeInterval[],
  workStart: number = 9 * 60,
  workEnd: number = 18 * 60,
  minSlotMinutes: number = 30,
): TimeInterval[] {
  const sorted = busy
    .map((slot) => ({
      start: Math.max(workStart, slot.start),
      end: Math.min(workEnd, slot.end),
    }))
    .filter((slot) => slot.end > slot.start)
    .sort((a, b) => a.start - b.start);

  const merged: TimeInterval[] = [];
  for (const slot of sorted) {
    const prev = merged.at(-1);
    if (prev && slot.start <= prev.end) {
      prev.end = Math.max(prev.end, slot.end);
    } else {
      merged.push({ ...slot });
    }
  }

  const free: TimeInterval[] = [];
  let cursor = workStart;
  for (const slot of merged) {
    if (slot.start - cursor >= minSlotMinutes) {
      free.push({ start: cursor, end: slot.start });
    }
    cursor = Math.max(cursor, slot.end);
  }
  if (workEnd - cursor >= minSlotMinutes) {
    free.push({ start: cursor, end: workEnd });
  }
  return free;
}

/**
 * Generates an agent-assisted daily schedule proposal without mutating any task or shared issue.
 * Considers overdue tasks, due-today deadlines, important tasks, calendar commitments, and focus strategy.
 */
export function buildDailyPlanProposal({
  tasks,
  commitments,
  dateKey,
  strategy = "balanced",
  workStart = 9 * 60,
  workEnd = 18 * 60,
  includeAlreadyScheduled = false,
}: {
  tasks: PersonalTask[];
  commitments: CalendarCommitment[];
  dateKey: string;
  strategy?: PlanningStrategy;
  workStart?: number;
  workEnd?: number;
  includeAlreadyScheduled?: boolean;
}): {
  changes: PlanProposalChange[];
  unplacedTaskIds: string[];
  freeSlotsBefore: TimeInterval[];
  totalFocusMinutes: number;
} {
  const dayCommitments = commitments.filter((item) => item.date === dateKey);
  const lockedTasks = includeAlreadyScheduled
    ? []
    : tasks.filter(
        (task) =>
          !task.completed && task.scheduledDate === dateKey && task.scheduledStartMinutes !== null,
      );

  const busy: TimeInterval[] = [
    ...dayCommitments.map((item) => ({
      start: item.startMinutes,
      end: item.startMinutes + item.durationMinutes,
    })),
    ...lockedTasks.map((task) => ({
      start: task.scheduledStartMinutes!,
      end: task.scheduledStartMinutes! + task.estimatedMinutes,
    })),
  ];

  const freeSlotsBefore = findFreeFocusSlots(busy, workStart, workEnd, 15);
  const available = freeSlotsBefore.map((slot) => ({ ...slot }));

  const candidates = tasks
    .filter((task) => {
      if (task.completed || task.someday) return false;
      if (
        !includeAlreadyScheduled &&
        task.scheduledDate === dateKey &&
        task.scheduledStartMinutes !== null
      ) {
        return false;
      }
      const overdue = isTaskOverdue(task, dateKey);
      const dueToday = task.dueDate === dateKey;
      const plannedTodayUnblocked =
        task.scheduledDate === dateKey && task.scheduledStartMinutes === null;
      const inboxOrImportant =
        task.important || task.priority === "urgent" || task.priority === "high";
      return overdue || dueToday || plannedTodayUnblocked || inboxOrImportant;
    })
    .sort((a, b) => {
      const aOverdue = isTaskOverdue(a, dateKey) ? 1 : 0;
      const bOverdue = isTaskOverdue(b, dateKey) ? 1 : 0;
      if (aOverdue !== bOverdue) return bOverdue - aOverdue;

      const aDue = a.dueDate === dateKey ? 1 : 0;
      const bDue = b.dueDate === dateKey ? 1 : 0;
      if (aDue !== bDue) return bDue - aDue;

      if (strategy === "deep-work-first" && a.estimatedMinutes !== b.estimatedMinutes) {
        return b.estimatedMinutes - a.estimatedMinutes;
      }
      if (strategy === "quick-wins" && a.estimatedMinutes !== b.estimatedMinutes) {
        return a.estimatedMinutes - b.estimatedMinutes;
      }

      const pDiff = priorityWeight[b.priority] - priorityWeight[a.priority];
      if (pDiff !== 0) return pDiff;

      const impDiff = Number(b.important) - Number(a.important);
      if (impDiff !== 0) return impDiff;

      return a.createdAt.localeCompare(b.createdAt);
    });

  const changes: PlanProposalChange[] = [];
  const unplacedTaskIds: string[] = [];

  for (const task of candidates) {
    const duration = Math.max(15, task.estimatedMinutes || 30);
    const slotIndex = available.findIndex((slot) => slot.end - slot.start >= duration);
    if (slotIndex === -1) {
      unplacedTaskIds.push(task.id);
      continue;
    }

    const slot = available[slotIndex]!;
    const start = slot.start;
    const buffer = duration >= 45 && slot.end - (start + duration) >= 15 ? 15 : 0;
    slot.start = start + duration + buffer;
    if (slot.end - slot.start < 15) {
      available.splice(slotIndex, 1);
    }

    const reasons: string[] = [];
    if (isTaskOverdue(task, dateKey)) reasons.push("Carrying over unfinished work");
    else if (task.dueDate === dateKey) reasons.push("Due today");
    else if (task.important || task.priority === "urgent") reasons.push("High priority focus");
    else reasons.push("Fits open focus window");

    if (strategy === "deep-work-first" && duration >= 60) {
      reasons.push(`protected ${formatDuration(duration)} deep block`);
    } else if (strategy === "quick-wins" && duration <= 30) {
      reasons.push("quick win early");
    }
    if (task.linkedRef) {
      reasons.push(`linked to ${task.linkedRef.key}`);
    }

    changes.push({
      taskId: task.id,
      taskTitle: task.title,
      fromDate: task.scheduledDate,
      fromStartMinutes: task.scheduledStartMinutes,
      toDate: dateKey,
      toStartMinutes: start,
      durationMinutes: duration,
      reason: reasons.join(" · "),
      linkedKey: task.linkedRef?.key,
    });
  }

  const totalFocusMinutes = changes.reduce((sum, item) => sum + item.durationMinutes, 0);

  return { changes, unplacedTaskIds, freeSlotsBefore, totalFocusMinutes };
}

/** Summarizes a person's week for the quick assistant summary panel. */
export function summarizeWeek(tasks: PersonalTask[], now: Date = new Date()) {
  const todayKey = toDateKey(now);
  const weekEndKey = toDateKey(addDays(now, 6));
  const completedCount = tasks.filter((t) => t.completed).length;
  const openCount = tasks.filter((t) => !t.completed).length;
  const overdueCount = tasks.filter((t) => isTaskOverdue(t, todayKey)).length;
  const scheduledThisWeek = tasks.filter(
    (t) =>
      !t.completed &&
      t.scheduledDate !== null &&
      t.scheduledDate >= todayKey &&
      t.scheduledDate <= weekEndKey,
  );
  const scheduledMinutes = scheduledThisWeek.reduce((sum, t) => sum + t.estimatedMinutes, 0);
  const nextFreeHint = `${scheduledThisWeek.length} tasks blocked (${formatDuration(scheduledMinutes)})`;

  return {
    completedCount,
    openCount,
    overdueCount,
    scheduledCount: scheduledThisWeek.length,
    scheduledMinutes,
    summaryLine: `${completedCount} completed · ${openCount} open · ${overdueCount} overdue · ${nextFreeHint}`,
  };
}

export { formatMinutes };
