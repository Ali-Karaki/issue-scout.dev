import { CACHE_REVALIDATE_SECONDS } from "../constants";
import { PROJECTS } from "../projects.config";
import { getIssuesForRepos, type RawIssueWithPrCount } from "../github";
import { normalizeIssue } from "../analysis/normalize";
import { annotateRelations } from "../analysis/relations";
import type { NormalizedIssue } from "../types";
import { hasKv, kvGet, kvSet, kvSetNx, kvDel, kvListGet, kvListSet } from "../kv";
import {
  poolEntryFor,
  readCombined,
  readProject,
  readProjects,
  readProjectSummary,
  summarize,
  updatePool,
  writeProject,
  type PoolEntry,
  type ProjectSummary,
} from "../issues-store";
import { refreshMetricsForProjects, rebuildLeaderboard } from "../metrics/store";

export interface IssuesResponse {
  issues: NormalizedIssue[];
  summary: {
    total: number;
    likelyUnclaimed: number;
    beginnerFriendly: number;
    stale: number;
    reposCovered: number;
    failedRepos: string[];
  };
  filteredSummary?: {
    total: number;
    likelyUnclaimed: number;
    beginnerFriendly: number;
    stale: number;
    reposCovered: number;
    failedRepos: string[];
  };
  pagination?: {
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
}

export interface RefreshResult {
  ok: boolean;
  projects: { id: string; ok: boolean; error?: string }[];
}

export interface RefreshBatchResult {
  ok: boolean;
  projects: { id: string; ok: boolean; error?: string }[];
  nextIndex: number;
  cycleComplete: boolean;
  retryQueueSize: number;
  skipped?: boolean;
  reason?: string;
}

const CRON_REFRESH_INDEX_KEY = "cron:refresh:index";
const CRON_RETRY_QUEUE_KEY = "cron:retry:queue";
const CRON_RETRY_COUNTS_KEY = "cron:retry:counts";
const CRON_LOCK_KEY = "cron:refresh:lock";
const CRON_LOCK_TTL = 300;
const MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_BATCH_SIZE = 10;

function getMaxRetryQueueSize(): number {
  const env = process.env.REFRESH_MAX_RETRY_QUEUE;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 500) return n;
  }
  return 50;
}

function getBatchSize(): number {
  const env = process.env.REFRESH_BATCH_SIZE;
  if (env) {
    const n = parseInt(env, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 100) return n;
  }
  return DEFAULT_BATCH_SIZE;
}

const REFRESH_CONCURRENCY = 10;

async function fetchSingleProjectUncached(
  projectId: string,
  token: string
): Promise<IssuesResponse> {
  const proj = PROJECTS.find((e) => e.id === projectId);
  if (!proj) throw new Error(`Unknown project: ${projectId}`);

  const { raw, failedRepos } = await getIssuesForRepos(
    proj.repos,
    proj.id,
    token
  );
  const issues = annotateRelations(raw, raw.map(normalizeIssue));
  return { issues, summary: summarize(issues, failedRepos) };
}

/**
 * Fetch a project for a cache write. getIssuesForRepos reports failed repos
 * instead of throwing, so when every repo failed (rate limit, GitHub outage)
 * the result is an empty list that must not replace the cached issues.
 */
async function fetchProjectForRefresh(
  projectId: string,
  token: string
): Promise<IssuesResponse> {
  const data = await fetchSingleProjectUncached(projectId, token);
  const { failedRepos } = data.summary;
  if (failedRepos.length > 0 && data.issues.length === 0) {
    throw new Error(`GitHub fetch failed: ${failedRepos.join(", ")}`);
  }
  return data;
}

export interface RefreshOptions {
  onDebug?: (msg: string, data?: unknown) => void;
}

/**
 * Refresh all projects from GitHub and write to Upstash.
 * Used by the cron/refresh endpoint only.
 */
export async function refreshAllProjects(
  token: string,
  onProgress?: (done: number, total: number, projectId: string) => void,
  options?: RefreshOptions
): Promise<RefreshResult> {
  const debug = options?.onDebug;
  if (!hasKv()) {
    return {
      ok: false,
      projects: PROJECTS.map((e) => ({
        id: e.id,
        ok: false,
        error: "Redis cache required",
      })),
    };
  }
  const results: { id: string; ok: boolean; error?: string }[] = [];
  // Keep only the small pool slice per project; full data goes straight to KV.
  const poolEntries: Record<string, PoolEntry> = {};

  const total = PROJECTS.length;
  debug?.(`Starting refresh of ${total} projects (concurrency=${REFRESH_CONCURRENCY})`);

  let doneCount = 0;
  let nextIndex = 0;

  async function processOne(proj: (typeof PROJECTS)[0], index: number) {
    const projectStart = Date.now();
    try {
      const data = await fetchProjectForRefresh(proj.id, token);
      const fetchMs = Date.now() - projectStart;
      if (!(await writeProject(proj.id, data))) throw new Error("KV write failed");
      poolEntries[proj.id] = poolEntryFor(data);
      results[index] = { id: proj.id, ok: true };
      debug?.(
        `${proj.id}: ${data.issues.length} issues, ${data.summary.likelyUnclaimed} unclaimed, ${fetchMs}ms` +
          (data.summary.failedRepos.length > 0
            ? `, failedRepos: ${data.summary.failedRepos.join(", ")}`
            : "")
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Unknown error";
      results[index] = { id: proj.id, ok: false, error: errMsg };
      debug?.(`${proj.id}: FAILED after ${Date.now() - projectStart}ms`, {
        error: errMsg,
        stack: err instanceof Error ? err.stack : undefined,
      });
    } finally {
      doneCount++;
      onProgress?.(doneCount, total, proj.id);
    }
  }

  async function worker() {
    while (true) {
      const i = nextIndex++;
      if (i >= total) break;
      await processOne(PROJECTS[i]!, i);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(REFRESH_CONCURRENCY, total) }, () => worker())
  );

  if (Object.keys(poolEntries).length > 0) {
    await updatePool(poolEntries);
    debug?.("Updated issues:pool and issues:summary", {
      projectCount: Object.keys(poolEntries).length,
    });
  }

  return {
    ok: results.every((r) => r.ok),
    projects: results,
  };
}

function logRefreshFailure(
  projectId: string,
  error: string,
  retryCount: number
): void {
  console.error(
    `[cron:refresh-batch] FAILED project=${projectId} error=${error} retryCount=${retryCount}`
  );
}

/**
 * Repo metrics (at most once per repo per day) and, at cycle end, the
 * leaderboard. Best-effort: failures are logged and never fail the issues refresh.
 */
async function refreshMetricsSafely(
  projects: (typeof PROJECTS)[number][],
  token: string,
  cycleComplete: boolean,
  debug?: (msg: string, data?: unknown) => void
): Promise<void> {
  try {
    await refreshMetricsForProjects(projects, token, { onDebug: debug });
    if (cycleComplete) await rebuildLeaderboard();
  } catch (err) {
    console.warn(
      `[cron:refresh-batch] metrics refresh failed: ${err instanceof Error ? err.message : "Unknown error"}`
    );
  }
}

/**
 * Refresh a batch of projects in parallel. Uses round-robin index in Redis.
 * Failed projects are added to a retry queue and retried in the next run.
 * Index advances only for successful round-robin projects (not retries).
 * Logs failures to console for alerting (Vercel logs).
 */
export async function refreshProjectsBatch(
  token: string,
  options?: RefreshOptions
): Promise<RefreshBatchResult> {
  const debug = options?.onDebug;
  if (!hasKv()) {
    return {
      ok: false,
      projects: PROJECTS.map((e) => ({
        id: e.id,
        ok: false,
        error: "Redis cache required",
      })),
      nextIndex: 0,
      cycleComplete: false,
      retryQueueSize: 0,
    };
  }

  const lockAcquired = await kvSetNx(CRON_LOCK_KEY, Date.now(), CRON_LOCK_TTL);
  if (!lockAcquired) {
    const [rawIndex, retryQueue] = await Promise.all([
      kvGet<number>(CRON_REFRESH_INDEX_KEY),
      kvListGet(CRON_RETRY_QUEUE_KEY),
    ]);
    const total = PROJECTS.length;
    const index =
      typeof rawIndex === "number" && Number.isFinite(rawIndex)
        ? Math.max(0, Math.min(Math.floor(rawIndex), total - 1))
        : 0;
    const queue = retryQueue ?? [];
    return {
      ok: false,
      projects: [],
      nextIndex: index,
      cycleComplete: false,
      retryQueueSize: queue.length,
      skipped: true,
      reason: "lock held",
    };
  }

  try {
    const total = PROJECTS.length;
    const batchSize = getBatchSize();
    const maxRetryQueue = getMaxRetryQueueSize();

  const [rawIndex, retryQueue, retryCounts] = await Promise.all([
    kvGet<number>(CRON_REFRESH_INDEX_KEY),
    kvListGet(CRON_RETRY_QUEUE_KEY),
    kvGet<Record<string, number>>(CRON_RETRY_COUNTS_KEY),
  ]);

  const index =
    typeof rawIndex === "number" && Number.isFinite(rawIndex)
      ? Math.max(0, Math.min(Math.floor(rawIndex), total - 1))
      : 0;

  const counts = retryCounts ?? {};
  const queue = retryQueue ?? [];

  const batch: {
    proj: (typeof PROJECTS)[0];
    fromRetry: boolean;
    roundRobinOffset?: number;
  }[] = [];

  const takenFromQueue: string[] = [];
  for (let i = 0; i < batchSize && queue.length > 0; i++) {
    const id = queue.shift()!;
    takenFromQueue.push(id);
    const proj = PROJECTS.find((p) => p.id === id);
    if (proj) batch.push({ proj, fromRetry: true });
  }

  let roundRobinOffset = 0;
  while (batch.length < batchSize) {
    const idx = (index + roundRobinOffset) % total;
    const proj = PROJECTS[idx]!;
    if (!batch.some((b) => b.proj.id === proj.id)) {
      batch.push({ proj, fromRetry: false, roundRobinOffset });
    }
    roundRobinOffset++;
  }

  debug?.(`Batch refresh: index=${index}, batchSize=${batch.length}, fromRetry=${takenFromQueue.length}`);

  const settled = await Promise.allSettled(
    batch.map(({ proj }) => fetchProjectForRefresh(proj.id, token))
  );

  const results: { id: string; ok: boolean; error?: string }[] = [];
  const poolEntries: Record<string, PoolEntry> = {};
  let successfulRoundRobin = 0;
  const newRetryQueue: string[] = [...queue];
  const newCounts = { ...counts };

  for (let i = 0; i < batch.length; i++) {
    const { proj, fromRetry } = batch[i]!;
    const outcome = settled[i];
    const written =
      outcome?.status === "fulfilled" && (await writeProject(proj.id, outcome.value));
    if (outcome?.status === "fulfilled" && written) {
      const data = outcome.value;
      poolEntries[proj.id] = poolEntryFor(data);
      results.push({ id: proj.id, ok: true });
      if (!fromRetry) successfulRoundRobin++;
      delete newCounts[proj.id];
      const idx = newRetryQueue.indexOf(proj.id);
      if (idx >= 0) newRetryQueue.splice(idx, 1);
      debug?.(
        `${proj.id}: ${data.issues.length} issues, ${data.summary.likelyUnclaimed} unclaimed`
      );
    } else {
      const errMsg =
        outcome?.status === "rejected"
          ? outcome.reason instanceof Error
            ? outcome.reason.message
            : "Unknown error"
          : "KV write failed";
      results.push({ id: proj.id, ok: false, error: errMsg });
      const retryCount = (newCounts[proj.id] ?? 0) + 1;
      newCounts[proj.id] = retryCount;
      logRefreshFailure(proj.id, errMsg, retryCount);
      debug?.(`${proj.id}: FAILED`, { error: errMsg, retryCount });
      if (retryCount < MAX_RETRY_ATTEMPTS) {
        if (newRetryQueue.length < maxRetryQueue) {
          newRetryQueue.push(proj.id);
        } else {
          console.warn(
            `[cron:refresh-batch] Dropped ${proj.id} from retry queue (at cap ${maxRetryQueue})`
          );
        }
      }
    }
  }

  if (newRetryQueue.length > 20) {
    console.warn(
      `[cron:refresh-batch] WARNING retryQueueSize=${newRetryQueue.length}`
    );
  }

  const nextIndex = (index + successfulRoundRobin) % total;
  const cycleComplete =
    index + successfulRoundRobin >= total && successfulRoundRobin > 0;

  await Promise.all([
    kvSet(CRON_REFRESH_INDEX_KEY, nextIndex, CACHE_REVALIDATE_SECONDS),
    kvListSet(CRON_RETRY_QUEUE_KEY, newRetryQueue),
    kvSet(CRON_RETRY_COUNTS_KEY, newCounts, CACHE_REVALIDATE_SECONDS),
  ]);

  // The pool (cross-project view) and summary are updated every batch, so they
  // are never more than one batch behind the per-project keys.
  if (Object.keys(poolEntries).length > 0) {
    try {
      await updatePool(poolEntries);
    } catch (err) {
      console.warn(
        `[cron:refresh-batch] pool update failed: ${err instanceof Error ? err.message : "Unknown error"}`
      );
    }
  }

  await refreshMetricsSafely(
    batch.filter((b) => poolEntries[b.proj.id]).map((b) => b.proj),
    token,
    cycleComplete,
    debug
  );

  return {
    ok: results.every((r) => r.ok),
    projects: results,
    nextIndex,
    cycleComplete,
    retryQueueSize: newRetryQueue.length,
  };
  } finally {
    await kvDel(CRON_LOCK_KEY);
  }
}

/**
 * Fetch issues directly from GitHub (no cache).
 * Used as dev fallback when cache is empty or Redis not configured.
 */
export async function fetchIssuesFromGitHub(
  projectId: string | null,
  token: string
): Promise<IssuesResponse> {
  if (projectId) {
    return fetchSingleProjectUncached(projectId, token);
  }
  const allData: IssuesResponse[] = [];
  for (const proj of PROJECTS) {
    const data = await fetchSingleProjectUncached(proj.id, token);
    allData.push(data);
  }
  const allIssues = allData.flatMap((d) => d.issues);
  return {
    issues: allIssues,
    summary: summarize(allIssues, allData.flatMap((d) => d.summary.failedRepos)),
  };
}

/**
 * Read issues from Upstash only. No GitHub API calls. Returns null on miss.
 * projectId=null returns the cross-project pool (top issues per project) with
 * summary totals covering every issue.
 */
export async function getIssuesFromCache(
  projectId: string | null
): Promise<IssuesResponse | null> {
  if (!hasKv()) return null;
  return projectId ? readProject(projectId) : readCombined();
}

/** Max projects read in full for a multi-project query; above this the pool is used. */
export const MAX_FULL_PROJECTS = 10;

/**
 * Issues for a set of projects. Small selections read each project in full;
 * large ones use the cross-project pool (callers still filter by project).
 */
export async function getCachedIssuesForProjects(
  projectIds: string[]
): Promise<IssuesResponse | null> {
  if (!hasKv()) return null;
  if (projectIds.length === 0) return readCombined();
  if (projectIds.length === 1) return readProject(projectIds[0]!);
  if (projectIds.length <= MAX_FULL_PROJECTS) {
    const parts = await readProjects(projectIds);
    if (parts.length === 0) return null;
    const issues = parts.flatMap((p) => p.issues);
    return {
      issues,
      summary: summarize(issues, parts.flatMap((p) => p.summary.failedRepos ?? [])),
    };
  }
  return readCombined();
}

export type { ProjectSummary };

/** Per-project counts for the home page. Returns null on miss. */
export async function getProjectSummary(): Promise<ProjectSummary | null> {
  if (!hasKv()) return null;
  return readProjectSummary();
}

/** Read issues from cache. Returns null on miss. */
export async function getCachedIssues(
  projectId: string | null
): Promise<IssuesResponse | null> {
  return getIssuesFromCache(projectId);
}
