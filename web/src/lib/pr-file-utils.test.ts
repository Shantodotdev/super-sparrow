import { describe, expect, test } from "bun:test";
import type { PullRequestFile, ViewedFile } from "./pr-diff";
import {
  buildFileTree,
  fileViewedStatus,
  fuzzyMatch,
  isNoisyFile,
  sortFilesLikeTree,
} from "./pr-file-utils";

function file(path: string, extra: Partial<PullRequestFile> = {}): PullRequestFile {
  return {
    path,
    previous_path: null,
    status: "modified",
    sha: `sha-${path}`,
    additions: 1,
    deletions: 1,
    patch: null,
    patch_missing: false,
    binary: false,
    ...extra,
  };
}

describe("sortFilesLikeTree", () => {
  test("puts folders before files and sorts case-insensitively", () => {
    const sorted = sortFilesLikeTree(
      ["b.ts", "src/z.ts", "A.ts", "src/lib/x.ts", "Docs/readme.md"].map((p) => file(p)),
    );

    expect(sorted.map((f) => f.path)).toEqual([
      "Docs/readme.md",
      "src/lib/x.ts",
      "src/z.ts",
      "A.ts",
      "b.ts",
    ]);
  });
});

describe("buildFileTree", () => {
  test("compacts single-child folders", () => {
    const tree = buildFileTree(
      ["web/src/lib/a.ts", "web/src/lib/b.ts", "README.md", "server/main.go"].map((p) => file(p)),
    );

    expect(tree.map((n) => n.name)).toEqual(["server", "web/src/lib", "README.md"]);
    expect(tree[1]?.children.map((n) => n.name)).toEqual(["a.ts", "b.ts"]);
    expect(tree[1]?.path).toBe("web/src/lib");
    expect(tree[2]?.file?.path).toBe("README.md");
  });

  test("keeps folders that branch", () => {
    const tree = buildFileTree(["src/a/x.ts", "src/b/y.ts"].map((p) => file(p)));

    expect(tree[0]?.name).toBe("src");
    expect(tree[0]?.children.map((n) => n.name)).toEqual(["a", "b"]);
  });
});

describe("isNoisyFile", () => {
  test("detects lockfiles, generated, minified, snapshots and build output", () => {
    for (const path of [
      "bun.lock",
      "web/package-lock.json",
      "server/go.sum",
      "web/src/routeTree.gen.ts",
      "api/x.pb.go",
      "api/x_pb.go",
      "public/app.min.js",
      "src/__snapshots__/a.snap",
      "web/dist/app.js",
      "vendor/lib/a.go",
      "a/b.gen.ts",
    ]) {
      expect(isNoisyFile(file(path))).toBe(true);
    }

    expect(isNoisyFile(file("src/main.ts"))).toBe(false);
    expect(isNoisyFile(file("src/builder.ts"))).toBe(false);
  });

  test("flags very large diffs", () => {
    expect(isNoisyFile(file("a.ts", { additions: 1000, deletions: 501 }))).toBe(true);
    expect(isNoisyFile(file("a.ts", { additions: 1000, deletions: 500 }))).toBe(false);
  });
});

describe("fileViewedStatus", () => {
  test("distinguishes unviewed, viewed and changed", () => {
    const viewed = new Map<string, ViewedFile>([
      ["a.ts", { path: "a.ts", file_sha: "sha-a.ts", head_sha: "h", viewed_at: "t" }],
      ["b.ts", { path: "b.ts", file_sha: "old", head_sha: "h", viewed_at: "t" }],
    ]);

    expect(fileViewedStatus(file("a.ts"), viewed)).toBe("viewed");
    expect(fileViewedStatus(file("b.ts"), viewed)).toBe("changed");
    expect(fileViewedStatus(file("c.ts"), viewed)).toBe("unviewed");
  });
});

describe("fuzzyMatch", () => {
  test("matches subsequences and returns ranges", () => {
    expect(fuzzyMatch("xyz", "src/a.ts")).toBeNull();
    expect(fuzzyMatch("sa", "src/a.ts")?.ranges).toEqual([
      [0, 1],
      [4, 5],
    ]);
    expect(fuzzyMatch("", "a")).toEqual({ score: 0, ranges: [] });
  });

  test("prefers basename and consecutive matches", () => {
    const basename = fuzzyMatch("store", "web/src/lib/pr-review-store.ts");
    const scattered = fuzzyMatch("store", "server/internal/store/x/o/r/e.go");

    expect(basename?.ranges).toEqual([[22, 27]]);
    expect(basename?.score).toBeGreaterThan(scattered?.score ?? 0);
  });
});
