"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { NormalizedIssue } from "@/lib/types";
import {
  addItem,
  applyCheckResults,
  countUnseen,
  importWatchlist,
  markAllSeen,
  markSeen,
  newlyChangedIds,
  nowIso,
  removeItem,
  shouldAutoCheck,
  watchlistStore,
  type ImportResult,
  type WatchlistState,
} from "@/lib/watchlist";
import { browserFetchJson, checkWatchlist, type CheckOutcome, type FetchJson } from "@/lib/watchlist-check";
import { showWatchlistNotification } from "@/lib/watchlist-notify";

export function useWatchlistState(): WatchlistState {
  return useSyncExternalStore(
    watchlistStore.subscribe,
    watchlistStore.getSnapshot,
    watchlistStore.getServerSnapshot
  );
}

export function useIsWatched(id: string): boolean {
  return useSyncExternalStore(
    watchlistStore.subscribe,
    () => watchlistStore.getSnapshot().items.some((i) => i.id === id),
    () => false
  );
}

export function useUnseenCount(): number {
  return useSyncExternalStore(
    watchlistStore.subscribe,
    () => countUnseen(watchlistStore.getSnapshot().items),
    () => 0
  );
}

export const watchlistActions = {
  toggle(issue: NormalizedIssue) {
    watchlistStore.update((s) =>
      s.items.some((i) => i.id === issue.id) ? removeItem(s, issue.id) : addItem(s, issue, nowIso())
    );
  },
  remove(id: string) {
    watchlistStore.update((s) => removeItem(s, id));
  },
  markSeen(id: string) {
    watchlistStore.update((s) => markSeen(s, id, nowIso()));
  },
  markAllSeen() {
    watchlistStore.update((s) => markAllSeen(s, nowIso()));
  },
  setNotify(on: boolean) {
    watchlistStore.update((s) => {
      if ((s.notify === true) === on) return s;
      const next = { ...s };
      if (on) next.notify = true;
      else delete next.notify;
      return next;
    });
  },
  importText(text: string): ImportResult {
    const res = importWatchlist(watchlistStore.getSnapshot(), text);
    if (res.ok) watchlistStore.update(() => res.state);
    return res;
  },
};

export interface RunCheckResult extends CheckOutcome {
  newlyChanged: number;
}

let inflight: Promise<RunCheckResult | null> | null = null;

/**
 * Runs one refresh check against the API and merges results into storage.
 * Only one check runs at a time per tab; `lastAttemptAt` throttles other tabs.
 */
export function runWatchlistCheck(fetchJson: FetchJson = browserFetchJson): Promise<RunCheckResult | null> {
  if (inflight) return inflight;
  const start = watchlistStore.getSnapshot();
  if (start.items.length === 0) return Promise.resolve(null);
  watchlistStore.update((s) => ({ ...s, lastAttemptAt: nowIso() }));
  inflight = (async () => {
    try {
      const outcome = await checkWatchlist(start.items, fetchJson);
      const before = watchlistStore.getSnapshot();
      const after = watchlistStore.update((s) => applyCheckResults(s, outcome.results, nowIso()));
      const changed = newlyChangedIds(before, after).length;
      if (changed > 0 && after.notify) showWatchlistNotification(changed);
      return { ...outcome, newlyChanged: changed };
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

const AUTO_CHECK_POLL_MS = 10 * 60 * 1000;

/** Runs a throttled background check (at most hourly) while mounted. */
export function useWatchlistAutoCheck() {
  useEffect(() => {
    const tick = () => {
      if (shouldAutoCheck(watchlistStore.getSnapshot(), Date.now())) {
        void runWatchlistCheck();
      }
    };
    const first = setTimeout(tick, 3000);
    const id = setInterval(tick, AUTO_CHECK_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
}

export function useRunCheck() {
  const [running, setRunning] = useState(false);
  const [last, setLast] = useState<RunCheckResult | null>(null);
  const run = useCallback(async () => {
    setRunning(true);
    try {
      const res = await runWatchlistCheck();
      setLast(res);
      return res;
    } finally {
      setRunning(false);
    }
  }, []);
  return { running, last, run };
}
