import { afterEach, describe, expect, test } from "bun:test";
import {
  clearDraft,
  closeComposer,
  createReviewStore,
  draftKey,
  expandGap,
  openComposer,
  setFullFile,
  setTreeWidth,
  setDiffMode,
  setDraft,
  setFocusedRow,
  setSelection,
  toggleHideViewed,
  toggleWrapLines,
} from "./pr-review-store";

function memoryStorage(): Storage {
  const data = new Map<string, string>();

  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

const globals = globalThis as Record<string, unknown>;

afterEach(() => {
  delete globals.localStorage;
  delete globals.sessionStorage;
});

describe("review store", () => {
  test("works without browser storage", () => {
    const store = createReviewStore("p1");

    setDiffMode(store, "split");
    expect(store.getState().diffMode).toBe("split");
  });

  test("notifies only when state changes, and selectors see slices", () => {
    const store = createReviewStore("p1");
    let notifications = 0;
    const unsubscribe = store.subscribe(() => notifications++);

    setFocusedRow(store, 3);
    setFocusedRow(store, 3);
    expect(notifications).toBe(1);

    const selection = { path: "a.ts", startLine: 1, endLine: 2, side: "RIGHT" as const };
    const before = store.getState().drafts;
    setSelection(store, selection);
    expect(store.getState().selection).toBe(selection);
    expect(store.getState().drafts).toBe(before);

    unsubscribe();
    setFocusedRow(store, 4);
    expect(notifications).toBe(2);
  });

  test("persists preferences and drafts", () => {
    globals.localStorage = memoryStorage();
    globals.sessionStorage = memoryStorage();

    const store = createReviewStore("p1");
    setDiffMode(store, "split");
    toggleWrapLines(store);
    toggleHideViewed(store);

    const composer = {
      path: "a.ts",
      line: 4,
      startLine: null,
      side: "LEFT" as const,
      subjectType: "line" as const,
    };
    openComposer(store, composer);
    setDraft(store, draftKey(composer), "hello");

    const reloaded = createReviewStore("p1");
    expect(reloaded.getState().diffMode).toBe("split");
    expect(reloaded.getState().wrapLines).toBe(true);
    expect(reloaded.getState().hideViewed).toBe(true);
    expect(reloaded.getState().hideWhitespace).toBe(false);
    expect(reloaded.getState().drafts[draftKey(composer)]).toBe("hello");
    expect(reloaded.getState().composer).toBeNull();
    expect(createReviewStore("other").getState().drafts).toEqual({});

    clearDraft(store, draftKey(composer));
    expect(createReviewStore("p1").getState().drafts).toEqual({});
    closeComposer(store);
    expect(store.getState().composer).toBeNull();
  });

  test("expands gaps immutably and remembers the full file choice", () => {
    const store = createReviewStore("p1");
    const gaps = store.getState().expandedGaps;

    expandGap(store, "sha", 1, "top", 20);
    expandGap(store, "sha", 1, "top", 20);
    expandGap(store, "sha", 1, "bottom", 5);
    expect(store.getState().expandedGaps.sha?.[1]).toEqual({ top: 40, bottom: 5 });
    expect(gaps.sha).toBeUndefined();

    expect(store.getState().fullFile).toBe(false);
    setFullFile(store, true);
    expect(store.getState().fullFile).toBe(true);
  });

  test("remembers the tree width and goes back to the default", () => {
    globals.localStorage = memoryStorage();
    const store = createReviewStore("p1");
    expect(store.getState().treeWidth).toBeNull();

    setTreeWidth(store, 400, false);
    expect(createReviewStore("p1").getState().treeWidth).toBeNull();
    setTreeWidth(store, 420);
    expect(createReviewStore("p1").getState().treeWidth).toBe(420);

    setTreeWidth(store, null);
    expect(createReviewStore("p1").getState().treeWidth).toBeNull();
  });
});
