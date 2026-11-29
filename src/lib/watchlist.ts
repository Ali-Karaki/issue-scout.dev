import type { IssueStatus, NormalizedIssue, ReadinessTier } from "./types";

/**
 * Client-side watchlist: issues the user starred, kept in this browser's
 * localStorage. No account, nothing leaves the browser except the normal
 * /api/issues/[project] reads used to refresh live state.
 */

export const WATCHLIST_STORAGE_KEY = "issuescout:watchlist:v1";
export const WATCHLIST_VERSION = 1;
/** Hard caps so corrupt or hostile data can't blow up the page. */
export const MAX_WATCHLIST_ITEMS = 500;
export const MAX_STORAGE_CHARS = 1_000_000;
const MAX_TEXT = 500;

const STATUSES: readonly IssueStatus[] = ["likely_unclaimed", "possible_wip", "stale"];
const READINESS: readonly ReadinessTier[] = ["high", "medium", "low"];

/** What the user had acknowledged the last time they looked at the item. */
export interface WatchSnapshot {
  comments: number;
  status: IssueStatus;
  updatedAt: string;
  /** True when the user already acknowledged that the issue left the data. */
  gone: boolean;
  seenAt: string;
}

/**
 * A watched issue. The top-level issue fields hold the latest known state
 * (from when it was saved, or from the most recent refresh check);
 * `lastSeen` holds what the user last acknowledged.
 */
export interface WatchedIssue {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  project: string;
  status: IssueStatus;
  readiness: ReadinessTier;
  comments: number;
  updatedAt: string;
  savedAt: string;
  lastSeen: WatchSnapshot;
  /** Not found in the latest data on the last check (closed or dropped). */
  gone?: boolean;
  lastCheckedAt?: string;
}

export interface WatchlistState {
  version: typeof WATCHLIST_VERSION;
  items: WatchedIssue[];
  /** Last completed refresh check (ISO). */
  lastCheckAt?: string;
  /** Last started refresh check (ISO); used for cross-tab throttling. */
  lastAttemptAt?: string;
  /** User opted into browser notifications. */
  notify?: boolean;
}

export const EMPTY_WATCHLIST: WatchlistState = Object.freeze({
  version: WATCHLIST_VERSION,
  items: Object.freeze([]) as unknown as WatchedIssue[],
}) as WatchlistState;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown, max = MAX_TEXT): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s || s.length > max) return null;
  return s;
}

function isoDate(v: unknown): string | null {
  const s = str(v, 64);
  if (!s) return null;
  return Number.isFinite(Date.parse(s)) ? s : null;
}

function count(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : null;
}

function status(v: unknown): IssueStatus | null {
  return STATUSES.includes(v as IssueStatus) ? (v as IssueStatus) : null;
}

function readiness(v: unknown): ReadinessTier | null {
  return READINESS.includes(v as ReadinessTier) ? (v as ReadinessTier) : null;
}

/** Only GitHub https URLs are rendered as links; anything else is rejected. */
export function isSafeGithubUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > MAX_TEXT) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname === "github.com";
  } catch {
    return false;
  }
}

/** Returns a clean WatchedIssue or null if the value is not a valid item. */
export function sanitizeItem(raw: unknown): WatchedIssue | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 300);
  const number = count(raw.number);
  const title = str(raw.title) ?? "";
  const url = isSafeGithubUrl(raw.url) ? raw.url : null;
  const repo = str(raw.repo, 200);
  const project = str(raw.project, 100);
  const st = status(raw.status);
  const rd = readiness(raw.readiness) ?? "low";
  const comments = count(raw.comments);
  const updatedAt = isoDate(raw.updatedAt);
  const savedAt = isoDate(raw.savedAt);
  if (
    !id || number === null || number === 0 || !url || !repo || !project ||
    !st || comments === null || !updatedAt || !savedAt
  ) {
    return null;
  }
  const ls = isObject(raw.lastSeen) ? raw.lastSeen : {};
  const lastSeen: WatchSnapshot = {
    comments: count(ls.comments) ?? comments,
    status: status(ls.status) ?? st,
    updatedAt: isoDate(ls.updatedAt) ?? updatedAt,
    gone: ls.gone === true,
    seenAt: isoDate(ls.seenAt) ?? savedAt,
  };
  const item: WatchedIssue = {
    id,
    number,
    title,
    url,
    repo,
    project,
    status: st,
    readiness: rd,
    comments,
    updatedAt,
    savedAt,
    lastSeen,
  };
  if (raw.gone === true) item.gone = true;
  const checked = isoDate(raw.lastCheckedAt);
  if (checked) item.lastCheckedAt = checked;
  return item;
}

function dedupe(items: WatchedIssue[]): WatchedIssue[] {
  const seen = new Set<string>();
  const out: WatchedIssue[] = [];
  for (const it of items) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return out;
}

/** Parses stored JSON. Never throws; corrupt/oversized/old data â†’ empty. */
export function parseWatchlist(raw: string | null | undefined): WatchlistState {
  if (!raw || raw.length > MAX_STORAGE_CHARS) return EMPTY_WATCHLIST;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_WATCHLIST;
  }
  if (!isObject(data) || data.version !== WATCHLIST_VERSION || !Array.isArray(data.items)) {
    return EMPTY_WATCHLIST;
  }
  const items = dedupe(
    data.items
      .slice(0, MAX_WATCHLIST_ITEMS * 2)
      .map(sanitizeItem)
      .filter((x): x is WatchedIssue => x !== null)
  );
  const state: WatchlistState = { version: WATCHLIST_VERSION, items };
  const lastCheckAt = isoDate(data.lastCheckAt);
  if (lastCheckAt) state.lastCheckAt = lastCheckAt;
  const lastAttemptAt = isoDate(data.lastAttemptAt);
  if (lastAttemptAt) state.lastAttemptAt = lastAttemptAt;
  if (data.notify === true) state.notify = true;
  return state;
}

// ---------------------------------------------------------------------------
// Pure transitions
// ---------------------------------------------------------------------------

export function itemFromIssue(issue: NormalizedIssue, now: string): WatchedIssue {
  return {
    id: issue.id,
    number: issue.number,
    title: issue.title ?? "",
    url: issue.url,
    repo: issue.repo,
    project: issue.project,
    status: issue.status,
    readiness: issue.readiness,
    comments: issue.comments,
    updatedAt: issue.updatedAt,
    savedAt: now,
    lastSeen: {
      comments: issue.comments,
      status: issue.status,
      updatedAt: issue.updatedAt,
      gone: false,
      seenAt: now,
    },
  };
}

export function addItem(state: WatchlistState, issue: NormalizedIssue, now: string): WatchlistState {
  if (state.items.some((i) => i.id === issue.id)) return state;
  if (state.items.length >= MAX_WATCHLIST_ITEMS) return state;
  const item = sanitizeItem(itemFromIssue(issue, now));
  if (!item) return state;
  return { ...state, items: [item, ...state.items] };
}

export function removeItem(state: WatchlistState, id: string): WatchlistState {
  if (!state.items.some((i) => i.id === id)) return state;
  return { ...state, items: state.items.filter((i) => i.id !== id) };
}

function seen(item: WatchedIssue, now: string): WatchedIssue {
  return {
    ...item,
    lastSeen: {
      comments: item.comments,
      status: item.status,
      updatedAt: item.updatedAt,
      gone: item.gone === true,
      seenAt: now,
    },
  };
}

export function markSeen(state: WatchlistState, id: string, now: string): WatchlistState {
  if (!state.items.some((i) => i.id === id)) return state;
  return { ...state, items: state.items.map((i) => (i.id === id ? seen(i, now) : i)) };
}

export function markAllSeen(state: WatchlistState, now: string): WatchlistState {
  if (!state.items.some(hasUnseenChanges)) return state;
  return { ...state, items: state.items.map((i) => seen(i, now)) };
}

export type CheckResult =
  | { kind: "found"; issue: NormalizedIssue }
  | { kind: "gone" };

/**
 * Merges check results into the *current* state (read at apply time, so items
 * removed while the check was running stay removed). Items without a result
 * were not checked and are left untouched.
 */
export function applyCheckResults(
  state: WatchlistState,
  results: Map<string, CheckResult>,
  now: string
): WatchlistState {
  const items = state.items.map((item) => {
    const r = results.get(item.id);
    if (!r) return item;
    if (r.kind === "gone") return { ...item, gone: true, lastCheckedAt: now };
    const live = r.issue;
    const next: WatchedIssue = { ...item, lastCheckedAt: now };
    delete next.gone;
    if (typeof live.title === "string" && live.title.trim()) next.title = live.title.trim().slice(0, MAX_TEXT);
    if (isSafeGithubUrl(live.url)) next.url = live.url;
    const st = status(live.status);
    if (st) next.status = st;
    const rd = readiness(live.readiness);
    if (rd) next.readiness = rd;
    const c = count(live.comments);
    if (c !== null) {
      next.comments = c;
      // Deleted comments lower the baseline, so a later new comment still shows.
      if (c < item.lastSeen.comments) next.lastSeen = { ...item.lastSeen, comments: c };
    }
    const u = isoDate(live.updatedAt);
    if (u) next.updatedAt = u;
    return next;
  });
  return { ...state, items, lastCheckAt: now };
}

// ---------------------------------------------------------------------------
// Change detection ("subscriptions")
// ---------------------------------------------------------------------------

export interface ItemChanges {
  newComments: number;
  statusChange: { from: IssueStatus; to: IssueStatus } | null;
  updated: boolean;
  gone: boolean;
  /** Issue reappeared in the data after the user acknowledged it as gone. */
  reappeared: boolean;
}

export function getChanges(item: WatchedIssue): ItemChanges {
  const ls = item.lastSeen;
  const gone = item.gone === true && !ls.gone;
  const reappeared = item.gone !== true && ls.gone;
  return {
    newComments: Math.max(0, item.comments - ls.comments),
    statusChange: item.status !== ls.status ? { from: ls.status, to: item.status } : null,
    updated: Date.parse(item.updatedAt) > Date.parse(ls.updatedAt),
    gone,
    reappeared,
  };
}

export function hasUnseenChanges(item: WatchedIssue): boolean {
  const c = getChanges(item);
  return c.newComments > 0 || c.statusChange !== null || c.updated || c.gone || c.reappeared;
}

export function countUnseen(items: readonly WatchedIssue[]): number {
  return items.reduce((n, i) => n + (hasUnseenChanges(i) ? 1 : 0), 0);
}

/** Identity of an item's unseen state; changes when there is something new to notify about. */
function changeSignature(item: WatchedIssue): string | null {
  if (!hasUnseenChanges(item)) return null;
  return `${item.comments}|${item.status}|${item.updatedAt}|${item.gone === true}`;
}

/** Ids whose unseen state is new or different after a check. Drives notifications. */
export function newlyChangedIds(before: WatchlistState, after: WatchlistState): string[] {
  const prev = new Map(before.items.map((i) => [i.id, changeSignature(i)]));
  const out: string[] = [];
  for (const item of after.items) {
    const sig = changeSignature(item);
    if (sig !== null && sig !== prev.get(item.id)) out.push(item.id);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------

export function exportWatchlist(state: WatchlistState): string {
  return JSON.stringify(
    { version: WATCHLIST_VERSION, exportedAt: new Date().toISOString(), items: state.items },
    null,
    2
  );
}

export type ImportResult =
  | { ok: true; state: WatchlistState; added: number; skipped: number }
  | { ok: false; error: string };

/**
 * Validates an exported file and merges it into `state`. Existing items win
 * on id conflicts. Accepts a full export object or a bare array of items.
 */
export function importWatchlist(state: WatchlistState, text: string): ImportResult {
  if (text.length > MAX_STORAGE_CHARS) return { ok: false, error: "File is too large." };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }
  let rawItems: unknown[];
  if (Array.isArray(data)) {
    rawItems = data;
  } else if (isObject(data) && Array.isArray(data.items)) {
    if (data.version !== undefined && data.version !== WATCHLIST_VERSION) {
      return { ok: false, error: "Unsupported watchlist version." };
    }
    rawItems = data.items;
  } else {
    return { ok: false, error: "File is not an IssueScout watchlist export." };
  }
  const existing = new Set(state.items.map((i) => i.id));
  const incoming: WatchedIssue[] = [];
  let valid = 0;
  for (const raw of rawItems.slice(0, MAX_WATCHLIST_ITEMS * 2)) {
    const item = sanitizeItem(raw);
    if (!item) continue;
    valid++;
    if (existing.has(item.id)) continue;
    existing.add(item.id);
    incoming.push(item);
  }
  if (rawItems.length > 0 && valid === 0) {
    return { ok: false, error: "No valid issues found in file." };
  }
  const room = Math.max(0, MAX_WATCHLIST_ITEMS - state.items.length);
  const accepted = incoming.slice(0, room);
  const skipped = rawItems.length - accepted.length;
  return {
    ok: true,
    state: accepted.length ? { ...state, items: [...state.items, ...accepted] } : state,
    added: accepted.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------
// Throttling
// ---------------------------------------------------------------------------

export const CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** True when no check started or finished within the interval. */
export function shouldAutoCheck(state: WatchlistState, nowMs: number, intervalMs = CHECK_INTERVAL_MS): boolean {
  if (state.items.length === 0) return false;
  const last = Math.max(
    state.lastCheckAt ? Date.parse(state.lastCheckAt) : 0,
    state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : 0
  );
  // A timestamp in the future (clock skew, tampering) shouldn't block forever.
  if (last > nowMs) return true;
  return nowMs - last >= intervalMs;
}

// ---------------------------------------------------------------------------
// localStorage-backed store (SSR safe, cross-tab synced)
// ---------------------------------------------------------------------------

type Listener = () => void;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<Listener>();
let cachedRaw: string | null | undefined;
let cachedState: WatchlistState = EMPTY_WATCHLIST;
/** In-memory fallback when storage is unavailable or full. */
let memoryState: WatchlistState | null = null;

function readRaw(): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(WATCHLIST_STORAGE_KEY);
  } catch {
    return null;
  }
}

function emit() {
  for (const l of listeners) l();
}

function onStorage(e: StorageEvent) {
  if (e.key !== null && e.key !== WATCHLIST_STORAGE_KEY) return;
  memoryState = null;
  cachedRaw = undefined;
  emit();
}

export const watchlistStore = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    if (listeners.size === 1 && typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  },

  /** Stable reference while the stored string is unchanged. */
  getSnapshot(): WatchlistState {
    if (memoryState) return memoryState;
    const raw = readRaw();
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedState = parseWatchlist(raw);
    }
    return cachedState;
  },

  getServerSnapshot(): WatchlistState {
    return EMPTY_WATCHLIST;
  },

  /** Applies a pure transition to the latest state and persists it. */
  update(fn: (state: WatchlistState) => WatchlistState): WatchlistState {
    const prev = watchlistStore.getSnapshot();
    const next = fn(prev);
    if (next === prev) return prev;
    const raw = JSON.stringify(next);
    const storage = getStorage();
    let persisted = false;
    if (storage && raw.length <= MAX_STORAGE_CHARS) {
      try {
        storage.setItem(WATCHLIST_STORAGE_KEY, raw);
        persisted = true;
      } catch {
        // Quota exceeded or storage disabled: keep working in memory.
      }
    }
    if (persisted) {
      memoryState = null;
      cachedRaw = raw;
      cachedState = next;
    } else {
      memoryState = next;
    }
    emit();
    return next;
  },

  /** Test helper: drop caches so the next read comes from storage. */
  _reset() {
    memoryState = null;
    cachedRaw = undefined;
    cachedState = EMPTY_WATCHLIST;
  },
};

export function nowIso(): string {
  return new Date().toISOString();
}

/** Short relative time, e.g. "just now", "5 min ago", "3 h ago", "2 d ago". */
export function formatAgo(iso: string | undefined, nowMs: number): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "never";
  const diff = Math.max(0, nowMs - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** Unseen first, then most recently saved. */
export function sortForDisplay(items: readonly WatchedIssue[]): WatchedIssue[] {
  return [...items].sort(
    (a, b) =>
      Number(hasUnseenChanges(b)) - Number(hasUnseenChanges(a)) ||
      Date.parse(b.savedAt) - Date.parse(a.savedAt)
  );
}
