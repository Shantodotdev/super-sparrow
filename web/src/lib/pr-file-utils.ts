import type { PullRequestFile, ViewedFile } from "./pr-diff";

export type FileTreeNode = {
  name: string;
  path: string;
  children: FileTreeNode[];
  file?: PullRequestFile;
};

export type FuzzyMatch = { score: number; ranges: [number, number][] };

export type ViewedStatus = "unviewed" | "viewed" | "changed";

const NOISY_BASENAMES = new Set([
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "go.sum",
  "poetry.lock",
  "Gemfile.lock",
  "composer.lock",
  "routeTree.gen.ts",
]);

const NOISY_DIRECTORIES = new Set(["dist", "build", "vendor", "__snapshots__"]);
const NOISY_PATTERNS = [/\.gen\./, /_pb\.go$/, /\.pb\.go$/, /\.min\.(js|css)$/, /\.snap$/];
const NOISY_CHANGED_LINES = 1500;

/** Orders paths the way a file tree lists them: folders before files at every level, case-insensitive within each group. */
function comparePaths(a: string, b: string): number {
  const left = a.split("/");
  const right = b.split("/");
  const shared = Math.min(left.length, right.length);

  for (let i = 0; i < shared; i++) {
    const leftIsFile = i === left.length - 1;
    const rightIsFile = i === right.length - 1;

    if (leftIsFile !== rightIsFile) {
      return leftIsFile ? 1 : -1;
    }

    const leftName = left[i] as string;
    const rightName = right[i] as string;
    const folded = leftName.toLowerCase().localeCompare(rightName.toLowerCase());
    if (folded !== 0) {
      return folded;
    }
    if (leftName !== rightName) {
      return leftName < rightName ? -1 : 1;
    }
  }

  return left.length - right.length;
}

/** Returns the files ordered like the file tree: folders first, alphabetical within each group. */
export function sortFilesLikeTree<T extends Pick<PullRequestFile, "path">>(files: T[]): T[] {
  return files.slice().sort((a, b) => comparePaths(a.path, b.path));
}

/** Builds the nested file tree, merging folders that hold a single folder ("src/lib") as GitHub does. */
export function buildFileTree(files: PullRequestFile[]): FileTreeNode[] {
  const root: FileTreeNode = { name: "", path: "", children: [] };

  for (const file of sortFilesLikeTree(files)) {
    const segments = file.path.split("/");
    let parent = root;

    segments.forEach((name, index) => {
      const path = segments.slice(0, index + 1).join("/");
      const isFile = index === segments.length - 1;
      let node = parent.children.find(
        (child) => child.name === name && Boolean(child.file) === isFile,
      );

      if (!node) {
        node = isFile ? { name, path, children: [], file } : { name, path, children: [] };
        parent.children.push(node);
      }

      parent = node;
    });
  }

  return root.children.map(compactFolder);
}

function compactFolder(node: FileTreeNode): FileTreeNode {
  if (node.file) {
    return node;
  }

  let current = node;
  let name = node.name;

  while (current.children.length === 1 && !(current.children[0] as FileTreeNode).file) {
    current = current.children[0] as FileTreeNode;
    name = `${name}/${current.name}`;
  }

  return { name, path: current.path, children: current.children.map(compactFolder) };
}

/** Reports whether a file is a lockfile, generated, minified, a snapshot, build output or a very large diff, which is not parsed ahead of being opened. */
export function isNoisyFile(
  file: Pick<PullRequestFile, "path" | "additions" | "deletions">,
): boolean {
  const segments = file.path.split("/");
  const basename = segments[segments.length - 1] as string;

  return (
    NOISY_BASENAMES.has(basename) ||
    segments.slice(0, -1).some((segment) => NOISY_DIRECTORIES.has(segment)) ||
    NOISY_PATTERNS.some((pattern) => pattern.test(basename)) ||
    file.additions + file.deletions > NOISY_CHANGED_LINES
  );
}

/** Tells whether the reviewer has not viewed a file, has viewed its current version, or viewed an older version. */
export function fileViewedStatus(
  file: Pick<PullRequestFile, "path" | "sha">,
  viewedByPath: Map<string, ViewedFile>,
): ViewedStatus {
  const viewed = viewedByPath.get(file.path);

  if (!viewed) {
    return "unviewed";
  }

  return viewed.file_sha === file.sha ? "viewed" : "changed";
}

/** Finds the leftmost case-insensitive subsequence match of `query` in `text[from..]`, as character positions. */
function subsequence(query: string, text: string, from: number): number[] | null {
  const haystack = text.toLowerCase();
  const positions: number[] = [];
  let cursor = from;

  for (const char of query.toLowerCase()) {
    const found = haystack.indexOf(char, cursor);
    if (found < 0) {
      return null;
    }

    positions.push(found);
    cursor = found + 1;
  }

  return positions;
}

function scorePositions(positions: number[], path: string): number {
  let score = 0;

  positions.forEach((position, index) => {
    const previous = path[position - 1];
    score += 1;

    if (index > 0 && position === (positions[index - 1] as number) + 1) {
      score += 5;
    }
    if (
      position === 0 ||
      previous === "/" ||
      previous === "." ||
      previous === "-" ||
      previous === "_"
    ) {
      score += 3;
    }
  });

  return score;
}

/** Fuzzy-matches a query against a file path for the file finder; returns null when the query is not a subsequence. */
export function fuzzyMatch(query: string, path: string): FuzzyMatch | null {
  if (query === "") {
    return { score: 0, ranges: [] };
  }

  const baseStart = path.lastIndexOf("/") + 1;
  const inBasename = subsequence(query, path, baseStart);
  const positions = inBasename ?? subsequence(query, path, 0);

  if (!positions) {
    return null;
  }

  const score = scorePositions(positions, path) + (inBasename ? 100 : 0) - path.length * 0.01;
  const ranges: [number, number][] = [];

  for (const position of positions) {
    const last = ranges[ranges.length - 1];

    if (last && last[1] === position) {
      last[1] = position + 1;
    } else {
      ranges.push([position, position + 1]);
    }
  }

  return { score, ranges };
}
