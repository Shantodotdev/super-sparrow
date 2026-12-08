import { diffWordsWithSpace, structuredPatch } from "diff";

export type PullRequestFile = {
  path: string;
  previous_path: string | null;
  status: string;
  sha: string;
  additions: number;
  deletions: number;
  patch: string | null;
  patch_missing: boolean;
  binary: boolean;
};

export type ViewedFile = {
  path: string;
  file_sha: string;
  head_sha: string;
  viewed_at: string;
};

export type Token = [className: string, text: string, changed?: boolean];

export type DiffLine = {
  kind: "context" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  text: string;
  tokens: Token[];
  inHunk: boolean;
};

export type Hunk = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
};

export type ParsedDiff = { hunks: Hunk[]; language: string | null };

export type SplitRow = { left: DiffLine | null; right: DiffLine | null };

export type Gap = {
  beforeHunk: number;
  oldStart: number;
  newStart: number;
  count: number | null;
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MAX_INTRA_LINE_CHARS = 500;
const FULL_DIFF_TIMEOUT_MS = 1500;
const MIN_INTRA_LINE_SIMILARITY = 0.4;

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  go: "go",
  rs: "rust",
  py: "python",
  rb: "ruby",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  cs: "csharp",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  css: "css",
  scss: "scss",
  html: "markup",
  htm: "markup",
  xml: "markup",
  svg: "markup",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  md: "markdown",
  mdx: "markdown",
  graphql: "graphql",
  proto: "protobuf",
  lua: "lua",
  ini: "ini",
  diff: "diff",
};

const LANGUAGE_BY_FILENAME: Record<string, string> = {
  dockerfile: "docker",
  makefile: "makefile",
  gnumakefile: "makefile",
};

/** Maps a file path to the refractor language used to highlight it, or null when unknown. */
export function languageForPath(path: string): string | null {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  const byName = LANGUAGE_BY_FILENAME[name];
  if (byName) {
    return byName;
  }

  const dot = name.lastIndexOf(".");
  if (dot < 0) {
    return null;
  }

  return LANGUAGE_BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

/** Splits text into lines, dropping the empty element a trailing newline leaves and any carriage returns. */
export function splitLines(text: string): string[] {
  if (text === "") {
    return [];
  }

  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function makeLine(
  kind: DiffLine["kind"],
  oldLine: number | null,
  newLine: number | null,
  text: string,
  inHunk: boolean,
): DiffLine {
  return { kind, oldLine, newLine, text, tokens: [["", text]], inHunk };
}

/** Builds a hunk from raw unified-diff body lines (prefixed with space, plus, minus or backslash). */
function buildHunk(
  header: string,
  oldStart: number,
  oldLines: number,
  newStart: number,
  newLines: number,
  body: string[],
): Hunk {
  const lines: DiffLine[] = [];
  let oldLine = oldStart;
  let newLine = newStart;
  let oldLeft = oldLines;
  let newLeft = newLines;

  for (const raw of body) {
    const prefix = raw[0];
    const text = raw.slice(1);

    if (prefix === "\\") {
      continue;
    }

    if (prefix === "+") {
      lines.push(makeLine("add", null, newLine, text, true));
      newLine++;
      newLeft--;
    } else if (prefix === "-") {
      lines.push(makeLine("del", oldLine, null, text, true));
      oldLine++;
      oldLeft--;
    } else if (prefix === " " || (raw === "" && (oldLeft > 0 || newLeft > 0))) {
      lines.push(makeLine("context", oldLine, newLine, text, true));
      oldLine++;
      newLine++;
      oldLeft--;
      newLeft--;
    }
  }

  return { header, oldStart, oldLines, newStart, newLines, lines };
}

/** Parses the `patch` field GitHub returns for one file into hunks. */
export function parsePatch(patch: string): Hunk[] {
  if (patch.trim() === "") {
    return [];
  }

  const hunks: Hunk[] = [];
  let current: { header: string; start: number[]; body: string[] } | null = null;

  const flush = (): void => {
    if (!current) {
      return;
    }

    const [oldStart = 0, oldLines = 0, newStart = 0, newLines = 0] = current.start;
    hunks.push(buildHunk(current.header, oldStart, oldLines, newStart, newLines, current.body));
  };

  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const match = HUNK_HEADER.exec(line);

    if (match) {
      flush();
      current = {
        header: line,
        start: [
          Number(match[1]),
          match[2] === undefined ? 1 : Number(match[2]),
          Number(match[3]),
          match[4] === undefined ? 1 : Number(match[4]),
        ],
        body: [],
      };
    } else if (current) {
      current.body.push(line);
    }
  }
  flush();

  return hunks;
}

/** Builds hunks by diffing two file contents; used when GitHub omits the patch and for "changed since viewed". */
export function diffFromContents(oldText: string, newText: string, context = 3): Hunk[] {
  if (oldText === newText) {
    return [];
  }

  // Myers diff grows with the number of edits, so a file rewritten almost entirely would stall a
  // worker for minutes; past the time limit, the changed middle is shown as one replacement.
  const patch = structuredPatch("a", "b", oldText, newText, undefined, undefined, {
    context,
    timeout: FULL_DIFF_TIMEOUT_MS,
  });
  if (!patch) return [replacementHunk(splitLines(oldText), splitLines(newText), context)];

  return patch.hunks.map((hunk) => {
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;

    return buildHunk(
      header,
      hunk.oldStart,
      hunk.oldLines,
      hunk.newStart,
      hunk.newLines,
      hunk.lines,
    );
  });
}

/**
 * One hunk that keeps the lines both versions share at the start and end, and shows everything
 * between them as removed and then added. Linear in the file size.
 */
function replacementHunk(oldLines: string[], newLines: string[], context: number): Hunk {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const before = Math.min(context, prefix);
  const after = Math.min(context, suffix);
  const start = prefix - before;
  const removed = oldLines.slice(prefix, oldLines.length - suffix);
  const added = newLines.slice(prefix, newLines.length - suffix);
  const lines = [
    ...oldLines.slice(start, prefix).map((line) => ` ${line}`),
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    ...oldLines
      .slice(oldLines.length - suffix, oldLines.length - suffix + after)
      .map((line) => ` ${line}`),
  ];
  const oldCount = before + removed.length + after;
  const newCount = before + added.length + after;
  const header = `@@ -${start + 1},${oldCount} +${start + 1},${newCount} @@`;

  return buildHunk(header, start + 1, oldCount, start + 1, newCount, lines);
}

/** Rebuilds a line's tokens as plain segments, flagging the given character ranges as changed. */
function tokensWithChanges(text: string, ranges: [number, number][]): Token[] {
  const tokens: Token[] = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      tokens.push(["", text.slice(cursor, start)]);
    }
    tokens.push(["", text.slice(start, end), true]);
    cursor = end;
  }

  if (cursor < text.length) {
    tokens.push(["", text.slice(cursor)]);
  }

  return tokens.length > 0 ? tokens : [["", text]];
}

/** Computes the changed character ranges of an old and a new line, or null when the pair is too long or too different. */
function pairRanges(
  oldText: string,
  newText: string,
): { del: [number, number][]; add: [number, number][] } | null {
  if (oldText.length > MAX_INTRA_LINE_CHARS || newText.length > MAX_INTRA_LINE_CHARS) {
    return null;
  }

  const parts = diffWordsWithSpace(oldText, newText);
  const del: [number, number][] = [];
  const add: [number, number][] = [];
  let oldPos = 0;
  let newPos = 0;
  let common = 0;

  for (const part of parts) {
    const length = part.value.length;

    if (part.added) {
      add.push([newPos, newPos + length]);
      newPos += length;
    } else if (part.removed) {
      del.push([oldPos, oldPos + length]);
      oldPos += length;
    } else {
      common += length;
      oldPos += length;
      newPos += length;
    }
  }

  const longest = Math.max(oldText.length, newText.length);
  if (longest > 0 && common / longest < MIN_INTRA_LINE_SIMILARITY) {
    return null;
  }

  return { del, add };
}

/** Walks a hunk and calls `visit` for each run of removed lines followed by added lines. */
function forEachChangeRun(
  lines: DiffLine[],
  visit: (dels: number[], adds: number[]) => void,
): void {
  let i = 0;

  while (i < lines.length) {
    if (lines[i]?.kind === "context") {
      i++;
      continue;
    }

    const dels: number[] = [];
    const adds: number[] = [];
    while (lines[i]?.kind === "del") {
      dels.push(i++);
    }
    while (lines[i]?.kind === "add") {
      adds.push(i++);
    }

    visit(dels, adds);
  }
}

/** Pairs adjacent removed and added lines and flags the changed character spans in their tokens. */
export function markIntraLine(hunk: Hunk): Hunk {
  const lines = hunk.lines.slice();

  forEachChangeRun(hunk.lines, (dels, adds) => {
    const pairs = Math.min(dels.length, adds.length);

    for (let p = 0; p < pairs; p++) {
      const delIndex = dels[p] as number;
      const addIndex = adds[p] as number;
      const del = hunk.lines[delIndex] as DiffLine;
      const add = hunk.lines[addIndex] as DiffLine;
      const ranges = pairRanges(del.text, add.text);

      if (!ranges) {
        continue;
      }

      lines[delIndex] = { ...del, tokens: tokensWithChanges(del.text, ranges.del) };
      lines[addIndex] = { ...add, tokens: tokensWithChanges(add.text, ranges.add) };
    }
  });

  return { ...hunk, lines };
}

function stripWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

/** Turns removed/added pairs that differ only in whitespace into one context line and drops hunks left with no changes. */
export function ignoreWhitespace(hunks: Hunk[]): Hunk[] {
  const result: Hunk[] = [];

  for (const hunk of hunks) {
    const lines: DiffLine[] = [];
    let i = 0;

    while (i < hunk.lines.length) {
      const line = hunk.lines[i] as DiffLine;
      if (line.kind === "context") {
        lines.push(line);
        i++;
        continue;
      }

      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (hunk.lines[i]?.kind === "del") {
        dels.push(hunk.lines[i++] as DiffLine);
      }
      while (hunk.lines[i]?.kind === "add") {
        adds.push(hunk.lines[i++] as DiffLine);
      }

      let pendingDels: DiffLine[] = [];
      let pendingAdds: DiffLine[] = [];
      const pairs = Math.min(dels.length, adds.length);

      for (let p = 0; p < pairs; p++) {
        const del = dels[p] as DiffLine;
        const add = adds[p] as DiffLine;

        if (stripWhitespace(del.text) === stripWhitespace(add.text)) {
          lines.push(...pendingDels, ...pendingAdds);
          pendingDels = [];
          pendingAdds = [];
          lines.push({ ...add, kind: "context", oldLine: del.oldLine, tokens: [["", add.text]] });
        } else {
          pendingDels.push(del);
          pendingAdds.push(add);
        }
      }

      lines.push(...pendingDels, ...dels.slice(pairs), ...pendingAdds, ...adds.slice(pairs));
    }

    if (lines.some((line) => line.kind !== "context")) {
      result.push({ ...hunk, lines });
    }
  }

  return result;
}

/** Lays a hunk out as side-by-side rows: context on both sides, removed lines paired with added lines in order. */
export function splitRows(hunk: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;

  while (i < hunk.lines.length) {
    const line = hunk.lines[i] as DiffLine;
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }

    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (hunk.lines[i]?.kind === "del") {
      dels.push(hunk.lines[i++] as DiffLine);
    }
    while (hunk.lines[i]?.kind === "add") {
      adds.push(hunk.lines[i++] as DiffLine);
    }

    for (let r = 0; r < Math.max(dels.length, adds.length); r++) {
      rows.push({ left: dels[r] ?? null, right: adds[r] ?? null });
    }
  }

  return rows;
}

/** First old and new line numbers a hunk covers (git reports the preceding line when a side has no lines). */
function hunkStart(hunk: Hunk): { old: number; new: number } {
  return {
    old: hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart,
    new: hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart,
  };
}

/** Lists the unchanged stretches before, between and after hunks; a trailing gap has a null count when the file length is unknown. */
export function skipGaps(hunks: Hunk[], newFileLineCount: number | null): Gap[] {
  const gaps: Gap[] = [];
  let oldNext = 1;
  let newNext = 1;

  hunks.forEach((hunk, index) => {
    const start = hunkStart(hunk);
    const count = start.new - newNext;

    if (count > 0) {
      gaps.push({ beforeHunk: index, oldStart: oldNext, newStart: newNext, count });
    }

    oldNext = start.old + hunk.oldLines;
    newNext = start.new + hunk.newLines;
  });

  if (hunks.length === 0) {
    return gaps;
  }

  if (newFileLineCount === null) {
    gaps.push({ beforeHunk: hunks.length, oldStart: oldNext, newStart: newNext, count: null });
  } else if (newFileLineCount - newNext + 1 > 0) {
    gaps.push({
      beforeHunk: hunks.length,
      oldStart: oldNext,
      newStart: newNext,
      count: newFileLineCount - newNext + 1,
    });
  }

  return gaps;
}

/** Returns the context lines at offsets [from, to) of a gap, numbered for both sides and marked as outside the hunks. */
export function contextLines(
  oldText: string | null,
  newText: string,
  gap: Gap,
  from: number,
  to: number,
): DiffLine[] {
  const newLines = splitLines(newText);
  const oldLines = oldText === null ? null : splitLines(oldText);
  const end = gap.count === null ? to : Math.min(to, gap.count);
  const lines: DiffLine[] = [];

  for (let offset = Math.max(0, from); offset < end; offset++) {
    const newLine = gap.newStart + offset;
    const oldLine = gap.oldStart + offset;
    const text = newLines[newLine - 1] ?? oldLines?.[oldLine - 1];

    if (text === undefined) {
      break;
    }

    lines.push(makeLine("context", oldLine, newLine, text, false));
  }

  return lines;
}

/** Collects the character ranges flagged as changed in a token list. */
export function changedRanges(tokens: Token[]): [number, number][] {
  const ranges: [number, number][] = [];
  let pos = 0;

  for (const [, text, changed] of tokens) {
    if (changed) {
      ranges.push([pos, pos + text.length]);
    }
    pos += text.length;
  }

  return ranges;
}

/** Flags the given character ranges as changed, splitting tokens at the range boundaries. */
export function applyChangedRanges(tokens: Token[], ranges: [number, number][]): Token[] {
  if (ranges.length === 0) {
    return tokens;
  }

  const result: Token[] = [];
  let pos = 0;

  for (const [className, text] of tokens) {
    const tokenEnd = pos + text.length;
    let cursor = pos;

    for (const [start, end] of ranges) {
      if (end <= cursor || start >= tokenEnd) {
        continue;
      }

      const from = Math.max(start, cursor);
      const to = Math.min(end, tokenEnd);

      if (from > cursor) {
        result.push([className, text.slice(cursor - pos, from - pos)]);
      }
      result.push([className, text.slice(from - pos, to - pos), true]);
      cursor = to;
    }

    if (cursor < tokenEnd) {
      result.push([className, text.slice(cursor - pos)]);
    }

    pos = tokenEnd;
  }

  return result.filter((token) => token[1] !== "");
}
