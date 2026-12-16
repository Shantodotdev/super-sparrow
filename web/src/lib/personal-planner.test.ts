import { describe, expect, test } from "bun:test";
import { buildDailyPlanProposal, countPersonalViews, findFreeFocusSlots } from "./personal-planner";
import type { CalendarCommitment, PersonalTask } from "./personal-types";

function makeTask(overrides: Partial<PersonalTask>): PersonalTask {
  return {
    id: overrides.id ?? "t-1",
    title: overrides.title ?? "Task",
    notes: "",
    completed: false,
    completedAt: null,
    important: false,
    someday: false,
    priority: "",
    listId: "inbox",
    tags: [],
    dueDate: null,
    scheduledDate: null,
    scheduledStartMinutes: null,
    estimatedMinutes: 30,
    recurrence: "",
    reminderTime: null,
    subtasks: [],
    linkedRef: null,
    createdAt: "2026-12-16T08:00:00Z",
    updatedAt: "2026-12-16T08:00:00Z",
    ...overrides,
  };
}

describe("personal planner", () => {
  const today = new Date(2026, 11, 16, 9, 0, 0);
  const todayKey = "2026-12-16";

  test("finds free focus windows around busy blocks", () => {
    const free = findFreeFocusSlots(
      [
        { start: 10 * 60, end: 11 * 60 },
        { start: 13 * 60, end: 14 * 60 + 30 },
      ],
      9 * 60,
      17 * 60,
    );

    expect(free).toEqual([
      { start: 9 * 60, end: 10 * 60 },
      { start: 11 * 60, end: 13 * 60 },
      { start: 14 * 60 + 30, end: 17 * 60 },
    ]);
  });

  test("proposes non-overlapping slots respecting calendar commitments without mutating input", () => {
    const tasks: PersonalTask[] = [
      makeTask({ id: "overdue", title: "Carryover", dueDate: "2026-12-15", estimatedMinutes: 30 }),
      makeTask({
        id: "deep",
        title: "Spec writing",
        dueDate: todayKey,
        estimatedMinutes: 60,
        priority: "high",
      }),
      makeTask({ id: "someday", title: "Later idea", someday: true, estimatedMinutes: 60 }),
    ];
    const commitments: CalendarCommitment[] = [
      {
        id: "c-1",
        title: "Standup",
        date: todayKey,
        startMinutes: 9 * 60 + 30,
        durationMinutes: 30,
        source: "meeting",
      },
    ];

    const proposal = buildDailyPlanProposal({
      tasks,
      commitments,
      dateKey: todayKey,
      workStart: 9 * 60,
      workEnd: 12 * 60,
    });

    expect(proposal.changes.map((c) => c.taskId)).toEqual(["overdue", "deep"]);
    expect(proposal.changes[0]!.toStartMinutes).toBe(9 * 60);
    expect(proposal.changes[1]!.toStartMinutes).toBe(10 * 60);
    expect(tasks[0]!.scheduledStartMinutes).toBeNull();
    expect(tasks[1]!.scheduledStartMinutes).toBeNull();
  });

  test("counts tasks accurately across views", () => {
    const tasks: PersonalTask[] = [
      makeTask({ id: "1", listId: "inbox" }),
      makeTask({ id: "2", scheduledDate: todayKey }),
      makeTask({ id: "3", scheduledDate: "2026-12-17" }),
      makeTask({ id: "4", important: true, scheduledDate: todayKey }),
      makeTask({ id: "5", someday: true }),
      makeTask({ id: "6", scheduledDate: todayKey, completed: true }),
    ];

    const counts = countPersonalViews(tasks, today);
    expect(counts.inbox).toBe(1);
    expect(counts.today).toBe(2);
    expect(counts.tomorrow).toBe(1);
    expect(counts.important).toBe(1);
    expect(counts.someday).toBe(1);
    expect(counts.all).toBe(5);
  });
});
