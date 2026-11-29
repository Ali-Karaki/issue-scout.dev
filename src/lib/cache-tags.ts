/**
 * Next.js data-cache tags for reads derived from the Upstash issue cache.
 *
 * Every cached read carries ISSUES_TAG, so `revalidateTag(ISSUES_TAG)` (full
 * refresh) invalidates everything. The batched cron refresh is narrower: it
 * invalidates the tags of the projects it just refreshed, and the aggregate tag
 * only when a cycle completes (that is the only time `issues:all`,
 * `issues:summary` and the global leaderboard are rebuilt). Revalidating
 * everything on every 30-minute batch would re-read the large `issues:all`
 * value from Upstash ~48 times a day for data that changes about twice.
 */
export const ISSUES_TAG = "issues";

/** issues:all, issues:summary and the global leaderboard. */
export const AGGREGATE_TAG = "issues:aggregate";

export function projectTag(projectId: string): string {
  return `issues:project:${projectId}`;
}

/** Tags for a read of one project's data, or of the aggregate when projectId is null. */
export function tagsFor(projectId: string | null): string[] {
  return [ISSUES_TAG, projectId ? projectTag(projectId) : AGGREGATE_TAG];
}

/**
 * Time-based fallback for cached reads and ISR pages: one day, matching the
 * daily refresh cycle and the API routes' CDN s-maxage. Tag revalidation after
 * a refresh normally kicks in sooner.
 */
export const DATA_REVALIDATE_SECONDS = 86400;
