import { describe, expect, test } from "bun:test";
import { formatDuration } from "./format";
import { checkState, groupChecks, type PullRequestCheck } from "./pull-request-review";

const check = (overrides: Partial<PullRequestCheck>): PullRequestCheck => ({
  id: 1,
  name: "build",
  status: "completed",
  conclusion: "success",
  html_url: "",
  source: "GitHub Actions",
  suite_id: 1,
  workflow: "CI",
  run_url: "",
  started_at: null,
  completed_at: null,
  title: "",
  summary: "",
  ...overrides,
});

describe("checkState", () => {
  test("tells failed, running, skipped, and passed apart", () => {
    expect(checkState(check({ conclusion: "timed_out" }))).toBe("failure");
    expect(checkState(check({ status: "in_progress", conclusion: "" }))).toBe("pending");
    expect(checkState(check({ conclusion: "skipped" }))).toBe("skipped");
    expect(checkState(check({ conclusion: "success" }))).toBe("success");
  });
});

describe("groupChecks", () => {
  test("groups by workflow run, worst first, and orders checks inside", () => {
    const groups = groupChecks([
      check({ name: "lint", suite_id: 1 }),
      check({ name: "test", suite_id: 1, conclusion: "failure" }),
      check({ name: "deploy", suite_id: 2, workflow: "Deploy", conclusion: "skipped" }),
      check({ name: "ci/legacy", suite_id: 0, workflow: "", source: "Commit status" }),
    ]);
    expect(groups.map((group) => [group.title, group.state])).toEqual([
      ["CI", "failure"],
      ["Commit status", "success"],
      ["Deploy", "skipped"],
    ]);
    expect(groups[0]!.checks.map((item) => item.name)).toEqual(["test", "lint"]);
    expect(groups[0]!.subtitle).toBe("GitHub Actions");
  });
});

describe("formatDuration", () => {
  test("shows seconds, minutes, and hours", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(192_000)).toBe("3m 12s");
    expect(formatDuration(3_840_000)).toBe("1h 4m");
  });
});
