import { describe, expect, test } from "bun:test";
import {
  findingProblemFromThread,
  findingsByThread,
  findingTitleFromThread,
  type ReviewComment,
  type ReviewThread,
} from "./pull-request-review";
import type { Finding } from "./types";

function comment(author: string, body: string): ReviewComment {
  return {
    id: 1,
    node_id: "C_1",
    author_login: author,
    author_name: "",
    author_avatar_url: "",
    body,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    html_url: "https://github.com/o/r/pull/1#discussion_r1",
  };
}

function thread(...comments: ReviewComment[]): ReviewThread {
  return {
    id: "T_1",
    path: "src/a.ts",
    line: 4,
    start_line: null,
    side: "RIGHT",
    start_side: null,
    original_line: 4,
    subject_type: "line",
    is_resolved: false,
    is_outdated: false,
    comments,
  };
}

describe("findingTitleFromThread", () => {
  test("takes the first line of prose without Markdown markers", () => {
    expect(
      findingTitleFromThread(thread(comment("ana", "## **Guard** the `null` case\nmore"))),
    ).toBe("Guard the null case");
  });

  test("skips suggestion blocks and blank lines", () => {
    const body = "```suggestion\nreturn x;\n```\n\n> Use the cached value";
    expect(findingTitleFromThread(thread(comment("ana", body)))).toBe("Use the cached value");
  });

  test("cuts long lines with an ellipsis", () => {
    const title = findingTitleFromThread(thread(comment("ana", "a".repeat(300))));
    expect(title.length).toBe(120);
    expect(title.endsWith("…")).toBe(true);
  });

  test("is empty when there is no prose", () => {
    expect(findingTitleFromThread(thread(comment("ana", "```suggestion\nx\n```")))).toBe("");
    expect(findingTitleFromThread(thread())).toBe("");
  });
});

describe("findingProblemFromThread", () => {
  test("lists every comment under its author", () => {
    expect(
      findingProblemFromThread(thread(comment("ana", " First "), comment("bo", "Second"))),
    ).toBe("@ana on GitHub:\n\nFirst\n\n---\n\n@bo on GitHub:\n\nSecond");
  });
});

describe("findingsByThread", () => {
  test("matches a finding to the thread whose comment is its evidence", () => {
    const filed = { id: "f1", evidence: "https://github.com/o/r/pull/1#discussion_r1" } as Finding;
    const other = { id: "f2", evidence: "Two replicas claim both rows." } as Finding;

    const result = findingsByThread([thread(comment("ana", "x"))], [filed, other]);
    expect([...result]).toEqual([["T_1", filed]]);
  });
});
