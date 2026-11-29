// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { NormalizedIssue } from "../types";
import { WATCHLIST_STORAGE_KEY, addItem, parseWatchlist, watchlistStore } from "../watchlist";

function issue(n: number): NormalizedIssue {
  return {
    id: `o/r#${n}`,
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/o/r/issues/${n}`,
    repo: "o/r",
    project: "tanstack",
    labels: [],
    languages: [],
    state: "open",
    comments: 0,
    updatedAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
  };
}

const NOW = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  localStorage.clear();
  watchlistStore._reset();
});

describe("watchlistStore (browser)", () => {
  it("persists updates and returns a stable snapshot", () => {
    const listener = vi.fn();
    const unsub = watchlistStore.subscribe(listener);
    watchlistStore.update((s) => addItem(s, issue(1), NOW));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(parseWatchlist(localStorage.getItem(WATCHLIST_STORAGE_KEY)).items).toHaveLength(1);
    expect(watchlistStore.getSnapshot()).toBe(watchlistStore.getSnapshot());
    unsub();
  });

  it("does not emit for no-op updates", () => {
    const listener = vi.fn();
    const unsub = watchlistStore.subscribe(listener);
    watchlistStore.update((s) => s);
    expect(listener).not.toHaveBeenCalled();
    unsub();
  });

  it("survives corrupt stored data", () => {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, "{not json");
    expect(watchlistStore.getSnapshot().items).toEqual([]);
    watchlistStore.update((s) => addItem(s, issue(2), NOW));
    expect(watchlistStore.getSnapshot().items).toHaveLength(1);
  });

  it("syncs from other tabs via the storage event", () => {
    const listener = vi.fn();
    const unsub = watchlistStore.subscribe(listener);
    const other = addItem(parseWatchlist(null), issue(3), NOW);
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(other));
    window.dispatchEvent(new StorageEvent("storage", { key: WATCHLIST_STORAGE_KEY }));
    expect(listener).toHaveBeenCalled();
    expect(watchlistStore.getSnapshot().items.map((i) => i.id)).toEqual(["o/r#3"]);
    unsub();
  });

  it("ignores storage events for other keys", () => {
    const listener = vi.fn();
    const unsub = watchlistStore.subscribe(listener);
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else" }));
    expect(listener).not.toHaveBeenCalled();
    unsub();
  });

  it("keeps working in memory when storage throws (quota)", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    watchlistStore.update((s) => addItem(s, issue(4), NOW));
    expect(watchlistStore.getSnapshot().items.map((i) => i.id)).toEqual(["o/r#4"]);
    spy.mockRestore();
  });
});
