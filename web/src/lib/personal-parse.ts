import { addDays, format, nextDay, type Day } from "date-fns";
import type { PersonalList, PersonalPriority, RecurrenceRule } from "./personal-types";

export type ParsedCaptureToken = {
  kind: "date" | "due" | "time" | "duration" | "priority" | "tag" | "list" | "recurrence" | "flag";
  label: string;
};

export type ParsedCapture = {
  title: string;
  dueDate: string | null;
  scheduledDate: string | null;
  scheduledStartMinutes: number | null;
  estimatedMinutes: number | null;
  priority: PersonalPriority;
  tags: string[];
  listId: string | null;
  recurrence: RecurrenceRule;
  someday: boolean;
  important: boolean;
  tokens: ParsedCaptureToken[];
};

const weekdayMap: Record<string, Day> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

/** Formats a Date as local YYYY-MM-DD for date-only task fields. */
export function toDateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Formats minutes from midnight into a compact 24h label such as 09:30. */
export function formatMinutes(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Formats a time range in compact 24h style for schedule pills. */
export function formatTimeRange(startMinutes: number, durationMinutes: number): string {
  return `${formatMinutes(startMinutes)}–${formatMinutes(startMinutes + durationMinutes)}`;
}

/** Formats an estimated duration such as 30m, 1h, or 1h 30m. */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${rem}m`;
}

function resolveDateWord(word: string, now: Date): string | null {
  const lower = word.toLowerCase();
  if (lower === "today") return toDateKey(now);
  if (lower === "tomorrow" || lower === "tom") return toDateKey(addDays(now, 1));
  if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) return lower;
  const weekday = weekdayMap[lower];
  if (weekday !== undefined) return toDateKey(nextDay(now, weekday));
  return null;
}

function parseClockTime(
  rawHours: string,
  rawMinutes: string | undefined,
  meridiem?: string,
): number | null {
  let hours = Number(rawHours);
  const minutes = rawMinutes ? Number(rawMinutes) : 0;
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }
  if (meridiem) {
    const suffix = meridiem.toLowerCase();
    if (hours < 1 || hours > 12) return null;
    if (suffix === "pm" && hours !== 12) hours += 12;
    if (suffix === "am" && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * Parses natural-language task capture strings into structured task properties.
 * Keeps due dates (`due friday`) distinct from scheduled calendar dates (`today 10am`).
 */
export function parsePersonalCapture(
  raw: string,
  lists: PersonalList[] = [],
  now: Date = new Date(),
): ParsedCapture {
  let text = raw.trim();
  let dueDate: string | null = null;
  let scheduledDate: string | null = null;
  let scheduledStartMinutes: number | null = null;
  let estimatedMinutes: number | null = null;
  let priority: PersonalPriority = "";
  let recurrence: RecurrenceRule = "";
  let someday = false;
  let important = false;
  let listId: string | null = null;
  const tags: string[] = [];
  const tokens: ParsedCaptureToken[] = [];

  text = text.replace(
    /\bdue\s+(today|tomorrow|tom|\d{4}-\d{2}-\d{2}|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?)\b/gi,
    (match, dateWord: string) => {
      const resolved = resolveDateWord(dateWord, now);
      if (!resolved) return match;
      dueDate = resolved;
      tokens.push({ kind: "due", label: `Due ${dateWord}` });
      return " ";
    },
  );

  const recurrencePatterns: Array<{ pattern: RegExp; rule: RecurrenceRule; label: string }> = [
    { pattern: /\b(?:every\s+weekday|weekdays)\b/gi, rule: "weekdays", label: "Weekdays" },
    { pattern: /\b(?:every\s+day|daily)\b/gi, rule: "daily", label: "Daily" },
    { pattern: /\b(?:every\s+week|weekly)\b/gi, rule: "weekly", label: "Weekly" },
    { pattern: /\b(?:every\s+month|monthly)\b/gi, rule: "monthly", label: "Monthly" },
  ];
  for (const entry of recurrencePatterns) {
    if (entry.pattern.test(text)) {
      recurrence = entry.rule;
      tokens.push({ kind: "recurrence", label: entry.label });
      text = text.replace(entry.pattern, " ");
    }
  }

  text = text.replace(
    /(?:\bat\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+(\d{1,2}):(\d{2})\b/gi,
    (
      match,
      h12: string | undefined,
      m12: string | undefined,
      ampm: string | undefined,
      h24: string | undefined,
      m24: string | undefined,
    ) => {
      const parsed = h12 ? parseClockTime(h12, m12, ampm) : h24 ? parseClockTime(h24, m24) : null;
      if (parsed === null) return match;
      scheduledStartMinutes = parsed;
      tokens.push({ kind: "time", label: formatMinutes(parsed) });
      return " ";
    },
  );

  text = text.replace(
    /\b(\d+(?:\.\d+)?)\s*(h|hr|hrs|m|min|mins)\b/gi,
    (match, amount: string, unit: string) => {
      const value = Number(amount);
      if (!Number.isFinite(value) || value <= 0) return match;
      const isHours = unit.toLowerCase().startsWith("h");
      const minutes = Math.round(isHours ? value * 60 : value);
      if (minutes < 5 || minutes > 480) return match;
      estimatedMinutes = minutes;
      tokens.push({ kind: "duration", label: formatDuration(minutes) });
      return " ";
    },
  );

  text = text.replace(
    /(?:^|\s)(!(?:urgent|high|medium|low)|p[1-4])\b/gi,
    (match, marker: string) => {
      const normalized = marker.toLowerCase();
      const mapped: Record<string, PersonalPriority> = {
        "!urgent": "urgent",
        p1: "urgent",
        "!high": "high",
        p2: "high",
        "!medium": "medium",
        p3: "medium",
        "!low": "low",
        p4: "low",
      };
      const next = mapped[normalized];
      if (!next) return match;
      priority = next;
      tokens.push({ kind: "priority", label: next[0]!.toUpperCase() + next.slice(1) });
      return " ";
    },
  );

  text = text.replace(/(?:^|\s)(!star|\*)(?=\s|$)/gi, () => {
    important = true;
    tokens.push({ kind: "flag", label: "Important" });
    return " ";
  });

  if (/\bsomeday\b/i.test(text)) {
    someday = true;
    tokens.push({ kind: "flag", label: "Someday" });
    text = text.replace(/\bsomeday\b/gi, " ");
  }

  text = text.replace(/(?:^|\s)#([a-z0-9][a-z0-9_-]*)/gi, (_, tag: string) => {
    const normalized = tag.toLowerCase();
    if (!tags.includes(normalized)) {
      tags.push(normalized);
      tokens.push({ kind: "tag", label: `#${normalized}` });
    }
    return " ";
  });

  if (lists.length) {
    text = text.replace(/(?:^|\s)@([a-z0-9][a-z0-9_-]*)/gi, (match, slug: string) => {
      const normalized = slug.toLowerCase().replace(/[-_]+/g, " ");
      const found = lists.find(
        (item) =>
          item.name.toLowerCase() === normalized ||
          item.name.toLowerCase().replace(/\s+/g, "-") === slug.toLowerCase(),
      );
      if (!found) return match;
      listId = found.id;
      tokens.push({ kind: "list", label: found.name });
      return " ";
    });
  }

  if (!someday) {
    if (/\bnext\s+week\b/i.test(text)) {
      scheduledDate = toDateKey(addDays(now, 7));
      tokens.push({ kind: "date", label: "Next week" });
      text = text.replace(/\bnext\s+week\b/gi, " ");
    } else {
      text = text.replace(
        /\b(today|tomorrow|tom|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?)\b/gi,
        (match, word: string) => {
          if (scheduledDate) return match;
          const resolved = resolveDateWord(word, now);
          if (!resolved) return match;
          scheduledDate = resolved;
          const label =
            word.toLowerCase() === "tom"
              ? "Tomorrow"
              : word[0]!.toUpperCase() + word.slice(1).toLowerCase();
          tokens.push({ kind: "date", label });
          return " ";
        },
      );
    }
  }

  if (scheduledStartMinutes !== null && !scheduledDate && !someday) {
    scheduledDate = toDateKey(now);
    tokens.push({ kind: "date", label: "Today" });
  }

  const title = text.replace(/\s+/g, " ").trim();

  return {
    title,
    dueDate,
    scheduledDate,
    scheduledStartMinutes,
    estimatedMinutes,
    priority,
    tags,
    listId,
    recurrence,
    someday,
    important,
    tokens,
  };
}
