import type { IssueStatus } from "../types";
import { STALE_THRESHOLD_MS } from "../constants";

/**
 * @param hasWipSignal assignment or an author claim. Counts as possible WIP
 *   only while the issue has recent activity: an open PR outlives staleness,
 *   a stale assignment is more likely abandoned.
 */
export function computeStatus(
  matchedOpenPrs: number,
  updatedAt: string,
  hasWipSignal = false
): { status: IssueStatus; isStale: boolean } {
  const updated = new Date(updatedAt).getTime();
  const now = Date.now();
  const ageMs = now - updated;
  const isStale = ageMs > STALE_THRESHOLD_MS;

  if (matchedOpenPrs > 0) {
    return {
      status: "possible_wip",
      isStale,
    };
  }

  if (isStale) {
    return {
      status: "stale",
      isStale: true,
    };
  }

  if (hasWipSignal) {
    return {
      status: "possible_wip",
      isStale: false,
    };
  }

  return {
    status: "likely_unclaimed",
    isStale: false,
  };
}
