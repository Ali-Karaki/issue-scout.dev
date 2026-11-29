"use client";

import { useEffect } from "react";
import { SWRConfig } from "swr";

/** Key used by the old localStorage-backed SWR cache; removed on load. */
export const LEGACY_CACHE_KEY = "issuescout-swr-cache";

const SWR_CONFIG = {};

/**
 * App-wide SWR config with the default in-memory cache.
 *
 * Responses used to be persisted to localStorage, but pages are now server
 * rendered and pass their data to SWR as fallbackData. A persisted entry would
 * win over that fallback during hydration (stale data, hydration mismatch), and
 * SWR revalidated on mount anyway, so persistence never saved a request.
 */
export function SWRCacheProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_CACHE_KEY);
    } catch {
      // storage unavailable
    }
  }, []);
  return <SWRConfig value={SWR_CONFIG}>{children}</SWRConfig>;
}
