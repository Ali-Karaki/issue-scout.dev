import type { SampleWindow } from "./types";

export { formatHours } from "./stats";

export function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 100)}%`;
}

function formatDate(iso: string, withYear: boolean): string | null {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear && { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** "Mar 3 – Mar 28, 2026", or "" when the window is missing or malformed. */
export function formatWindow(window: SampleWindow | null | undefined): string {
  if (!window) return "";
  const from = formatDate(window.oldest, false);
  const to = formatDate(window.newest, true);
  if (!from || !to) return "";
  return `${from} – ${to}`;
}

/** Fetch JSON from our API, surfacing the API's `error` message on failure. */
export async function fetchApiJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    let message = `API error ${res.status}`;
    try {
      const data = await res.json();
      if (data && typeof data.error === "string") message = data.error;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}
