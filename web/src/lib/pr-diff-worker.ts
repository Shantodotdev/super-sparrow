import { refractor } from "refractor/core";
import {
  applyChangedRanges,
  changedRanges,
  diffFromContents,
  ignoreWhitespace,
  languageForPath,
  markIntraLine,
  parsePatch,
  type DiffLine,
  type Hunk,
  type ParsedDiff,
  type Token,
} from "./pr-diff";

export type ParseRequest = {
  type: "parse";
  id: number;
  path: string;
  patch?: string | null;
  oldText?: string;
  newText?: string;
  ignoreWhitespace: boolean;
};

export type HighlightRequest = {
  type: "highlight";
  id: number;
  path: string;
  lines: string[];
};

export type WorkerRequest = ParseRequest | HighlightRequest;

export type WorkerResponse =
  | { id: number; ok: true; result: ParsedDiff | Token[][] }
  | { id: number; ok: false; error: string };

type SyntaxLoader = () => Promise<{ default: Parameters<typeof refractor.register>[0] }>;

const MAX_HIGHLIGHT_CHARS = 200_000;

const LANGUAGE_LOADERS: Record<string, SyntaxLoader> = {
  typescript: () => import("refractor/typescript"),
  tsx: () => import("refractor/tsx"),
  javascript: () => import("refractor/javascript"),
  jsx: () => import("refractor/jsx"),
  go: () => import("refractor/go"),
  rust: () => import("refractor/rust"),
  python: () => import("refractor/python"),
  ruby: () => import("refractor/ruby"),
  java: () => import("refractor/java"),
  kotlin: () => import("refractor/kotlin"),
  swift: () => import("refractor/swift"),
  c: () => import("refractor/c"),
  cpp: () => import("refractor/cpp"),
  csharp: () => import("refractor/csharp"),
  php: () => import("refractor/php"),
  bash: () => import("refractor/bash"),
  sql: () => import("refractor/sql"),
  css: () => import("refractor/css"),
  scss: () => import("refractor/scss"),
  markup: () => import("refractor/markup"),
  json: () => import("refractor/json"),
  yaml: () => import("refractor/yaml"),
  toml: () => import("refractor/toml"),
  markdown: () => import("refractor/markdown"),
  docker: () => import("refractor/docker"),
  makefile: () => import("refractor/makefile"),
  graphql: () => import("refractor/graphql"),
  protobuf: () => import("refractor/protobuf"),
  lua: () => import("refractor/lua"),
  ini: () => import("refractor/ini"),
  diff: () => import("refractor/diff"),
};

const loadedLanguages = new Map<string, Promise<boolean>>();

/** Registers a refractor language on first use; resolves false when the language is unknown or fails to load. */
function ensureLanguage(language: string): Promise<boolean> {
  const existing = loadedLanguages.get(language);
  if (existing) {
    return existing;
  }

  const loader = LANGUAGE_LOADERS[language];
  const loading = loader
    ? loader().then(
        (module) => {
          refractor.register(module.default);
          return true;
        },
        () => false,
      )
    : Promise.resolve(false);

  loadedLanguages.set(language, loading);

  return loading;
}

type HastNode = {
  type: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
};

/** Flattens a refractor syntax tree into [className, text] tokens; adjacent tokens with the same class are merged. */
function flattenTree(nodes: HastNode[], className: string, out: Token[]): void {
  for (const node of nodes) {
    if (node.type === "text") {
      const text = node.value ?? "";
      const last = out[out.length - 1];

      if (text === "") {
        continue;
      }

      if (last && last[0] === className) {
        last[1] += text;
      } else {
        out.push([className, text]);
      }
    } else if (node.type === "element") {
      const classes = node.properties?.className;
      const own = Array.isArray(classes) ? `tok ${classes.join(" ")}` : className;

      flattenTree(node.children ?? [], own, out);
    }
  }
}

/** Splits flat tokens into one token list per line. */
function splitTokensByLine(tokens: Token[]): Token[][] {
  const lines: Token[][] = [[]];

  for (const [className, text] of tokens) {
    const parts = text.split("\n");

    parts.forEach((part, index) => {
      if (index > 0) {
        lines.push([]);
      }
      if (part !== "") {
        (lines[lines.length - 1] as Token[]).push([
          className,
          part.endsWith("\r") ? part.slice(0, -1) : part,
        ]);
      }
    });
  }

  return lines;
}

/** Highlights lines as one block (so multi-line constructs work) and returns tokens per line; unknown languages stay plain. */
async function highlightBlock(language: string | null, lines: string[]): Promise<Token[][]> {
  const plain = (): Token[][] => lines.map((line) => (line === "" ? [] : [["", line]]));
  const text = lines.join("\n");

  if (!language || text.length > MAX_HIGHLIGHT_CHARS || !(await ensureLanguage(language))) {
    return plain();
  }

  let tokens: Token[] = [];
  try {
    const tree = refractor.highlight(text, language);
    flattenTree(tree.children as HastNode[], "", tokens);
  } catch {
    return plain();
  }

  const perLine = splitTokensByLine(tokens);
  while (perLine.length < lines.length) {
    perLine.push([]);
  }

  return perLine.slice(0, lines.length);
}

/** Highlights a list of lines for the file at `path`. */
export async function runHighlight(request: HighlightRequest): Promise<Token[][]> {
  return highlightBlock(languageForPath(request.path), request.lines);
}

/** Highlights one hunk's old and new sides separately and merges the intra-line change marks back in. */
async function highlightHunk(language: string, hunk: Hunk): Promise<Hunk> {
  const oldSide = hunk.lines.filter((line) => line.kind !== "add");
  const newSide = hunk.lines.filter((line) => line.kind !== "del");
  const [oldTokens, newTokens] = await Promise.all([
    highlightBlock(
      language,
      oldSide.map((line) => line.text),
    ),
    highlightBlock(
      language,
      newSide.map((line) => line.text),
    ),
  ]);

  const byLine = new Map<DiffLine, Token[]>();
  oldSide.forEach((line, index) => {
    if (line.kind === "del") {
      byLine.set(line, oldTokens[index] as Token[]);
    }
  });
  newSide.forEach((line, index) => {
    byLine.set(line, newTokens[index] as Token[]);
  });

  const lines = hunk.lines.map((line) => {
    const highlighted = byLine.get(line);
    if (!highlighted) {
      return line;
    }

    return { ...line, tokens: applyChangedRanges(highlighted, changedRanges(line.tokens)) };
  });

  return { ...hunk, lines };
}

/** Parses a patch (or diffs two contents when there is no patch), marks intra-line changes and highlights syntax. */
export async function runParse(request: ParseRequest): Promise<ParsedDiff> {
  let hunks: Hunk[] = [];

  if (request.patch !== undefined && request.patch !== null) {
    hunks = parsePatch(request.patch);
  } else if (request.oldText !== undefined || request.newText !== undefined) {
    hunks = diffFromContents(request.oldText ?? "", request.newText ?? "");
  }

  if (request.ignoreWhitespace) {
    hunks = ignoreWhitespace(hunks);
  }

  const marked = hunks.map(markIntraLine);
  const language = languageForPath(request.path);

  if (!language) {
    return { hunks: marked, language };
  }

  return {
    hunks: await Promise.all(marked.map((hunk) => highlightHunk(language, hunk))),
    language,
  };
}

/** Handles one worker request and wraps the outcome in a response. */
export async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  try {
    const result = request.type === "parse" ? await runParse(request) : await runHighlight(request);

    return { id: request.id, ok: true, result };
  } catch (error) {
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Reports whether this module is running as a dedicated worker rather than imported on the main thread. */
function inWorkerScope(): boolean {
  const scope = (globalThis as { WorkerGlobalScope?: new () => object }).WorkerGlobalScope;

  return scope !== undefined && self instanceof scope;
}

if (inWorkerScope()) {
  self.onmessage = (event: MessageEvent<WorkerRequest>): void => {
    void handleRequest(event.data).then((response) => self.postMessage(response));
  };
}
