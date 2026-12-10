import { useSyncExternalStore } from "react";

export type DiffMode = "unified" | "split";
export type DiffSide = "LEFT" | "RIGHT";

export type LineSelection = {
  path: string;
  startLine: number;
  endLine: number;
  side: DiffSide;
};

export type Composer = {
  path: string;
  line: number | null;
  startLine: number | null;
  side: DiffSide | null;
  subjectType: "line" | "file";
};

export type ExpandedGap = { top: number; bottom: number };

export type ReviewState = {
  diffMode: DiffMode;
  wrapLines: boolean;
  hideWhitespace: boolean;
  hideViewed: boolean;
  focusedRow: number | null;
  selection: LineSelection | null;
  composer: Composer | null;
  drafts: Record<string, string>;
  expandedGaps: Record<string, Record<number, ExpandedGap>>;
  fullFile: boolean;
  /** The file tree's width in pixels, or null for the width that fits the file names. */
  treeWidth: number | null;
  descriptionWidth: number | null;
};

export type ReviewStore = {
  pullId: string;
  getState: () => ReviewState;
  setState: (update: (state: ReviewState) => ReviewState) => void;
  subscribe: (listener: () => void) => () => void;
};

const DIFF_MODE_KEY = "sparrow.pr.diffMode";
const WRAP_LINES_KEY = "sparrow.pr.wrapLines";
const FULL_FILE_KEY = "sparrow.pr.fullFile";
const TREE_WIDTH_KEY = "sparrow.pr.treeWidth";
const DESCRIPTION_WIDTH_KEY = "sparrow.pr.descriptionWidth";
const HIDE_WHITESPACE_KEY = "sparrow.pr.hideWhitespace";
const HIDE_VIEWED_KEY = "sparrow.pr.hideViewed";

function draftsStorageKey(pullId: string): string {
  return `sparrow.pr.drafts.${pullId}`;
}

/** Returns the named browser storage, or null when it is unavailable (tests, private mode). */
function browserStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return ((globalThis as Record<string, unknown>)[kind] as Storage | null) ?? null;
  } catch {
    return null;
  }
}

function readItem(kind: "localStorage" | "sessionStorage", key: string): string | null {
  try {
    return browserStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeItem(
  kind: "localStorage" | "sessionStorage",
  key: string,
  value: string | null,
): void {
  try {
    const storage = browserStorage(kind);

    if (value === null) {
      storage?.removeItem(key);
    } else {
      storage?.setItem(key, value);
    }
  } catch {
    // Storage can be full or blocked; the in-memory state still works.
  }
}

function readDrafts(pullId: string): Record<string, string> {
  const raw = readItem("sessionStorage", draftsStorageKey(pullId));
  if (raw === null) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

function readWidth(key: string): number | null {
  const width = Number(readItem("localStorage", key));
  return Number.isFinite(width) && width > 0 ? width : null;
}

/** Creates the interaction store for one pull request; preferences come from localStorage and drafts from sessionStorage. */
export function createReviewStore(pullId: string): ReviewStore {
  const listeners = new Set<() => void>();
  let state: ReviewState = {
    diffMode: readItem("localStorage", DIFF_MODE_KEY) === "split" ? "split" : "unified",
    wrapLines: readItem("localStorage", WRAP_LINES_KEY) === "true",
    hideWhitespace: readItem("localStorage", HIDE_WHITESPACE_KEY) === "true",
    hideViewed: readItem("localStorage", HIDE_VIEWED_KEY) === "true",
    focusedRow: null,
    selection: null,
    composer: null,
    drafts: readDrafts(pullId),
    expandedGaps: {},
    fullFile: readItem("localStorage", FULL_FILE_KEY) === "true",
    treeWidth: readWidth(TREE_WIDTH_KEY),
    descriptionWidth: readWidth(DESCRIPTION_WIDTH_KEY),
  };

  return {
    pullId,
    getState: () => state,
    setState: (update) => {
      const next = update(state);
      if (Object.is(next, state)) {
        return;
      }

      state = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Subscribes a component to one slice of the store; the selector must return a stable reference for unchanged state. */
export function useReviewStore<T>(store: ReviewStore, selector: (state: ReviewState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}

/** Builds the key a composer's unsent text is stored under. */
export function draftKey(composer: Composer): string {
  return [
    composer.path,
    composer.subjectType,
    composer.side ?? "",
    composer.startLine ?? "",
    composer.line ?? "",
  ].join(":");
}

export function setDiffMode(store: ReviewStore, diffMode: DiffMode): void {
  writeItem("localStorage", DIFF_MODE_KEY, diffMode);
  store.setState((state) => (state.diffMode === diffMode ? state : { ...state, diffMode }));
}

export function toggleWrapLines(store: ReviewStore): void {
  const next = !store.getState().wrapLines;

  writeItem("localStorage", WRAP_LINES_KEY, String(next));
  store.setState((state) => ({ ...state, wrapLines: next }));
}

export function toggleHideWhitespace(store: ReviewStore): void {
  const next = !store.getState().hideWhitespace;

  writeItem("localStorage", HIDE_WHITESPACE_KEY, String(next));
  store.setState((state) => ({ ...state, hideWhitespace: next }));
}

/** Sets the tree's width, or null to go back to the default; `persist` false is for drags in progress. */
export function setTreeWidth(store: ReviewStore, treeWidth: number | null, persist = true): void {
  if (persist)
    writeItem("localStorage", TREE_WIDTH_KEY, treeWidth === null ? null : String(treeWidth));
  store.setState((state) => (state.treeWidth === treeWidth ? state : { ...state, treeWidth }));
}

export function setDescriptionWidth(
  store: ReviewStore,
  descriptionWidth: number | null,
  persist = true,
): void {
  if (persist)
    writeItem(
      "localStorage",
      DESCRIPTION_WIDTH_KEY,
      descriptionWidth === null ? null : String(descriptionWidth),
    );
  store.setState((state) =>
    state.descriptionWidth === descriptionWidth ? state : { ...state, descriptionWidth },
  );
}

export function toggleHideViewed(store: ReviewStore): void {
  const next = !store.getState().hideViewed;

  writeItem("localStorage", HIDE_VIEWED_KEY, String(next));
  store.setState((state) => ({ ...state, hideViewed: next }));
}

export function setFocusedRow(store: ReviewStore, focusedRow: number | null): void {
  store.setState((state) => (state.focusedRow === focusedRow ? state : { ...state, focusedRow }));
}

export function setSelection(store: ReviewStore, selection: LineSelection | null): void {
  store.setState((state) => ({ ...state, selection }));
}

export function openComposer(store: ReviewStore, composer: Composer): void {
  store.setState((state) => ({ ...state, composer }));
}

export function closeComposer(store: ReviewStore): void {
  store.setState((state) => (state.composer === null ? state : { ...state, composer: null }));
}

/** Stores unsent comment text for a composer location; empty text removes the draft. */
export function setDraft(store: ReviewStore, key: string, text: string): void {
  store.setState((state) => {
    const drafts = { ...state.drafts };

    if (text === "") {
      delete drafts[key];
    } else {
      drafts[key] = text;
    }

    writeItem("sessionStorage", draftsStorageKey(store.pullId), JSON.stringify(drafts));

    return { ...state, drafts };
  });
}

export function clearDraft(store: ReviewStore, key: string): void {
  setDraft(store, key, "");
}

/** Reveals `amount` more lines at the top or bottom of a gap (by gap index) in the file with the given blob SHA. */
export function expandGap(
  store: ReviewStore,
  fileSha: string,
  gapIndex: number,
  edge: "top" | "bottom",
  amount: number,
): void {
  store.setState((state) => {
    const forFile = state.expandedGaps[fileSha] ?? {};
    const current = forFile[gapIndex] ?? { top: 0, bottom: 0 };

    return {
      ...state,
      expandedGaps: {
        ...state.expandedGaps,
        [fileSha]: { ...forFile, [gapIndex]: { ...current, [edge]: current[edge] + amount } },
      },
    };
  });
}

export function setFullFile(store: ReviewStore, fullFile: boolean): void {
  writeItem("localStorage", FULL_FILE_KEY, String(fullFile));
  store.setState((state) => (state.fullFile === fullFile ? state : { ...state, fullFile }));
}
