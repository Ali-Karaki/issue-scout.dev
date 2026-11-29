"use client";

import { Link } from "next-view-transitions";
import { motion } from "motion/react";
import { useUnseenCount, useWatchlistAutoCheck } from "@/hooks/use-watchlist";

/** Header nav item with an unseen-updates badge; also drives the hourly background check. */
export function WatchlistNavLink({ active }: { active: boolean }) {
  const unseen = useUnseenCount();
  useWatchlistAutoCheck();

  return (
    <Link
      href="/watchlist"
      aria-label={unseen > 0 ? `Watchlist, ${unseen} with updates` : "Watchlist"}
      className={`relative text-base no-underline transition-colors duration-200 py-1 min-h-[44px] sm:min-h-0 flex items-center gap-1.5 ${
        active ? "text-zinc-200" : "text-zinc-400 hover:text-zinc-200"
      }`}
    >
      Watchlist
      {unseen > 0 && (
        <span
          aria-hidden
          className="min-w-[1.25rem] h-5 px-1 rounded-full bg-amber-600 text-zinc-900 text-xs font-semibold leading-5 text-center"
        >
          {unseen > 99 ? "99+" : unseen}
        </span>
      )}
      {active && (
        <motion.span
          className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-500 rounded"
          layoutId="header-active"
          transition={{ type: "spring", stiffness: 380, damping: 30 }}
        />
      )}
    </Link>
  );
}
