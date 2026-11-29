"use client";

import type { NormalizedIssue } from "@/lib/types";
import { useIsWatched, watchlistActions } from "@/hooks/use-watchlist";

interface WatchButtonProps {
  issue: NormalizedIssue;
  className?: string;
}

/** Star toggle that saves an issue to the local watchlist. */
export function WatchButton({ issue, className = "" }: WatchButtonProps) {
  const watched = useIsWatched(issue.id);
  const label = watched ? `Remove #${issue.number} from watchlist` : `Watch #${issue.number}`;

  return (
    <button
      type="button"
      aria-pressed={watched}
      aria-label={label}
      title={watched ? "Watching (click to remove)" : "Add to watchlist"}
      onClick={() => watchlistActions.toggle(issue)}
      className={`inline-flex items-center justify-center p-1.5 rounded-lg border transition-colors duration-200 shrink-0 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg ${
        watched
          ? "border-amber-600 bg-amber-900/40 text-amber-400 hover:bg-amber-900/60"
          : "border-zinc-600 bg-zinc-800 text-zinc-400 hover:text-amber-400 hover:border-zinc-500"
      } ${className}`}
    >
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill={watched ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M12 2.5l2.9 5.9 6.6 1-4.8 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5-4.8-4.6 6.6-1z" />
      </svg>
    </button>
  );
}
