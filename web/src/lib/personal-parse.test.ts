import { describe, expect, test } from "bun:test";
import { parsePersonalCapture, toDateKey } from "./personal-parse";

const lists = [
  { id: "deep-work", name: "Deep Work", color: "#5379ff" },
  { id: "engineering", name: "Engineering", color: "#4fc3f7" },
];

describe("parsePersonalCapture", () => {
  const fixedNow = new Date(2026, 11, 16, 9, 0, 0);

  test("extracts scheduled date, time, due date, duration, priority, tags, and list", () => {
    const result = parsePersonalCapture(
      "Draft OAuth spec tomorrow 2:30pm 1.5h due 2026-12-20 !high #mcp #auth @deep-work",
      lists,
      fixedNow,
    );

    expect(result.title).toBe("Draft OAuth spec");
    expect(result.scheduledDate).toBe("2026-12-17");
    expect(result.scheduledStartMinutes).toBe(14 * 60 + 30);
    expect(result.dueDate).toBe("2026-12-20");
    expect(result.estimatedMinutes).toBe(90);
    expect(result.priority).toBe("high");
    expect(result.tags).toEqual(["mcp", "auth"]);
    expect(result.listId).toBe("deep-work");
  });

  test("keeps due date distinct from scheduled date when only due date is given", () => {
    const result = parsePersonalCapture("Ship release notes due tomorrow 30m", lists, fixedNow);

    expect(result.title).toBe("Ship release notes");
    expect(result.dueDate).toBe("2026-12-17");
    expect(result.scheduledDate).toBeNull();
    expect(result.scheduledStartMinutes).toBeNull();
    expect(result.estimatedMinutes).toBe(30);
  });

  test("defaults scheduledDate to today when only a clock time is given", () => {
    const result = parsePersonalCapture("Review findings at 11am !urgent *", lists, fixedNow);

    expect(result.title).toBe("Review findings");
    expect(result.scheduledDate).toBe(toDateKey(fixedNow));
    expect(result.scheduledStartMinutes).toBe(11 * 60);
    expect(result.priority).toBe("urgent");
    expect(result.important).toBe(true);
  });

  test("handles recurrence and someday markers", () => {
    const recurring = parsePersonalCapture("Check CI status weekdays 9am", lists, fixedNow);
    expect(recurring.recurrence).toBe("weekdays");
    expect(recurring.scheduledStartMinutes).toBe(9 * 60);

    const someday = parsePersonalCapture("Explore custom themes someday #themes", lists, fixedNow);
    expect(someday.someday).toBe(true);
    expect(someday.scheduledDate).toBeNull();
    expect(someday.tags).toEqual(["themes"]);
  });
});
