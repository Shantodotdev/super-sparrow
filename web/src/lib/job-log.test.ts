import { describe, expect, test } from "bun:test";
import { logRows, parseAnsi, parseJobLog, stepRanges } from "./job-log";

const stamp = (second: number, text: string) =>
  `2026-12-09T05:53:${String(second).padStart(2, "0")}.0000000Z ${text}`;

const log = [
  "﻿" + stamp(36, "Current runner version: '2.338.2'"),
  stamp(36, "##[group]Runner Image"),
  stamp(36, "Image: ubuntu"),
  stamp(36, "##[endgroup]"),
  stamp(36, "Complete job name: Unit tests"),
  stamp(37, "##[group]Run actions/checkout@v4"),
  stamp(37, "with:"),
  stamp(37, "##[endgroup]"),
  stamp(37, "##[group]Getting Git version info"),
  stamp(37, "git version 2.56"),
  stamp(37, "##[endgroup]"),
  stamp(38, "##[group]Run echo hi"),
  stamp(38, "\u001b[36;1mecho hi\u001b[0m"),
  stamp(38, "##[endgroup]"),
  stamp(38, "hi"),
  stamp(38, "##[error]Process completed with exit code 1."),
  stamp(50, "Post job cleanup."),
  stamp(50, "git config --unset-all"),
  stamp(50, "Cleaning up orphan processes"),
].join("\n");

const steps = [
  { number: 1, name: "Set up job", status: "completed", conclusion: "success" },
  { number: 2, name: "Run actions/checkout@v4", status: "completed", conclusion: "success" },
  { number: 3, name: "Run tests", status: "completed", conclusion: "failure" },
  { number: 4, name: "Skipped one", status: "completed", conclusion: "skipped" },
  { number: 6, name: "Post Run actions/checkout@v4", status: "completed", conclusion: "success" },
  { number: 7, name: "Complete job", status: "completed", conclusion: "success" },
];

describe("parseJobLog", () => {
  test("reads timestamps and workflow command markers", () => {
    const lines = parseJobLog(log);
    expect(lines[0]).toMatchObject({
      number: 1,
      time: "2026-12-09T05:53:36.0000000Z",
      kind: "text",
    });
    expect(lines[0]!.text.startsWith("Current runner")).toBe(true);
    expect(lines[1]).toMatchObject({ kind: "group", text: "Runner Image" });
    expect(lines[3]!.kind).toBe("endgroup");
    expect(lines[15]).toMatchObject({ kind: "error", text: "Process completed with exit code 1." });
  });
});

describe("stepRanges", () => {
  test("gives each step the lines it wrote", () => {
    const lines = parseJobLog(log);
    const ranges = stepRanges(lines, steps)!;
    expect(ranges.get(1)).toEqual({ from: 0, to: 5 });
    expect(ranges.get(2)).toEqual({ from: 5, to: 11 });
    expect(ranges.get(3)).toEqual({ from: 11, to: 16 });
    expect(ranges.get(4)).toBeUndefined();
    expect(ranges.get(6)).toEqual({ from: 16, to: 18 });
    expect(ranges.get(7)).toEqual({ from: 18, to: 19 });
  });

  test("gives up when the log does not match the steps", () => {
    const lines = parseJobLog(log);
    expect(stepRanges(lines, steps.slice(0, 2))).toBeNull();
  });

  test("gives each post step its own cleanup section", () => {
    const text = [
      stamp(36, "Complete job name: x"),
      stamp(37, "##[group]Run a"),
      stamp(38, "Post job cleanup."),
      stamp(38, "first"),
      stamp(39, "Post job cleanup."),
      stamp(39, "second"),
      stamp(40, "Cleaning up orphan processes"),
    ].join("\n");
    const ranges = stepRanges(parseJobLog(text), [
      { number: 1, name: "Set up job", status: "completed", conclusion: "success" },
      { number: 2, name: "Run a", status: "completed", conclusion: "success" },
      { number: 3, name: "Post Run b", status: "completed", conclusion: "success" },
      { number: 4, name: "Post Run a", status: "completed", conclusion: "success" },
      { number: 5, name: "Complete job", status: "completed", conclusion: "success" },
    ])!;
    expect(ranges.get(3)).toEqual({ from: 2, to: 4 });
    expect(ranges.get(4)).toEqual({ from: 4, to: 6 });
  });

  test("maps the steps that have a group while the log lags behind", () => {
    const lines = parseJobLog(log.split("\n").slice(0, 11).join("\n"));
    const running = [
      steps[0]!,
      { ...steps[1]!, status: "completed", conclusion: "success" },
      { ...steps[2]!, status: "in_progress", conclusion: "" },
    ];
    const ranges = stepRanges(lines, running)!;
    expect(ranges.get(2)).toEqual({ from: 5, to: 11 });
    expect(ranges.has(3)).toBe(false);
  });

  test("leaves out steps that have not started", () => {
    const lines = parseJobLog(log.split("\n").slice(0, 11).join("\n"));
    const running = [
      steps[0]!,
      { ...steps[1]!, status: "in_progress", conclusion: "" },
      { ...steps[2]!, status: "pending", conclusion: "" },
    ];
    const ranges = stepRanges(lines, running)!;
    expect(ranges.get(2)).toEqual({ from: 5, to: 11 });
    expect(ranges.has(3)).toBe(false);
  });
});

describe("logRows", () => {
  test("closes groups unless they hold an error or were opened", () => {
    const lines = parseJobLog(log);
    const closed = logRows(lines, { from: 5, to: 16 }, new Set());
    expect(closed.map((row) => row.line.text)).toEqual([
      "Run actions/checkout@v4",
      "Getting Git version info",
      "Run echo hi",
      "hi",
      "Process completed with exit code 1.",
    ]);
    expect(closed[0]!.group).toEqual({ open: false, size: 1 });

    const opened = logRows(lines, { from: 5, to: 16 }, new Set([lines[5]!.number]));
    expect(opened[1]).toMatchObject({ indent: true });
    expect(opened[1]!.line.text).toBe("with:");
  });
});

describe("parseAnsi", () => {
  test("skips the parameters of extended colors", () => {
    expect(parseAnsi("\u001b[38;2;0;200;100mgreen\u001b[38;5;1mred")).toEqual([
      { text: "green", className: "" },
      { text: "red", className: "" },
    ]);
  });

  test("applies colors and drops other escapes", () => {
    const runs = parseAnsi("\u001b[36;1mecho\u001b[0m plain\u001b[2K");
    expect(runs).toEqual([
      { text: "echo", className: "text-[#6fe0ee] font-semibold" },
      { text: " plain", className: "" },
    ]);
  });
});
