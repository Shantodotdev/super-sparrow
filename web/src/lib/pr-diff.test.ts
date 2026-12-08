import { describe, expect, test } from "bun:test";
import {
  applyChangedRanges,
  changedRanges,
  contextLines,
  diffFromContents,
  ignoreWhitespace,
  languageForPath,
  markIntraLine,
  parsePatch,
  skipGaps,
  splitRows,
} from "./pr-diff";

const PATCH = [
  "@@ -1,4 +1,4 @@ fn",
  " one",
  "-two",
  "+TWO",
  " three",
  "\\ No newline at end of file",
].join("\n");

describe("parsePatch", () => {
  test("parses lines, numbers and the no-newline marker", () => {
    const [hunk] = parsePatch(PATCH);

    expect(hunk?.header).toBe("@@ -1,4 +1,4 @@ fn");
    expect(hunk?.lines.map((l) => [l.kind, l.oldLine, l.newLine, l.text])).toEqual([
      ["context", 1, 1, "one"],
      ["del", 2, null, "two"],
      ["add", null, 2, "TWO"],
      ["context", 3, 3, "three"],
    ]);
    expect(hunk?.lines.every((l) => l.inHunk)).toBe(true);
  });

  test("handles empty patches and renames without content", () => {
    expect(parsePatch("")).toEqual([]);
    expect(parsePatch("\n")).toEqual([]);
  });

  test("treats a blank body line as empty context and omitted counts as one", () => {
    const [hunk] = parsePatch("@@ -1,3 +1,3 @@\n a\n\n b\n");
    expect(hunk?.lines.map((l) => l.text)).toEqual(["a", "", "b"]);

    const [single] = parsePatch("@@ -5 +5 @@\n-x\n+y");
    expect(single?.oldLines).toBe(1);
    expect(single?.lines).toHaveLength(2);
  });
});

describe("diffFromContents", () => {
  test("builds hunks with context", () => {
    const hunks = diffFromContents("a\nb\nc\nd\ne\nf\ng\nh\n", "a\nb\nc\nd\nE\nf\ng\nh\n", 1);

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines.map((l) => `${l.kind}:${l.text}`)).toEqual([
      "context:d",
      "del:e",
      "add:E",
      "context:f",
    ]);
    expect(hunks[0]?.lines[1]?.oldLine).toBe(5);
    expect(hunks[0]?.lines[2]?.newLine).toBe(5);
  });

  test("returns nothing for identical contents and handles new files", () => {
    expect(diffFromContents("x\n", "x\n")).toEqual([]);

    const [hunk] = diffFromContents("", "a\nb\n");
    expect(hunk?.lines.map((l) => [l.kind, l.newLine])).toEqual([
      ["add", 1],
      ["add", 2],
    ]);
  });

  test("diffs a 10k-line file quickly", () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => `line ${i}`);
    const changed = lines.slice();
    changed[5000] = "changed";
    changed.splice(8000, 1);

    const started = performance.now();
    const hunks = diffFromContents(lines.join("\n"), changed.join("\n"));
    const elapsed = performance.now() - started;

    expect(hunks).toHaveLength(2);
    expect(elapsed).toBeLessThan(200);
  });
});

describe("markIntraLine", () => {
  test("flags changed words in paired lines", () => {
    const [hunk] = parsePatch("@@ -1 +1 @@\n-const total = 1 + two;\n+const total = 1 + three;");
    const marked = markIntraLine(hunk as NonNullable<typeof hunk>);

    expect(changedRanges(marked.lines[0]?.tokens ?? [])).toEqual([[18, 21]]);
    expect(changedRanges(marked.lines[1]?.tokens ?? [])).toEqual([[18, 23]]);
    expect(marked.lines[0]?.tokens.map((t) => t[1]).join("")).toBe("const total = 1 + two;");
  });

  test("skips long lines and mostly different pairs", () => {
    const long = "x ".repeat(300);
    const [hunk] = parsePatch(`@@ -1 +1 @@\n-${long}a\n+${long}b`);
    expect(
      changedRanges(markIntraLine(hunk as NonNullable<typeof hunk>).lines[0]?.tokens ?? []),
    ).toEqual([]);

    const [different] = parsePatch("@@ -1 +1 @@\n-alpha beta gamma\n+one two three four");
    expect(
      changedRanges(
        markIntraLine(different as NonNullable<typeof different>).lines[1]?.tokens ?? [],
      ),
    ).toEqual([]);
  });

  test("applyChangedRanges splits highlighted tokens at range edges", () => {
    const tokens = applyChangedRanges(
      [
        ["tok token keyword", "const"],
        ["", " x"],
      ],
      [[3, 6]],
    );

    expect(tokens).toEqual([
      ["tok token keyword", "con"],
      ["tok token keyword", "st", true],
      ["", " ", true],
      ["", "x"],
    ]);
  });
});

describe("ignoreWhitespace", () => {
  test("collapses whitespace-only changes into context", () => {
    const hunks = parsePatch("@@ -1,3 +1,3 @@\n a\n-  b\n+b\n-c\n+d");
    const [result] = ignoreWhitespace(hunks);

    expect(result?.lines.map((l) => `${l.kind}:${l.text}`)).toEqual([
      "context:a",
      "context:b",
      "del:c",
      "add:d",
    ]);
    expect(result?.lines[1]?.oldLine).toBe(2);
    expect(result?.lines[1]?.newLine).toBe(2);
  });

  test("drops hunks that only changed whitespace", () => {
    expect(ignoreWhitespace(parsePatch("@@ -1 +1 @@\n-a  b\n+a b"))).toEqual([]);
  });
});

describe("splitRows", () => {
  test("pairs removed and added lines in order", () => {
    const [hunk] = parsePatch("@@ -1,4 +1,3 @@\n a\n-d1\n-d2\n+a1\n b");
    const rows = splitRows(hunk as NonNullable<typeof hunk>);

    expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      ["a", "a"],
      ["d1", "a1"],
      ["d2", null],
      ["b", "b"],
    ]);
  });
});

describe("skipGaps and contextLines", () => {
  const hunks = parsePatch("@@ -10,2 +10,2 @@\n a\n-b\n+B\n@@ -30,1 +30,1 @@\n z");

  test("finds gaps before, between and after hunks", () => {
    expect(skipGaps(hunks, 50)).toEqual([
      { beforeHunk: 0, oldStart: 1, newStart: 1, count: 9 },
      { beforeHunk: 1, oldStart: 12, newStart: 12, count: 18 },
      { beforeHunk: 2, oldStart: 31, newStart: 31, count: 20 },
    ]);
    expect(skipGaps(hunks, null).at(-1)?.count).toBeNull();
    expect(skipGaps(hunks, 30).length).toBe(2);
    expect(skipGaps([], 10)).toEqual([]);
  });

  test("numbers revealed lines for both sides", () => {
    const text = Array.from({ length: 40 }, (_, i) => `l${i + 1}`).join("\n");
    const gap = skipGaps(hunks, 40)[1];
    const lines = contextLines(text, text, gap as NonNullable<typeof gap>, 0, 2);

    expect(lines.map((l) => [l.oldLine, l.newLine, l.text, l.inHunk, l.kind])).toEqual([
      [12, 12, "l12", false, "context"],
      [13, 13, "l13", false, "context"],
    ]);
  });

  test("clamps to the end of the file for open-ended gaps", () => {
    const gap = skipGaps(hunks, null).at(-1) as NonNullable<ReturnType<typeof skipGaps>[number]>;
    const lines = contextLines(null, "a\nb\nc\n", { ...gap, newStart: 2, oldStart: 2 }, 0, 10);

    expect(lines.map((l) => l.text)).toEqual(["b", "c"]);
  });
});

describe("languageForPath", () => {
  test("maps extensions and special filenames", () => {
    expect(languageForPath("web/src/a.tsx")).toBe("tsx");
    expect(languageForPath("main.go")).toBe("go");
    expect(languageForPath("scripts/run.zsh")).toBe("bash");
    expect(languageForPath("Dockerfile")).toBe("docker");
    expect(languageForPath("sub/Makefile")).toBe("makefile");
    expect(languageForPath("index.html")).toBe("markup");
    expect(languageForPath("README")).toBeNull();
    expect(languageForPath("a.unknownext")).toBeNull();
  });
});

describe("diffFromContents on a near-total rewrite", () => {
  test("falls back to one replacement hunk instead of stalling", () => {
    const oldText = Array.from({ length: 6000 }, (_, i) => `row ${i} value ${i * 7}`).join("\n");
    const newText = [
      "header",
      ...Array.from({ length: 36000 }, (_, i) => `row ${i} value ${i * 7} updated`),
    ].join("\n");

    const started = performance.now();
    const hunks = diffFromContents(`same\n${oldText}\nend\n`, `same\n${newText}\nend\n`);
    expect(performance.now() - started).toBeLessThan(5000);

    const lines = hunks.flatMap((hunk) => hunk.lines);
    expect(lines.filter((line) => line.kind === "del")).toHaveLength(6000);
    expect(lines.filter((line) => line.kind === "add")).toHaveLength(36001);
    expect(lines[0]).toMatchObject({ kind: "context", oldLine: 1, newLine: 1, text: "same" });
    expect(lines.at(-1)).toMatchObject({
      kind: "context",
      text: "end",
      oldLine: 6002,
      newLine: 36003,
    });
  });
});
