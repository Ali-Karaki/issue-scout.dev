"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False during server rendering and the hydration render, true afterwards
 * (and immediately for components mounted after hydration, e.g. on client
 * navigation). Use it to keep the first client render identical to the server
 * HTML: time-relative text, skipped entry animations, and so on.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}
