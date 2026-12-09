import type { FileTreeNode } from "./pr-file-utils";

/** A row of the file tree as far as its width goes: how deep it is and how much text it holds. */
export type TreeRow = { depth: number; name: string; file: boolean; badges: number };

const INDENT = 16;
const EDGE = 10;
const FILE_CHROME = 16 + 6 + 16 + 6 + 6 + 14 + 28 + 16;
const FOLDER_CHROME = 16 + 6 + 16 + 6 + 6 + 16 + 28 + 16;

/** Lists every row of a tree with its folders open, since the width must not move as folders fold. */
export function treeRows(
  nodes: FileTreeNode[],
  badgesOf: (path: string) => number,
  depth = 0,
): TreeRow[] {
  return nodes.flatMap((node) => [
    {
      depth,
      name: node.name,
      file: !!node.file,
      badges: node.file ? badgesOf(node.path) : 0,
    },
    ...(node.file ? [] : treeRows(node.children, badgesOf, depth + 1)),
  ]);
}

/**
 * The width that shows the longest row without cutting its name: indentation, icons, name, status
 * letter, and any thread or finding counts, kept between `min` and `max`.
 */
export function fitTreeWidth(
  rows: TreeRow[],
  measure: (text: string) => number,
  limits: { min: number; max: number },
): number {
  let widest = 0;
  for (const row of rows) {
    const chrome = row.file ? FILE_CHROME : FOLDER_CHROME;
    const width = EDGE + row.depth * INDENT + chrome + row.badges * 34 + measure(row.name);
    widest = Math.max(widest, width);
  }
  return Math.round(Math.min(limits.max, Math.max(limits.min, widest)));
}
