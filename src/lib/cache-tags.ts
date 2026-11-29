/**
 * Next.js data-cache tags for reads derived from the Upstash issue cache.
 *
 * Every cached read carries ISSUES_TAG, so `revalidateTag(ISSUES_TAG)` (full
 * refresh) invalidates everything. The batched cron refresh is narrower: it
 * invalidates the tags of the projects it just refreshed, plus the aggregate tag
 * (every batch updates `issues:pool` and `issues:summary`; the pool is a few MB
 * compressed, so re-reading it once per batch is cheap).
 */
export const ISSUES_TAG = "issues";

/** issues:pool, issues:summary and the global leaderboard. */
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
