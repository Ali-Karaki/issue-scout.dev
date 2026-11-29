import type { DurationStats } from "./types";

function finiteSorted(values: readonly number[]): number[] {
  return values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
}

/**
 * Percentile with linear interpolation between closest ranks
 * (same as numpy's default / Excel PERCENTILE.INC). p in [0, 100].
 * Returns null for an empty input. Non-finite values are ignored.
 */
export function percentile(values: readonly number[], p: number): number | null {
  const sorted = finiteSorted(values);
  if (sorted.length === 0) return null;
  const clamped = Math.min(100, Math.max(0, p));
  const rank = (clamped / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const loVal = sorted[lo]!;
  const hiVal = sorted[hi]!;
  return loVal + (hiVal - loVal) * (rank - lo);
}

/** Median: middle value (odd count) or mean of the two middle values (even count). */
export function median(values: readonly number[]): number | null {
  return percentile(values, 50);
}

export function roundTo(value: number, decimals = 1): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function durationStats(hours: readonly number[]): DurationStats {
  const valid = finiteSorted(hours);
  const med = median(valid);
  const p75 = percentile(valid, 75);
  return {
    count: valid.length,
    medianHours: med === null ? null : roundTo(med),
    p75Hours: p75 === null ? null : roundTo(p75),
  };
}

/** Parse an ISO date string to epoch ms, or null if missing/invalid. */
export function parseDate(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Hours between two ISO dates. Null if either is invalid or end < start
 * (clock skew or malformed data should not produce negative durations).
 */
export function hoursBetween(start: unknown, end: unknown): number | null {
  const s = parseDate(start);
  const e = parseDate(end);
  if (s === null || e === null || e < s) return null;
  return (e - s) / 3_600_000;
}

export interface GitHubUserLike {
  login?: unknown;
  type?: unknown;
}

/** True for GitHub App / bot accounts (type "Bot" or login ending in "[bot]"). */
export function isBot(user: GitHubUserLike | null | undefined): boolean {
  if (!user || typeof user !== "object") return false;
  if (user.type === "Bot") return true;
  return typeof user.login === "string" && user.login.toLowerCase().endsWith("[bot]");
}

/** Human-readable duration from hours: "45m", "12h", "3.2d". */
export function formatHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return "—";
  if (hours < 1) {
    const minutes = Math.round(hours * 60);
    return minutes < 1 ? "<1m" : `${minutes}m`;
  }
  if (hours < 48) return `${Math.round(hours)}h`;
  const days = hours / 24;
  return days < 10 ? `${roundTo(days)}d` : `${Math.round(days)}d`;
}
