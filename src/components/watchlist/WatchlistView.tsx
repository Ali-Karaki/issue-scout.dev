"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Link } from "next-view-transitions";
import { formatDate } from "@/lib/utils";
import { getClaimStatusLabel } from "@/lib/terminology";
import type { IssueStatus } from "@/lib/types";
import {
  MAX_STORAGE_CHARS,
  countUnseen,
  exportWatchlist,
  formatAgo,
  getChanges,
  hasUnseenChanges,
  sortForDisplay,
  watchlistStore,
  type WatchedIssue,
} from "@/lib/watchlist";
import {
  getNotificationPermission,
  requestNotificationPermission,
  type NotifyPermission,
} from "@/lib/watchlist-notify";
import { useRunCheck, useWatchlistState, watchlistActions } from "@/hooks/use-watchlist";

const STATUS_STYLES: Record<IssueStatus, string> = {
  likely_unclaimed: "bg-emerald-900/50 text-emerald-400 border-emerald-700",
  possible_wip: "bg-amber-900/50 text-amber-400 border-amber-700",
  stale: "bg-zinc-700 text-zinc-400 border-zinc-600",
};

const BTN =
  "min-h-[36px] px-3 py-1.5 rounded-lg text-sm font-medium transition-colors bg-zinc-800 border border-zinc-600 text-zinc-300 hover:text-zinc-100 hover:border-zinc-500 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg";
const BTN_PRIMARY =
  "min-h-[36px] px-3 py-1.5 rounded-lg text-sm font-medium transition-colors bg-amber-600 hover:bg-amber-500 text-zinc-900 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg";

const noopSubscribe = () => () => {};
/** False during SSR and hydration, true afterwards (no setState-in-effect). */
function useHydrated() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

function ChangeChips({ item }: { item: WatchedIssue }) {
  const c = getChanges(item);
  const chips: { key: string; text: string; tone: string }[] = [];
  if (c.gone) {
    chips.push({ key: "gone", text: "No longer listed (closed or dropped from data)", tone: "border-red-800 bg-red-950/40 text-red-300" });
  }
  if (c.reappeared) {
    chips.push({ key: "back", text: "Listed again", tone: "border-emerald-700 bg-emerald-900/40 text-emerald-300" });
  }
  if (c.newComments > 0) {
    chips.push({
      key: "comments",
      text: `+${c.newComments} new comment${c.newComments === 1 ? "" : "s"}`,
      tone: "border-amber-700 bg-amber-900/40 text-amber-300",
    });
  }
  if (c.statusChange) {
    const hint = c.statusChange.to === "possible_wip" ? " (may be claimed)" : "";
    chips.push({
      key: "status",
      text: `${getClaimStatusLabel(c.statusChange.from)} → ${getClaimStatusLabel(c.statusChange.to)}${hint}`,
      tone: "border-amber-700 bg-amber-900/40 text-amber-300",
    });
  }
  if (c.updated && c.newComments === 0 && !c.statusChange) {
    chips.push({ key: "updated", text: "Updated", tone: "border-zinc-600 bg-zinc-800 text-zinc-300" });
  }
  if (chips.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5 mt-2" aria-label="Changes since last seen">
      {chips.map((chip) => (
        <li key={chip.key} className={`text-xs px-2 py-0.5 rounded border ${chip.tone}`}>
          {chip.text}
        </li>
      ))}
    </ul>
  );
}

function WatchlistRow({ item }: { item: WatchedIssue }) {
  const unseen = hasUnseenChanges(item);
  return (
    <li
      className={`rounded-xl border p-4 transition-colors duration-200 ${
        unseen ? "border-amber-700/70 bg-zinc-800/50" : "border-zinc-700 bg-zinc-800/30"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`font-medium no-underline break-words hover:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg rounded ${
              item.gone ? "text-zinc-400" : "text-zinc-200"
            }`}
          >
            {item.title || `${item.repo}#${item.number}`}
          </a>
          <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-400 mt-1">
            <span className="font-mono">{item.repo}</span>
            <span className="text-amber-500">#{item.number}</span>
            <span>·</span>
            <span>{item.comments} comments</span>
            <span>·</span>
            <span>updated {formatDate(item.updatedAt)}</span>
          </div>
        </div>
        <span className={`text-xs px-2 py-0.5 rounded border font-medium shrink-0 ${STATUS_STYLES[item.status]}`}>
          {getClaimStatusLabel(item.status)}
        </span>
      </div>
      <ChangeChips item={item} />
      <div className="flex flex-wrap items-center gap-2 mt-3">
        {unseen && (
          <button type="button" className={BTN_PRIMARY} onClick={() => watchlistActions.markSeen(item.id)}>
            Mark as seen
          </button>
        )}
        <button
          type="button"
          className={BTN}
          aria-label={`Remove ${item.repo}#${item.number} from watchlist`}
          onClick={() => watchlistActions.remove(item.id)}
        >
          Remove
        </button>
        <span className="text-xs text-zinc-500 ml-auto">
          Saved {formatDate(item.savedAt)}
        </span>
      </div>
    </li>
  );
}

function NotificationToggle({ enabled }: { enabled: boolean }) {
  const [permission, setPermission] = useState<NotifyPermission>(() => getNotificationPermission());
  if (permission === "unsupported") {
    return <span className="text-xs text-zinc-500">Browser notifications not supported here.</span>;
  }
  if (enabled && permission === "granted") {
    return (
      <button type="button" className={BTN} onClick={() => watchlistActions.setNotify(false)}>
        Turn off notifications
      </button>
    );
  }
  if (permission === "denied") {
    return <span className="text-xs text-zinc-500">Notifications are blocked in your browser settings.</span>;
  }
  return (
    <button
      type="button"
      className={BTN}
      onClick={async () => {
        const p = await requestNotificationPermission();
        setPermission(p);
        if (p === "granted") watchlistActions.setNotify(true);
      }}
    >
      Enable notifications
    </button>
  );
}

function downloadJson(text: string, filename: string) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function WatchlistView() {
  const hydrated = useHydrated();
  const state = useWatchlistState();
  const { running, last, run } = useRunCheck();
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const items = sortForDisplay(state.items);
  const unseen = countUnseen(state.items);

  async function onImport(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_STORAGE_CHARS) {
      setMessage({ text: "File is too large.", error: true });
      return;
    }
    try {
      const res = watchlistActions.importText(await file.text());
      setMessage(
        res.ok
          ? { text: `Imported ${res.added} issue${res.added === 1 ? "" : "s"}${res.skipped ? `, skipped ${res.skipped} (duplicate, invalid or over limit)` : ""}.` }
          : { text: res.error, error: true }
      );
    } catch {
      setMessage({ text: "Could not read file.", error: true });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function onCheck() {
    setMessage(null);
    const res = await run();
    if (!res) return;
    if (res.rateLimited) setMessage({ text: "Rate limited; some projects were not checked. Try again in a minute.", error: true });
    else if (res.failedProjects > 0) setMessage({ text: `Could not check ${res.failedProjects} project${res.failedProjects === 1 ? "" : "s"}.`, error: true });
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-white mb-2">Watchlist</h1>
      <p className="text-zinc-400 mb-8">
        Issues you starred, saved in this browser only. IssueScout checks them for new comments and
        claim-status changes about once an hour while the site is open.
      </p>

      {!hydrated ? (
        <p className="text-zinc-500" role="status">Loading watchlist…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <button type="button" className={BTN_PRIMARY} onClick={onCheck} disabled={running || state.items.length === 0}>
              {running ? "Checking…" : "Check for updates"}
            </button>
            <button type="button" className={BTN} onClick={() => watchlistActions.markAllSeen()} disabled={unseen === 0}>
              Mark all seen
            </button>
            <button
              type="button"
              className={BTN}
              disabled={state.items.length === 0}
              onClick={() => downloadJson(exportWatchlist(watchlistStore.getSnapshot()), "issuescout-watchlist.json")}
            >
              Export
            </button>
            <button type="button" className={BTN} onClick={() => fileRef.current?.click()}>
              Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Import watchlist file"
              onChange={(e) => onImport(e.target.files?.[0])}
            />
            <NotificationToggle enabled={state.notify === true} />
          </div>
          <p className="text-xs text-zinc-500 mb-6" aria-live="polite">
            {state.items.length} watched · {unseen} with updates · last checked {formatAgo(state.lastCheckAt, Date.now())}
            {last && !running && last.checkedProjects > 0 && ` · checked ${last.checkedProjects} project${last.checkedProjects === 1 ? "" : "s"}`}
          </p>
          {message && (
            <p role={message.error ? "alert" : "status"} className={`text-sm mb-4 ${message.error ? "text-red-400" : "text-zinc-300"}`}>
              {message.text}
            </p>
          )}

          {items.length === 0 ? (
            <div className="rounded-xl border border-zinc-700 bg-zinc-800/30 p-8 text-center">
              <p className="text-zinc-300 mb-2">No watched issues yet.</p>
              <p className="text-zinc-500 text-sm mb-4">
                Use the star button on any issue to watch it for new comments and claim changes.
              </p>
              <Link href="/issues" className={`${BTN_PRIMARY} inline-flex items-center no-underline`}>
                Browse issues
              </Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {items.map((item) => (
                <WatchlistRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
