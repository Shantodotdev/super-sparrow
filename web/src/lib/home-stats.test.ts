import { describe, expect, test } from "bun:test";
import { completionsByDay, sortOpenIssues } from "./home-stats";
import type { PersonalTask } from "./personal-types";
import type { Issue } from "./types";

const issue = (change: Partial<Issue>) =>
  ({ status: "todo", completed_at: null, updated_at: "", ...change }) as Issue;

describe("home stats", () => {
  const now = new Date(2026, 11, 16, 12, 0, 0);
  const at = (day: number) => new Date(2026, 11, day, 9, 0, 0).toISOString();

  test("counts completed work per day inside the window", () => {
    const days = completionsByDay(
      [
        issue({ status: "done", completed_at: at(16) }),
        issue({ status: "canceled", completed_at: at(16) }),
        issue({ status: "done", completed_at: at(13) }),
      ],
      [{ completed: true, completedAt: at(15) } as PersonalTask],
      now,
      3,
    );

    expect(days).toEqual([
      { date: "2026-12-14", issues: 0, tasks: 0 },
      { date: "2026-12-15", issues: 0, tasks: 1 },
      { date: "2026-12-16", issues: 1, tasks: 0 },
    ]);
  });

  test("orders open issues by status, priority and recency", () => {
    const sorted = sortOpenIssues([
      issue({ id: "a", status: "todo" }),
      issue({ id: "b", status: "todo", priority: "urgent" }),
      issue({ id: "c", status: "in_review" }),
      issue({ id: "d", status: "todo", updated_at: "2026-12-16" }),
    ]);

    expect(sorted.map((item) => item.id)).toEqual(["c", "b", "d", "a"]);
  });
});
