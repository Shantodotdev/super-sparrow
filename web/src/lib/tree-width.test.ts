import { describe, expect, test } from "bun:test";
import type { FileTreeNode } from "./pr-file-utils";
import { fitTreeWidth, treeRows } from "./tree-width";

const file = (name: string): FileTreeNode =>
  ({ name, path: name, children: [], file: {} }) as unknown as FileTreeNode;
const folder = (name: string, children: FileTreeNode[]): FileTreeNode => ({
  name,
  path: name,
  children,
});

describe("treeRows", () => {
  test("lists folders and files with their depth, folders open", () => {
    const rows = treeRows([folder("src", [folder("lib", [file("a.ts")]), file("b.ts")])], (p) =>
      p === "b.ts" ? 1 : 0,
    );
    expect(rows.map((row) => [row.name, row.depth, row.file, row.badges])).toEqual([
      ["src", 0, false, 0],
      ["lib", 1, false, 0],
      ["a.ts", 2, true, 0],
      ["b.ts", 1, true, 1],
    ]);
  });
});

describe("fitTreeWidth", () => {
  const measure = (text: string) => text.length * 8;
  const limits = { min: 260, max: 560 };

  test("grows with the longest name and the deepest folder", () => {
    const short = fitTreeWidth(
      [{ depth: 0, name: "a.ts", file: true, badges: 0 }],
      measure,
      limits,
    );
    const long = fitTreeWidth(
      [{ depth: 4, name: "a-very-long-file-name-for-a-component.tsx", file: true, badges: 0 }],
      measure,
      limits,
    );
    expect(short).toBe(260);
    expect(long).toBeGreaterThan(short);
    expect(long).toBeLessThanOrEqual(560);
  });

  test("counts thread and finding badges and respects the maximum", () => {
    const plain = { depth: 3, name: "x".repeat(24), file: true, badges: 0 };
    expect(fitTreeWidth([{ ...plain, badges: 2 }], measure, limits)).toBeGreaterThan(
      fitTreeWidth([plain], measure, limits),
    );
    expect(fitTreeWidth([{ ...plain, name: "x".repeat(200) }], measure, limits)).toBe(560);
  });
});
