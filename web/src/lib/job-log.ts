/** One line of a GitHub Actions job log. */
export type LogLine = {
  number: number;
  /** The UTC timestamp GitHub prefixes, such as "2026-12-09T05:53:36.3444940Z", or "". */
  time: string;
  text: string;
  kind: "text" | "group" | "endgroup" | "error" | "warning" | "debug" | "command";
};

/** The lines [from, to) a step wrote. */
export type StepRange = { from: number; to: number };

type LogStep = { number: number; name: string; status: string; conclusion: string };

const TIMESTAMP = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) ?/;
const markers: [string, LogLine["kind"]][] = [
  ["##[group]", "group"],
  ["##[endgroup]", "endgroup"],
  ["##[error]", "error"],
  ["##[warning]", "warning"],
  ["##[debug]", "debug"],
  ["[command]", "command"],
];

/** Splits a job log into lines, reading each line's timestamp and workflow command marker. */
export function parseJobLog(log: string): LogLine[] {
  const raw = log.replace(/^\uFEFF/, "").split("\n");
  if (raw[raw.length - 1] === "") raw.pop();

  return raw.map((line, index) => {
    const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
    const stamp = TIMESTAMP.exec(clean);
    const rest = stamp ? clean.slice(stamp[0].length) : clean;
    const marker = markers.find(([prefix]) => rest.startsWith(prefix));

    return {
      number: index + 1,
      time: stamp?.[1] ?? "",
      text: marker && marker[1] !== "command" ? rest.slice(marker[0].length) : rest,
      kind: marker?.[1] ?? "text",
    };
  });
}

/**
 * Works out which lines belong to which step. GitHub's job log is one text: the job's setup comes
 * first, every step that runs a command or an action opens with a "Run ..." group, the post steps
 * follow after "Post job cleanup.", and the last step starts at "Cleaning up orphan processes".
 * Returns null when the log does not match the steps, so the caller can show it whole.
 */
export function stepRanges(lines: LogLine[], steps: LogStep[]): Map<number, StepRange> | null {
  const isPost = (step: LogStep) => step.name.startsWith("Post ");
  const setup = steps.find((step) => step.name === "Set up job");
  const complete = steps.find((step) => step.name === "Complete job");
  const posts = steps.filter(isPost);
  const users = steps.filter(
    (step) => step !== setup && step !== complete && !isPost(step) && step.conclusion !== "skipped",
  );

  const postStarts = lines.flatMap((line, index) =>
    line.text === "Post job cleanup." ? [index] : [],
  );
  const postStart = postStarts[0] ?? -1;
  const completeStart = lines.findIndex((line) => line.text.startsWith("Cleaning up orphan"));
  const end = lines.length;
  const afterUsers = [postStart, completeStart].filter((index) => index >= 0);
  const usersEnd = afterUsers.length > 0 ? Math.min(...afterUsers) : end;

  const runStarts: number[] = [];
  lines.forEach((line, index) => {
    if (index < usersEnd && line.kind === "group" && line.text.startsWith("Run ")) {
      runStarts.push(index);
    }
  });
  // A running job's log can be a poll behind its steps, so the newest step may have no group yet.
  const started = users.filter((step) => step.status !== "pending").slice(0, runStarts.length);
  if (runStarts.length > users.filter((step) => step.status !== "pending").length) return null;

  const ranges = new Map<number, StepRange>();
  if (setup) ranges.set(setup.number, { from: 0, to: runStarts[0] ?? usersEnd });
  started.forEach((step, index) => {
    ranges.set(step.number, { from: runStarts[index]!, to: runStarts[index + 1] ?? usersEnd });
  });
  posts.forEach((step, index) => {
    const from = postStarts[index];
    if (from === undefined) return;
    ranges.set(step.number, {
      from,
      to: postStarts[index + 1] ?? (completeStart >= 0 ? completeStart : end),
    });
  });
  if (complete && completeStart >= 0) ranges.set(complete.number, { from: completeStart, to: end });
  return ranges;
}

/** A line of a log as shown: a group's header, or a line inside or outside a group. */
export type LogRow = {
  line: LogLine;
  indent: boolean;
  /** Set on a group's header: whether it is open and how many lines it holds. */
  group?: { open: boolean; size: number };
};

/**
 * The rows to show for lines [from, to). A group is closed unless it holds an error or the
 * person opened it; `toggled` lists the groups, by the number of their first line, whose state
 * is flipped from that default.
 */
export function logRows(
  lines: LogLine[],
  range: StepRange,
  toggled: ReadonlySet<number>,
): LogRow[] {
  const rows: LogRow[] = [];
  let index = range.from;

  while (index < range.to) {
    const line = lines[index]!;
    if (line.kind === "endgroup") {
      index++;
      continue;
    }
    if (line.kind !== "group") {
      rows.push({ line, indent: false });
      index++;
      continue;
    }

    let close = index + 1;
    while (
      close < range.to &&
      lines[close]!.kind !== "endgroup" &&
      lines[close]!.kind !== "group"
    ) {
      close++;
    }
    const body = lines.slice(index + 1, close);
    const open = body.some((entry) => entry.kind === "error") !== toggled.has(line.number);
    rows.push({ line, indent: false, group: { open, size: body.length } });
    if (open) body.forEach((entry) => rows.push({ line: entry, indent: true }));
    index = close;
  }
  return rows;
}

/** A run of text with the classes its ANSI colors give it. */
export type StyledText = { text: string; className: string };

const COLORS: Record<number, string> = {
  30: "text-[#6b7686]",
  31: "text-[#ff6b78]",
  32: "text-[#2ee68a]",
  33: "text-[#f2c464]",
  34: "text-[#719bff]",
  35: "text-[#d9a6ff]",
  36: "text-[#6fe0ee]",
  37: "text-[#d7dfeb]",
  90: "text-[#8e9bae]",
  91: "text-[#ff8f98]",
  92: "text-[#6df0a8]",
  93: "text-[#ffd98a]",
  94: "text-[#9bb8ff]",
  95: "text-[#e5bfff]",
  96: "text-[#9cefff]",
  97: "text-white",
};

const ESCAPE = /\u001b\[([0-9;?]*)([A-Za-z])/g;

/** Turns a line with ANSI color codes into styled runs, dropping every other escape sequence. */
export function parseAnsi(text: string): StyledText[] {
  const runs: StyledText[] = [];
  let color = "";
  let bold = false;
  let last = 0;

  const push = (value: string) => {
    if (value)
      runs.push({ text: value, className: `${color} ${bold ? "font-semibold" : ""}`.trim() });
  };

  for (const match of text.matchAll(ESCAPE)) {
    push(text.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[2] !== "m") continue;

    const codes = (match[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i]!;
      if (code === 38 || code === 48) {
        i += codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0;
      } else if (code === 0) {
        color = "";
        bold = false;
      } else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code === 39) color = "";
      else if (COLORS[code]) color = COLORS[code]!;
    }
  }
  push(text.slice(last));
  return runs;
}
