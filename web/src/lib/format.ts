import {
  differenceInDays,
  differenceInHours,
  differenceInMinutes,
  differenceInSeconds,
} from "date-fns";

/** Turns a value such as "in_review" or "Should fix" into a CSS class suffix such as "in-review". */
export function slugify(value: string): string {
  return value.toLowerCase().replace(/[\s_]+/g, "-");
}

const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

/** Formats an API timestamp as a date, such as "Nov 6, 2024". */
export function formatDate(timestamp: string): string {
  return dateFormat.format(new Date(timestamp));
}

/** Formats an API timestamp relative to now, such as "2s ago" or "5h ago", and falls back to the date after a week. */
export function formatRelative(timestamp: string): string {
  const then = new Date(timestamp);
  const now = new Date();
  const seconds = differenceInSeconds(now, then);
  if (seconds < 60) return `${Math.max(seconds, 0)}s ago`;

  const minutes = differenceInMinutes(now, then);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = differenceInHours(now, then);
  if (hours < 24) return `${hours}h ago`;

  const days = differenceInDays(now, then);
  if (days < 7) return `${days}d ago`;

  return formatDate(timestamp);
}

/** Formats an API timestamp as a time of day, such as "11:28 AM". */
export function formatTime(timestamp: string): string {
  return timeFormat.format(new Date(timestamp));
}

/** Returns url when it is an http or https URL, which is safe to link to, and "" otherwise. */
export function webUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : "";
}

const countFormat = new Intl.NumberFormat("en-US");

/** A count with thousands separators, such as 36,393. */
export function formatCount(count: number): string {
  return countFormat.format(count);
}

/** A run time given in milliseconds, such as "45s", "3m 12s", or "1h 4m". */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
