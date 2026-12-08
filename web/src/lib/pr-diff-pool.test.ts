import { beforeEach, describe, expect, test } from "bun:test";
import { highlightLines, parseFileDiff, prewarm, resetPool } from "./pr-diff-pool";

const PATCH = "@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;";

beforeEach(() => {
  resetPool({ workers: false });
});

describe("pool main-thread fallback", () => {
  test("parses and highlights a patch", async () => {
    const parsed = await parseFileDiff({ key: "k1", path: "a.ts", patch: PATCH });

    expect(parsed.language).toBe("typescript");

    const add = parsed.hunks[0]?.lines.find((l) => l.kind === "add");
    expect(add?.tokens.some(([cls]) => cls.includes("keyword"))).toBe(true);
    expect(add?.tokens.some(([, , changed]) => changed)).toBe(true);
    expect(add?.tokens.map((t) => t[1]).join("")).toBe("const b = 3;");
  });

  test("builds the diff from contents when the patch is missing", async () => {
    const parsed = await parseFileDiff({
      key: "k2",
      path: "a.go",
      oldText: "a\nb\n",
      newText: "a\nc\n",
    });

    expect(parsed.hunks[0]?.lines.map((l) => l.kind)).toEqual(["context", "del", "add"]);
  });

  test("caches results and de-duplicates in-flight requests", async () => {
    const first = parseFileDiff({ key: "k3", path: "a.ts", patch: PATCH });
    const second = parseFileDiff({ key: "k3", path: "a.ts", patch: PATCH });

    expect(second).toBe(first);
    expect(await parseFileDiff({ key: "k3", path: "a.ts", patch: PATCH })).toBe(await first);
    expect(
      await parseFileDiff({ key: "k3", path: "a.ts", patch: PATCH, ignoreWhitespace: true }),
    ).not.toBe(await first);
  });

  test("highlights lines and keeps unknown languages plain", async () => {
    const tokens = await highlightLines("a.ts", ["const x = 1;", ""]);

    expect(tokens).toHaveLength(2);
    expect(tokens[0]?.map((t) => t[1]).join("")).toBe("const x = 1;");
    expect(tokens[1]).toEqual([]);
    expect(await highlightLines("notes.xyz", ["hello"])).toEqual([[["", "hello"]]]);
  });

  test("prewarm fills the cache", async () => {
    prewarm([{ key: "k4", path: "a.ts", patch: PATCH }]);
    const parsed = await parseFileDiff({ key: "k4", path: "a.ts", patch: PATCH });

    expect(parsed.hunks).toHaveLength(1);
  });
});
