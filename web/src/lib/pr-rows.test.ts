import { describe, expect, test } from "bun:test";
import { parsePatch, skipGaps } from "./pr-diff";
import {
  buildRows,
  changeRowIndexes,
  lineRowIndexes,
  rowTarget,
  stepIndex,
  type RowInput,
} from "./pr-rows";
import type { ReviewThread } from "./pull-request-review";

const patch = [
  "@@ -10,3 +10,4 @@ function a() {",
  " keep one",
  "-old two",
  "+new two",
  "+added three",
  " keep four",
].join("\n");

const thread = (
  side: "LEFT" | "RIGHT",
  line: number,
  extra: Partial<ReviewThread> = {},
): ReviewThread => ({
  id: `T_${side}_${line}`,
  path: "a.ts",
  line,
  start_line: null,
  side,
  start_side: null,
  original_line: line,
  subject_type: "line",
  is_resolved: false,
  is_outdated: false,
  comments: [],
  diff_hunk: "",
  ...extra,
});

const input = (overrides: Partial<RowInput> = {}): RowInput => {
  const hunks = parsePatch(patch);
  return {
    hunks,
    gaps: skipGaps(hunks, null),
    mode: "unified",
    contextFor: () => null,
    threads: [],
    findings: [],
    composer: null,
    ...overrides,
  };
};

describe("buildRows", () => {
  test("marks unfilled lines with a hunk header", () => {
    const rows = buildRows(input());
    expect(rows.map((row) => row.type)).toEqual(["hunk", "line", "line", "line", "line", "line"]);
  });

  test("attaches threads after the line on their side", () => {
    const rows = buildRows(input({ threads: [thread("LEFT", 11), thread("RIGHT", 12)] }));
    const types = rows.map((row) => (row.type === "line" ? `${row.line.kind}` : row.type));
    expect(types).toEqual([
      "hunk",
      "context",
      "del",
      "threads",
      "add",
      "add",
      "threads",
      "context",
    ]);
  });

  test("leaves file-level and outdated threads out of the lines", () => {
    const rows = buildRows(
      input({
        threads: [
          thread("RIGHT", 11, { subject_type: "file" }),
          thread("RIGHT", 12, { is_outdated: true }),
        ],
      }),
    );
    expect(rows.some((row) => row.type === "threads")).toBe(false);
  });

  test("places the composer under its line and pairs lines in split mode", () => {
    const rows = buildRows(
      input({
        mode: "split",
        composer: { path: "a.ts", line: 11, startLine: null, side: "RIGHT", subjectType: "line" },
      }),
    );
    const split = rows.filter((row) => row.type === "split");
    expect(split).toHaveLength(4);
    const composerIndex = rows.findIndex((row) => row.type === "composer");
    const before = rows[composerIndex - 1]!;
    expect(before.type === "split" && before.right?.newLine).toBe(11);
  });

  test("fills the unchanged lines around hunks and drops the header", () => {
    const hunks = parsePatch(patch);
    const rows = buildRows(
      input({
        hunks,
        gaps: skipGaps(hunks, 20),
        contextFor: (gap) =>
          Array.from({ length: gap.count! }, (_, index) => ({
            kind: "context" as const,
            oldLine: gap.oldStart + index,
            newLine: gap.newStart + index,
            text: "ctx",
            tokens: [],
            inHunk: false,
          })),
      }),
    );
    expect(rows.every((row) => row.type === "line")).toBe(true);
    const numbers = rows.flatMap((row) =>
      row.type === "line" && row.line.newLine !== null ? [row.line.newLine] : [],
    );
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    expect(changeRowIndexes(rows)).toEqual([10]);
  });
});

describe("navigation", () => {
  test("targets deleted lines on the old side and others on the new side", () => {
    const rows = buildRows(input());
    const targets = lineRowIndexes(rows).map((index) => rowTarget(rows[index]!));
    expect(targets.map((target) => `${target?.side}:${target?.line}`)).toEqual([
      "RIGHT:10",
      "LEFT:11",
      "RIGHT:11",
      "RIGHT:12",
      "RIGHT:13",
    ]);
  });

  test("steps through indexes and stops at the ends", () => {
    expect(stepIndex([2, 5, 9], null, 1)).toBe(2);
    expect(stepIndex([2, 5, 9], 5, 1)).toBe(9);
    expect(stepIndex([2, 5, 9], 9, 1)).toBe(9);
    expect(stepIndex([2, 5, 9], 5, -1)).toBe(2);
    expect(stepIndex([2, 5, 9], null, -1)).toBe(9);
    expect(stepIndex([], 3, 1)).toBeNull();
  });
});
