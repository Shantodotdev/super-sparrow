import { splitRows, type DiffLine, type Gap, type Hunk } from "./pr-diff";
import type { Composer, DiffMode, DiffSide, ExpandedGap } from "./pr-review-store";
import type { ReviewThread } from "./pull-request-review";
import type { Finding } from "./types";

/** One row of the virtual diff list. */
export type DiffRow =
  | { type: "hunk"; key: string; header: string }
  | { type: "gap"; key: string; gap: Gap; hidden: number | null }
  | { type: "line"; key: string; line: DiffLine }
  | { type: "split"; key: string; left: DiffLine | null; right: DiffLine | null }
  | { type: "threads"; key: string; threads: ReviewThread[] }
  | { type: "findings"; key: string; findings: Finding[] }
  | { type: "composer"; key: string };

export type RowInput = {
  hunks: Hunk[];
  gaps: Gap[];
  mode: DiffMode;
  expanded: Record<number, ExpandedGap>;
  /** Shows every unchanged line, so no gap stays hidden and hunk headers are dropped. */
  full: boolean;
  /** Lines revealed inside a gap, from `from` (inclusive) to `to` (exclusive); null until loaded. */
  contextFor: (gap: Gap, from: number, to: number) => DiffLine[] | null;
  threads: ReviewThread[];
  findings: Finding[];
  composer: Composer | null;
};

/** Where a comment on a diff line goes on GitHub: deleted lines are on the old side. */
export function lineTarget(line: DiffLine): { side: DiffSide; line: number } | null {
  if (line.kind === "del")
    return line.oldLine === null ? null : { side: "LEFT", line: line.oldLine };
  return line.newLine === null ? null : { side: "RIGHT", line: line.newLine };
}

/** The comment target of a row a cursor sits on, preferring the new side of a split row. */
export function rowTarget(row: DiffRow): { side: DiffSide; line: number; inHunk: boolean } | null {
  if (row.type === "line") {
    const target = lineTarget(row.line);
    return target && { ...target, inHunk: row.line.inHunk };
  }
  if (row.type === "split") {
    const line = row.right ?? row.left;
    if (!line) return null;
    const target = row.right ? lineTarget(row.right) : lineTarget(row.left!);
    return target && { ...target, inHunk: line.inHunk };
  }
  return null;
}

/**
 * Flattens hunks, expanded context, threads, findings, and the open composer into the rows of one
 * file's diff, in reading order. Threads, findings, and the composer follow the line they are on.
 */
export function buildRows(input: RowInput): DiffRow[] {
  const rows: DiffRow[] = [];
  const threadsAt = indexThreads(input.threads);
  const findingsAt = new Map<number, Finding[]>();
  for (const finding of input.findings) {
    if (!finding.line) continue;
    const list = findingsAt.get(finding.line);
    if (list) list.push(finding);
    else findingsAt.set(finding.line, [finding]);
  }

  const attached = new Set<string>();
  const annotate = (lines: (DiffLine | null)[]) => {
    for (const line of lines) {
      if (!line) continue;
      for (const [side, number] of [
        ["LEFT", line.kind === "add" ? null : line.oldLine],
        ["RIGHT", line.kind === "del" ? null : line.newLine],
      ] as const) {
        if (number === null) continue;
        const key = `${side}:${number}`;
        if (attached.has(key)) continue;
        attached.add(key);

        const threads = threadsAt.get(key);
        if (threads) rows.push({ type: "threads", key: `t:${key}`, threads });
        const findings = side === "RIGHT" ? findingsAt.get(number) : undefined;
        if (findings) rows.push({ type: "findings", key: `f:${key}`, findings });
        const composer = input.composer;
        if (
          composer?.subjectType === "line" &&
          composer.side === side &&
          composer.line === number
        ) {
          rows.push({ type: "composer", key: `c:${key}` });
        }
      }
    }
  };

  const pushLines = (lines: DiffLine[], prefix: string) => {
    if (input.mode === "split") {
      const pairs = splitRows({
        header: "",
        oldStart: 0,
        oldLines: 0,
        newStart: 0,
        newLines: 0,
        lines,
      });
      pairs.forEach((pair, index) => {
        rows.push({ type: "split", key: `${prefix}:${index}`, left: pair.left, right: pair.right });
        annotate([pair.left, pair.right]);
      });
      return;
    }
    lines.forEach((line, index) => {
      rows.push({ type: "line", key: `${prefix}:${index}`, line });
      annotate([line]);
    });
  };

  // Adds a gap's revealed lines around a "hidden lines" row; reports whether the row was added.
  const pushGap = (gap: Gap): boolean => {
    const count = gap.count;
    const wanted =
      input.full && count !== null
        ? { top: count, bottom: 0 }
        : (input.expanded[gap.beforeHunk] ?? { top: 0, bottom: 0 });
    const top = count === null ? 0 : Math.min(wanted.top, count);
    const bottom = count === null ? 0 : Math.min(wanted.bottom, count - top);

    // Lines come from the file's text, which may still be loading; the row counts what is shown.
    const above = top > 0 ? input.contextFor(gap, 0, top) : null;
    const below =
      bottom > 0 && count !== null ? input.contextFor(gap, count - bottom, count) : null;
    const hidden = count === null ? null : count - (above ? top : 0) - (below ? bottom : 0);

    if (above) pushLines(above, `g${gap.beforeHunk}t`);
    const row = hidden === null || hidden > 0;
    if (row) rows.push({ type: "gap", key: `gap:${gap.beforeHunk}`, gap, hidden });
    if (below) pushLines(below, `g${gap.beforeHunk}b`);
    return row;
  };

  const gapsBefore = new Map(input.gaps.map((gap) => [gap.beforeHunk, gap]));
  input.hunks.forEach((hunk, index) => {
    const gap = gapsBefore.get(index);
    const separated = gap ? pushGap(gap) : false;
    if (!input.full || separated) {
      rows.push({ type: "hunk", key: `h:${index}`, header: hunk.header });
    }
    pushLines(hunk.lines, `h${index}`);
  });
  const trailing = gapsBefore.get(input.hunks.length);
  if (trailing) pushGap(trailing);

  return rows;
}

/** Indexes line threads by `${side}:${line}`; file-level and outdated threads have no line. */
function indexThreads(threads: ReviewThread[]): Map<string, ReviewThread[]> {
  const index = new Map<string, ReviewThread[]>();
  for (const thread of threads) {
    if (thread.subject_type === "file" || thread.is_outdated || thread.line === null) continue;
    const key = `${thread.side}:${thread.line}`;
    const list = index.get(key);
    if (list) list.push(thread);
    else index.set(key, [thread]);
  }
  return index;
}

/** The indexes of rows the line cursor can stop on. */
export function lineRowIndexes(rows: DiffRow[]): number[] {
  const indexes: number[] = [];
  rows.forEach((row, index) => {
    if (row.type === "line" || row.type === "split") indexes.push(index);
  });
  return indexes;
}

/** The indexes of rows that start a run of changed lines, for jumping between changes. */
export function changeRowIndexes(rows: DiffRow[]): number[] {
  const indexes: number[] = [];
  let inChange = false;
  rows.forEach((row, index) => {
    if (row.type === "hunk" || row.type === "gap") inChange = false;
    if (row.type !== "line" && row.type !== "split") return;
    const lines = row.type === "line" ? [row.line] : [row.left, row.right];
    const changed = lines.some((line) => line !== null && line.kind !== "context");
    if (changed && !inChange) indexes.push(index);
    inChange = changed;
  });
  return indexes;
}

/** The indexes of thread and finding rows, for jumping between discussions. */
export function noteRowIndexes(rows: DiffRow[]): number[] {
  const indexes: number[] = [];
  rows.forEach((row, index) => {
    if (row.type === "threads" || row.type === "findings") indexes.push(index);
  });
  return indexes;
}

/** The next entry after `current` (or the first), or the previous one when `step` is -1. */
export function stepIndex(indexes: number[], current: number | null, step: 1 | -1): number | null {
  if (indexes.length === 0) return null;
  if (current === null) return step === 1 ? indexes[0]! : indexes[indexes.length - 1]!;
  if (step === 1) return indexes.find((index) => index > current) ?? current;
  for (let i = indexes.length - 1; i >= 0; i--) {
    if (indexes[i]! < current) return indexes[i]!;
  }
  return current;
}
