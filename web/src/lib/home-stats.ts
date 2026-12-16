import { addDays } from "date-fns";
import { issuePriorities, issueStatuses } from "./issue-status";
import { toDateKey } from "./personal-parse";
import type { PersonalTask } from "./personal-types";
import type { Issue } from "./types";

export type DayCount = { date: string; issues: number; tasks: number };

/** Counts finished issues and personal tasks for each of the last `days` local days, oldest first. */
export function completionsByDay(
  issues: Issue[],
  tasks: PersonalTask[],
  now: Date,
  days: number,
): DayCount[] {
  const counts = Array.from({ length: days }, (_, index) => ({
    date: toDateKey(addDays(now, index - days + 1)),
    issues: 0,
    tasks: 0,
  }));
  const byDate = new Map(counts.map((day) => [day.date, day]));

  for (const issue of issues) {
    if (issue.status !== "done" || !issue.completed_at) continue;
    const day = byDate.get(toDateKey(new Date(issue.completed_at)));
    if (day) day.issues += 1;
  }
  for (const task of tasks) {
    if (!task.completed || !task.completedAt) continue;
    const day = byDate.get(toDateKey(new Date(task.completedAt)));
    if (day) day.tasks += 1;
  }

  return counts;
}

/** Orders issues by status as the issue list does, then by priority, then most recently updated. */
export function sortOpenIssues(issues: Issue[]): Issue[] {
  const priorityRank = (issue: Issue) =>
    issue.priority ? issuePriorities.indexOf(issue.priority) : issuePriorities.length;

  return [...issues].sort(
    (a, b) =>
      issueStatuses.indexOf(a.status) - issueStatuses.indexOf(b.status) ||
      priorityRank(a) - priorityRank(b) ||
      b.updated_at.localeCompare(a.updated_at),
  );
}
