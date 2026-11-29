import { describe, it, expect } from "vitest";
import type { NormalizedIssue } from "../types";
import {
  EMPTY_WATCHLIST,
  MAX_STORAGE_CHARS,
  MAX_WATCHLIST_ITEMS,
  WATCHLIST_VERSION,
  addItem,
  applyCheckResults,
  countUnseen,
  exportWatchlist,
  formatAgo,
  getChanges,
  hasUnseenChanges,
  importWatchlist,
  isSafeGithubUrl,
  itemFromIssue,
  markAllSeen,
  markSeen,
  newlyChangedIds,
  parseWatchlist,
  removeItem,
  sanitizeItem,
  shouldAutoCheck,
  sortForDisplay,
  watchlistStore,
  type CheckResult,
  type WatchlistState,
} from "../watchlist";

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const T2 = "2026-01-03T00:00:00.000Z";

function issue(n: number, over: Partial<NormalizedIssue> = {}): NormalizedIssue {
  return {
    id: `owner/repo#${n}`,
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/owner/repo/issues/${n}`,
    repo: "owner/repo",
    project: "tanstack",
    labels: [],
    languages: [],
    state: "open",
    comments: 1,
    updatedAt: T0,
    createdAt: T0,
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
    ...over,
  };
}

function withItems(...issues: NormalizedIssue[]): WatchlistState {
  return issues.reduce((s, i) => addItem(s, i, T0), EMPTY_WATCHLIST as WatchlistState);
}

describe("parseWatchlist", () => {
  it("returns empty for null, empty, corrupt or non-object JSON", () => {
    for (const raw of [null, undefined, "", "{", "null", "42", "[]", '"x"', "{}"]) {
      expect(parseWatchlist(raw)).toEqual(EMPTY_WATCHLIST);
    }
  });

  it("returns empty for wrong version or non-array items", () => {
    expect(parseWatchlist(JSON.stringify({ version: 2, items: [] }))).toEqual(EMPTY_WATCHLIST);
    expect(parseWatchlist(JSON.stringify({ version: 1, items: {} }))).toEqual(EMPTY_WATCHLIST);
  });

  it("returns empty for oversized data without parsing", () => {
    expect(parseWatchlist("x".repeat(MAX_STORAGE_CHARS + 1))).toEqual(EMPTY_WATCHLIST);
  });

  it("round-trips valid state and drops invalid items", () => {
    const s = withItems(issue(1), issue(2));
    const raw = JSON.stringify({
      ...s,
      items: [...s.items, { id: "bad" }, null, 7, { ...s.items[0], url: "javascript:alert(1)", id: "x#1" }],
      lastCheckAt: T1,
      notify: true,
    });
    const parsed = parseWatchlist(raw);
    expect(parsed.items.map((i) => i.id)).toEqual(["owner/repo#2", "owner/repo#1"]);
    expect(parsed.lastCheckAt).toBe(T1);
    expect(parsed.notify).toBe(true);
  });

  it("dedupes by id and caps item count", () => {
    const item = itemFromIssue(issue(1), T0);
    const many = Array.from({ length: MAX_WATCHLIST_ITEMS + 50 }, (_, k) => ({
      ...item,
      id: `owner/repo#${k % (MAX_WATCHLIST_ITEMS + 10)}`,
    }));
    const parsed = parseWatchlist(JSON.stringify({ version: WATCHLIST_VERSION, items: many }));
    expect(parsed.items.length).toBe(MAX_WATCHLIST_ITEMS);
    expect(new Set(parsed.items.map((i) => i.id)).size).toBe(MAX_WATCHLIST_ITEMS);
  });

  it("ignores invalid meta fields", () => {
    const parsed = parseWatchlist(JSON.stringify({ version: 1, items: [], lastCheckAt: "nope", notify: "yes" }));
    expect(parsed.lastCheckAt).toBeUndefined();
    expect(parsed.notify).toBeUndefined();
  });
});

describe("sanitizeItem", () => {
  it("fills a missing lastSeen from current values", () => {
    const item = itemFromIssue(issue(3), T0) as unknown as Record<string, unknown>;
    delete item.lastSeen;
    const s = sanitizeItem(item);
    expect(s?.lastSeen).toEqual({ comments: 1, status: "likely_unclaimed", updatedAt: T0, gone: false, seenAt: T0 });
    expect(s && hasUnseenChanges(s)).toBe(false);
  });

  it("rejects bad numbers, statuses, dates and urls", () => {
    const base = itemFromIssue(issue(3), T0);
    expect(sanitizeItem({ ...base, number: -1 })).toBeNull();
    expect(sanitizeItem({ ...base, number: 1.5 })).toBeNull();
    expect(sanitizeItem({ ...base, comments: "3" })).toBeNull();
    expect(sanitizeItem({ ...base, status: "claimed" })).toBeNull();
    expect(sanitizeItem({ ...base, updatedAt: "yesterday" })).toBeNull();
    expect(sanitizeItem({ ...base, url: "http://github.com/a" })).toBeNull();
    expect(sanitizeItem({ ...base, url: "https://evil.example/a" })).toBeNull();
    expect(sanitizeItem({ ...base, id: "x".repeat(1000) })).toBeNull();
  });

  it("defaults unknown readiness to low", () => {
    expect(sanitizeItem({ ...itemFromIssue(issue(3), T0), readiness: "??" })?.readiness).toBe("low");
  });
});

describe("isSafeGithubUrl", () => {
  it("accepts only https github.com", () => {
    expect(isSafeGithubUrl("https://github.com/a/b/issues/1")).toBe(true);
    expect(isSafeGithubUrl("https://github.com.evil.io/x")).toBe(false);
    expect(isSafeGithubUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeGithubUrl("not a url")).toBe(false);
    expect(isSafeGithubUrl(undefined)).toBe(false);
  });
});

describe("add / remove", () => {
  it("adds once and removes", () => {
    let s = withItems(issue(1));
    expect(addItem(s, issue(1), T1)).toBe(s);
    s = addItem(s, issue(2), T1);
    expect(s.items.map((i) => i.id)).toEqual(["owner/repo#2", "owner/repo#1"]);
    s = removeItem(s, "owner/repo#1");
    expect(s.items.map((i) => i.id)).toEqual(["owner/repo#2"]);
    expect(removeItem(s, "missing")).toBe(s);
  });

  it("refuses issues with unsafe urls", () => {
    expect(addItem(EMPTY_WATCHLIST, issue(1, { url: "javascript:x" }), T0).items).toHaveLength(0);
  });
});

describe("check results and changes", () => {
  it("detects comments, status, update; mark seen clears", () => {
    const s0 = withItems(issue(1), issue(2));
    const results = new Map<string, CheckResult>([
      ["owner/repo#1", { kind: "found", issue: issue(1, { comments: 4, status: "possible_wip", updatedAt: T1 }) }],
    ]);
    const s1 = applyCheckResults(s0, results, T2);
    const a = s1.items.find((i) => i.id === "owner/repo#1")!;
    const b = s1.items.find((i) => i.id === "owner/repo#2")!;
    expect(getChanges(a)).toEqual({
      newComments: 3,
      statusChange: { from: "likely_unclaimed", to: "possible_wip" },
      updated: true,
      gone: false,
      reappeared: false,
    });
    expect(a.lastCheckedAt).toBe(T2);
    expect(b).toEqual(s0.items.find((i) => i.id === "owner/repo#2"));
    expect(s1.lastCheckAt).toBe(T2);
    expect(countUnseen(s1.items)).toBe(1);
    const s2 = markSeen(s1, "owner/repo#1", T2);
    expect(countUnseen(s2.items)).toBe(0);
  });

  it("treats comment decreases as no new comments", () => {
    const s = applyCheckResults(withItems(issue(1, { comments: 5 })), new Map([["owner/repo#1", { kind: "found", issue: issue(1, { comments: 2 }) } as CheckResult]]), T1);
    expect(getChanges(s.items[0]).newComments).toBe(0);
    expect(hasUnseenChanges(s.items[0])).toBe(false);
    // A comment added after the deletion still counts as new.
    const s2 = applyCheckResults(s, new Map([["owner/repo#1", { kind: "found", issue: issue(1, { comments: 3 }) } as CheckResult]]), T2);
    expect(getChanges(s2.items[0]).newComments).toBe(1);
  });

  it("marks gone, acknowledges, then flags reappearance", () => {
    const s1 = applyCheckResults(withItems(issue(1)), new Map([["owner/repo#1", { kind: "gone" } as CheckResult]]), T1);
    expect(getChanges(s1.items[0]).gone).toBe(true);
    const s2 = markAllSeen(s1, T1);
    expect(hasUnseenChanges(s2.items[0])).toBe(false);
    const s3 = applyCheckResults(s2, new Map([["owner/repo#1", { kind: "found", issue: issue(1) } as CheckResult]]), T2);
    expect(s3.items[0].gone).toBeUndefined();
    expect(getChanges(s3.items[0]).reappeared).toBe(true);
  });

  it("ignores results for items removed during the check and malformed live fields", () => {
    const s = withItems(issue(1));
    const results = new Map<string, CheckResult>([
      ["owner/repo#9", { kind: "found", issue: issue(9) }],
      ["owner/repo#1", { kind: "found", issue: { ...issue(1), comments: -3, status: "x", url: "javascript:x", updatedAt: "bad" } as unknown as NormalizedIssue }],
    ]);
    const out = applyCheckResults(s, results, T1);
    expect(out.items.map((i) => i.id)).toEqual(["owner/repo#1"]);
    expect(out.items[0]).toMatchObject({ comments: 1, status: "likely_unclaimed", url: issue(1).url, updatedAt: T0 });
  });

  it("newlyChangedIds reports only new or different unseen states", () => {
    const s0 = withItems(issue(1), issue(2));
    const r1 = new Map<string, CheckResult>([["owner/repo#1", { kind: "found", issue: issue(1, { comments: 2 }) }]]);
    const s1 = applyCheckResults(s0, r1, T1);
    expect(newlyChangedIds(s0, s1)).toEqual(["owner/repo#1"]);
    const s2 = applyCheckResults(s1, r1, T2);
    expect(newlyChangedIds(s1, s2)).toEqual([]);
    const s3 = applyCheckResults(s2, new Map([["owner/repo#1", { kind: "found", issue: issue(1, { comments: 3 }) } as CheckResult]]), T2);
    expect(newlyChangedIds(s2, s3)).toEqual(["owner/repo#1"]);
  });

  it("sortForDisplay puts unseen first", () => {
    const s0 = withItems(issue(1), issue(2));
    const s1 = applyCheckResults(s0, new Map([["owner/repo#1", { kind: "found", issue: issue(1, { comments: 9 }) } as CheckResult]]), T1);
    expect(sortForDisplay(s1.items)[0].id).toBe("owner/repo#1");
  });
});

describe("export / import", () => {
  it("round-trips through export", () => {
    const s = withItems(issue(1), issue(2));
    const res = importWatchlist(EMPTY_WATCHLIST, exportWatchlist(s));
    expect(res.ok && res.state.items).toEqual(s.items);
    expect(res.ok && res.added).toBe(2);
  });

  it("merges, keeping existing items on conflict", () => {
    const existing = withItems(issue(1, { title: "Mine" }));
    const res = importWatchlist(existing, exportWatchlist(withItems(issue(1, { title: "Theirs" }), issue(2))));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.added).toBe(1);
    expect(res.skipped).toBe(1);
    expect(res.state.items.find((i) => i.id === "owner/repo#1")?.title).toBe("Mine");
  });

  it("accepts a bare array", () => {
    const res = importWatchlist(EMPTY_WATCHLIST, JSON.stringify(withItems(issue(1)).items));
    expect(res.ok && res.added).toBe(1);
  });

  it("rejects bad input with a message", () => {
    expect(importWatchlist(EMPTY_WATCHLIST, "{oops")).toEqual({ ok: false, error: "File is not valid JSON." });
    expect(importWatchlist(EMPTY_WATCHLIST, '{"foo":1}').ok).toBe(false);
    expect(importWatchlist(EMPTY_WATCHLIST, '{"version":9,"items":[]}').ok).toBe(false);
    expect(importWatchlist(EMPTY_WATCHLIST, '[{"id":1}]').ok).toBe(false);
    expect(importWatchlist(EMPTY_WATCHLIST, "x".repeat(MAX_STORAGE_CHARS + 1)).ok).toBe(false);
  });

  it("accepts an empty export", () => {
    const res = importWatchlist(EMPTY_WATCHLIST, '{"version":1,"items":[]}');
    expect(res.ok && res.added).toBe(0);
  });

  it("does not exceed the item cap", () => {
    const full = parseWatchlist(
      JSON.stringify({
        version: 1,
        items: Array.from({ length: MAX_WATCHLIST_ITEMS }, (_, k) => itemFromIssue(issue(k + 1), T0)),
      })
    );
    const res = importWatchlist(full, exportWatchlist(withItems(issue(99999))));
    expect(res.ok && res.state.items.length).toBe(MAX_WATCHLIST_ITEMS);
    expect(res.ok && res.added).toBe(0);
  });
});

describe("shouldAutoCheck", () => {
  const now = Date.parse(T2);
  it("is false with no items, true when never checked", () => {
    expect(shouldAutoCheck(EMPTY_WATCHLIST, now)).toBe(false);
    expect(shouldAutoCheck(withItems(issue(1)), now)).toBe(true);
  });
  it("throttles on the later of lastCheckAt and lastAttemptAt", () => {
    const s = { ...withItems(issue(1)), lastCheckAt: T0, lastAttemptAt: new Date(now - 10 * 60_000).toISOString() };
    expect(shouldAutoCheck(s, now)).toBe(false);
    expect(shouldAutoCheck({ ...s, lastAttemptAt: undefined }, now)).toBe(true);
  });
  it("does not get stuck on a future timestamp", () => {
    expect(shouldAutoCheck({ ...withItems(issue(1)), lastCheckAt: "2099-01-01T00:00:00Z" }, now)).toBe(true);
  });
});

describe("formatAgo", () => {
  const now = Date.parse(T2);
  it("formats ranges", () => {
    expect(formatAgo(undefined, now)).toBe("never");
    expect(formatAgo("bad", now)).toBe("never");
    expect(formatAgo(T2, now)).toBe("just now");
    expect(formatAgo(new Date(now - 5 * 60_000).toISOString(), now)).toBe("5 min ago");
    expect(formatAgo(new Date(now - 3 * 3600_000).toISOString(), now)).toBe("3 h ago");
    expect(formatAgo(T0, now)).toBe("2 d ago");
  });
});

describe("watchlistStore on the server (no window)", () => {
  it("returns the empty snapshot and does not throw on update", () => {
    watchlistStore._reset();
    expect(watchlistStore.getSnapshot()).toBe(EMPTY_WATCHLIST);
    expect(watchlistStore.getServerSnapshot()).toBe(EMPTY_WATCHLIST);
    const unsub = watchlistStore.subscribe(() => {});
    const next = watchlistStore.update((s) => addItem(s, issue(1), T0));
    expect(next.items).toHaveLength(1);
    unsub();
    watchlistStore._reset();
  });
});
