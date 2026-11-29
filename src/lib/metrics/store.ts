import { CACHE_REVALIDATE_SECONDS } from "../constants";
import { hasKv, kvGet, kvMGet, kvSet } from "../kv";
import { PROJECTS } from "../projects.config";
import { fetchRepoMetrics } from "./collect";
import { buildLeaderboard, isRepoMetrics, LEADERBOARD_POOL_SIZE } from "./leaderboard";
import type { LeaderboardData, RepoMetrics, RepoMetricsSummary } from "./types";

export const METRICS_KEY_PREFIX = "metrics:";
export const LEADERBOARD_KEY = "metrics:leaderboard";
/** Per-repo metrics live for 30 days so a slow or failing refresh keeps old data visible. */
export const METRICS_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Re-fetch a repo's metrics at most once per day. */
export const METRICS_FRESH_MS = 24 * 60 * 60 * 1000;
/** TTL for a leaderboard rebuilt on read (before a full cron cycle has completed). */
export const LEADERBOARD_SELF_HEAL_TTL_SECONDS = 60 * 60;
/** In-memory server cache for read paths, to keep Upstash reads low. */
export const READ_CACHE_MS = 5 * 60 * 1000;

const MGET_CHUNK_SIZE = 50;
const METRICS_CONCURRENCY = 4;
const DEFAULT_MAX_REPOS_PER_RUN = 30;
const DEFAULT_TIME_BUDGET_MS = 60_000;

export function metricsKey(repo: string): string {
  return `${METRICS_KEY_PREFIX}${repo}`;
}

/** Read metrics for repos with chunked MGET. Missing/invalid entries are null. */
export async function readRepoMetrics(repos: string[]): Promise<(RepoMetrics | null)[]> {
  const out: (RepoMetrics | null)[] = [];
  for (let i = 0; i < repos.length; i += MGET_CHUNK_SIZE) {
    const chunk = repos.slice(i, i + MGET_CHUNK_SIZE);
    const values = await kvMGet<unknown>(chunk.map(metricsKey));
    for (let j = 0; j < chunk.length; j++) {
      const v = values?.[j];
      out.push(isRepoMetrics(v) ? v : null);
    }
  }
  return out;
}

export function isFresh(m: RepoMetrics | null | undefined, now: Date): boolean {
  if (!m) return false;
  const t = Date.parse(m.fetchedAt);
  if (!Number.isFinite(t)) return false;
  const age = now.getTime() - t;
  return age >= 0 && age < METRICS_FRESH_MS;
}

export interface MetricsRefreshOptions {
  now?: Date;
  maxRepos?: number;
  timeBudgetMs?: number;
  concurrency?: number;
  onDebug?: (msg: string, data?: unknown) => void;
}

export interface MetricsRefreshResult {
  fetched: string[];
  skippedFresh: string[];
  /** Stale repos not attempted this run (cap or time budget); picked up next time. */
  deferred: string[];
  failed: { repo: string; error: string }[];
}

/**
 * Refresh metrics for the given projects' repos. Repos fetched within the last
 * 24h are skipped. Never throws for per-repo failures; old data is kept.
 */
export async function refreshMetricsForProjects(
  projects: { id: string; repos: string[] }[],
  token: string,
  options: MetricsRefreshOptions = {}
): Promise<MetricsRefreshResult> {
  const now = options.now ?? new Date();
  const maxRepos = options.maxRepos ?? DEFAULT_MAX_REPOS_PER_RUN;
  const budget = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;
  const concurrency = Math.max(1, options.concurrency ?? METRICS_CONCURRENCY);
  const result: MetricsRefreshResult = { fetched: [], skippedFresh: [], deferred: [], failed: [] };

  const projectOf = new Map<string, string>();
  for (const p of projects) {
    for (const r of p.repos) if (!projectOf.has(r)) projectOf.set(r, p.id);
  }
  const repos = [...projectOf.keys()];
  if (repos.length === 0 || !hasKv()) return result;

  const existing = await readRepoMetrics(repos);
  const stale: string[] = [];
  repos.forEach((repo, i) => {
    if (isFresh(existing[i], now)) result.skippedFresh.push(repo);
    else stale.push(repo);
  });

  const queue = stale.slice(0, maxRepos);
  result.deferred.push(...stale.slice(maxRepos));
  const started = Date.now();

  async function worker() {
    while (queue.length > 0) {
      const repo = queue.shift()!;
      if (Date.now() - started > budget) {
        result.deferred.push(repo);
        continue;
      }
      try {
        const metrics = await fetchRepoMetrics(repo, projectOf.get(repo)!, token, now);
        const ok = await kvSet(metricsKey(repo), metrics, METRICS_TTL_SECONDS);
        if (!ok) throw new Error("KV write failed");
        result.fetched.push(repo);
      } catch (err) {
        const error = err instanceof Error ? err.message : "Unknown error";
        result.failed.push({ repo, error });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  options.onDebug?.("Metrics refresh", result);
  if (result.failed.length > 0) {
    console.warn(
      `[metrics] ${result.failed.length} repo(s) failed: ${result.failed
        .map((f) => `${f.repo} (${f.error})`)
        .join(", ")}`
    );
  }
  return result;
}

function allTrackedRepos(): string[] {
  return [...new Set(PROJECTS.flatMap((p) => p.repos))];
}

const repoProjectMap = new Map<string, string>();
function projectOfRepo(repo: string): string | undefined {
  if (repoProjectMap.size === 0) {
    for (const p of PROJECTS) for (const r of p.repos) if (!repoProjectMap.has(r)) repoProjectMap.set(r, p.id);
  }
  return repoProjectMap.get(repo);
}

async function computeGlobalLeaderboard(now: Date): Promise<LeaderboardData | null> {
  const metrics = await readRepoMetrics(allTrackedRepos());
  const data = buildLeaderboard(metrics, { projectOfRepo, poolSize: LEADERBOARD_POOL_SIZE, now });
  return data.reposCovered > 0 ? data : null;
}

/** Rebuild the cross-repo leaderboard key. Called when a cron cycle completes. */
export async function rebuildLeaderboard(now: Date = new Date()): Promise<LeaderboardData | null> {
  if (!hasKv()) return null;
  const data = await computeGlobalLeaderboard(now);
  if (data) await kvSet(LEADERBOARD_KEY, data, CACHE_REVALIDATE_SECONDS);
  return data;
}

function isLeaderboardData(v: unknown): v is LeaderboardData {
  return (
    !!v &&
    typeof v === "object" &&
    Array.isArray((v as LeaderboardData).entries) &&
    typeof (v as LeaderboardData).generatedAt === "string"
  );
}

const readCache = new Map<string, { expires: number; value: unknown }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = readCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const value = await load();
  readCache.set(key, { expires: Date.now() + READ_CACHE_MS, value });
  return value;
}

/** Reset the in-memory read cache. For testing only. */
export function __resetMetricsCacheForTesting(): void {
  readCache.clear();
}

/**
 * Global leaderboard: one KV read for the prebuilt key. If it is missing
 * (no cycle completed yet), rebuild from per-repo metrics and store it with
 * a short TTL.
 */
export async function getLeaderboard(): Promise<LeaderboardData | null> {
  if (!hasKv()) return null;
  return cached("leaderboard:all", async () => {
    const stored = await kvGet<unknown>(LEADERBOARD_KEY);
    if (isLeaderboardData(stored)) return stored;
    const data = await computeGlobalLeaderboard(new Date());
    if (data) await kvSet(LEADERBOARD_KEY, data, LEADERBOARD_SELF_HEAL_TTL_SECONDS);
    return data;
  });
}

/** Leaderboard for one project, computed from its repos' metrics (one MGET). */
export async function getProjectLeaderboard(projectId: string): Promise<LeaderboardData | null> {
  const proj = PROJECTS.find((p) => p.id === projectId);
  if (!proj || !hasKv()) return null;
  return cached(`leaderboard:${projectId}`, async () => {
    const metrics = await readRepoMetrics(proj.repos);
    const data = buildLeaderboard(metrics, { projectOfRepo: () => proj.id });
    return data.reposCovered > 0 ? data : null;
  });
}

export function toSummary(m: RepoMetrics): RepoMetricsSummary {
  const { authors, ...rest } = m;
  return { ...rest, contributors: authors.length };
}

/** Per-repo metrics for a project, without per-author data. */
export async function getProjectRepoMetrics(
  projectId: string
): Promise<{ repo: string; metrics: RepoMetricsSummary | null }[] | null> {
  const proj = PROJECTS.find((p) => p.id === projectId);
  if (!proj || !hasKv()) return null;
  return cached(`repos:${projectId}`, async () => {
    const metrics = await readRepoMetrics(proj.repos);
    return proj.repos.map((repo, i) => {
      const m = metrics[i];
      return { repo, metrics: m ? toSummary(m) : null };
    });
  });
}
