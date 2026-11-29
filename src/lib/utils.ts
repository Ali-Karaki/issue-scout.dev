const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_WEEK_MS = 7 * ONE_DAY_MS;

/** "Mar 3, 2026". Fixed locale and time zone, so server and browser render the same text. */
export function formatAbsoluteDate(s: string | null | undefined): string {
  if (!s) return "";
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * "today", "3d ago", or an absolute date for anything older than a week.
 * Pass `now: null` to always get the absolute date: relative text depends on
 * the clock, so server-rendered HTML (cached for hours) must not use it.
 */
export function formatDate(
  s: string | null | undefined,
  now: number | null = Date.now()
): string {
  if (!s) return "";
  if (now === null) return formatAbsoluteDate(s);
  const d = new Date(s);
  const diff = now - d.getTime();
  if (diff < ONE_DAY_MS) return "today";
  if (diff < ONE_WEEK_MS) return `${Math.floor(diff / ONE_DAY_MS)}d ago`;
  return formatAbsoluteDate(s);
}
