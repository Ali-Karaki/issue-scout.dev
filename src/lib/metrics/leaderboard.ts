import { median, roundTo } from "./stats";
import type {
  LeaderboardData,
  LeaderboardEntry,
  LeaderboardSort,
  RepoMetrics,
  SampleWindow,
} from "./types";

/** Contributors need at least this many merged PRs to be ranked by merge speed. */
export const MIN_PRS_FOR_SPEED = 3;
/** Cap on stored leaderboard entries (per sort pool) to keep the KV value small. */
export const LEADERBOARD_POOL_SIZE = 300;

export const LEADERBOARD_SORTS: readonly LeaderboardSort[] = ["merged", "resolved", "speed"];
/** Rows per leaderboard request (page and API default). */
export const LEADERBOARD_DEFAULT_LIMIT = 50;
export const LEADERBOARD_MAX_LIMIT = 100;

export function isLeaderboardSort(v: unknown): v is LeaderboardSort {
  return typeof v === "string" && (LEADERBOARD_SORTS as readonly string[]).includes(v);
}

export function isRepoMetrics(v: unknown): v is RepoMetrics {
  if (!v || typeof v !== "object") return false;
  const m = v as Partial<RepoMetrics>;
  return (
    typeof m.repo === "string" &&
    typeof m.fetchedAt === "string" &&
    !!m.pulls &&
    typeof m.pulls === "object" &&
    !!m.issues &&
    typeof m.issues === "object" &&
    Array.isArray(m.authors)
  );
}

function compareMerged(a: LeaderboardEntry, b: LeaderboardEntry): number {
  return (
    b.mergedPrs - a.mergedPrs ||
    b.issuesResolved - a.issuesResolved ||
    a.login.localeCompare(b.login)
  );
}

function compareResolved(a: LeaderboardEntry, b: LeaderboardEntry): number {
  return (
    b.issuesResolved - a.issuesResolved ||
    b.mergedPrs - a.mergedPrs ||
    a.login.localeCompare(b.login)
  );
}

function compareSpeed(a: LeaderboardEntry, b: LeaderboardEntry): number {
  const am = a.medianMergeHours ?? Infinity;
  const bm = b.medianMergeHours ?? Infinity;
  return am - bm || b.mergedPrs - a.mergedPrs || a.login.localeCompare(b.login);
}

/**
 * Sort entries. "speed" only ranks contributors with at least
 * MIN_PRS_FOR_SPEED merged PRs and a known median (others are dropped).
 */
export function sortEntries(
  entries: readonly LeaderboardEntry[],
  sort: LeaderboardSort
): LeaderboardEntry[] {
  if (sort === "speed") {
    return entries
      .filter((e) => e.mergedPrs >= MIN_PRS_FOR_SPEED && e.medianMergeHours !== null)
      .sort(compareSpeed);
  }
  return [...entries].sort(sort === "resolved" ? compareResolved : compareMerged);
}

function mergeWindows(windows: (SampleWindow | null | undefined)[]): SampleWindow | null {
  let oldest: string | null = null;
  let newest: string | null = null;
  for (const w of windows) {
    if (!w || typeof w.oldest !== "string" || typeof w.newest !== "string") continue;
    if (oldest === null || w.oldest < oldest) oldest = w.oldest;
    if (newest === null || w.newest > newest) newest = w.newest;
  }
  return oldest && newest ? { oldest, newest } : null;
}

export interface BuildOptions {
  /** Map repo -> project id. Falls back to metrics.project. */
  projectOfRepo?: (repo: string) => string | undefined;
  /**
   * Keep the union of the top N by merged PRs and top N by issues resolved.
   * Omit to keep everyone.
   */
  poolSize?: number;
  now?: Date;
}

/** Aggregate per-repo author stats into a cross-repo leaderboard. */
export function buildLeaderboard(
  metricsList: readonly unknown[],
  options: BuildOptions = {}
): LeaderboardData {
  const seenRepos = new Set<string>();
  const valid: RepoMetrics[] = [];
  for (const m of metricsList) {
    if (!isRepoMetrics(m) || seenRepos.has(m.repo)) continue;
    seenRepos.add(m.repo);
    valid.push(m);
  }

  const acc = new Map<
    string,
    {
      login: string;
      avatarUrl?: string;
      mergedPrs: number;
      issuesResolved: number;
      hours: number[];
      repos: Set<string>;
      byProject: Map<string, number>;
    }
  >();

  for (const m of valid) {
    const project = options.projectOfRepo?.(m.repo) ?? m.project ?? "";
    for (const a of m.authors) {
      if (!a || typeof a.login !== "string" || a.login === "") continue;
      const merged = Number.isFinite(a.mergedPrs) ? Math.max(0, a.mergedPrs) : 0;
      if (merged === 0) continue;
      const key = a.login.toLowerCase();
      let e = acc.get(key);
      if (!e) {
        e = {
          login: a.login,
          mergedPrs: 0,
          issuesResolved: 0,
          hours: [],
          repos: new Set(),
          byProject: new Map(),
        };
        acc.set(key, e);
      }
      if (!e.avatarUrl && typeof a.avatarUrl === "string") e.avatarUrl = a.avatarUrl;
      e.mergedPrs += merged;
      e.issuesResolved += Number.isFinite(a.issuesResolved) ? Math.max(0, a.issuesResolved) : 0;
      if (Array.isArray(a.mergeHours)) {
        for (const h of a.mergeHours) if (Number.isFinite(h) && h >= 0) e.hours.push(h);
      }
      e.repos.add(m.repo);
      if (project) e.byProject.set(project, (e.byProject.get(project) ?? 0) + merged);
    }
  }

  let entries: LeaderboardEntry[] = [...acc.values()].map((e) => {
    const med = median(e.hours);
    return {
      login: e.login,
      ...(e.avatarUrl && { avatarUrl: e.avatarUrl }),
      mergedPrs: e.mergedPrs,
      issuesResolved: e.issuesResolved,
      medianMergeHours: med === null ? null : roundTo(med),
      repos: e.repos.size,
      topProjects: [...e.byProject.entries()]
        .sort(([ai, an], [bi, bn]) => bn - an || ai.localeCompare(bi))
        .slice(0, 3)
        .map(([id, mergedPrs]) => ({ id, mergedPrs })),
    };
  });
  const totalContributors = entries.length;

  if (options.poolSize !== undefined && entries.length > options.poolSize) {
    const keep = new Set<string>();
    for (const e of sortEntries(entries, "merged").slice(0, options.poolSize)) keep.add(e.login);
    for (const e of sortEntries(entries, "resolved").slice(0, options.poolSize)) keep.add(e.login);
    entries = entries.filter((e) => keep.has(e.login));
  }

  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    reposCovered: valid.length,
    totalContributors,
    window: mergeWindows(valid.map((m) => m.pulls.window)),
    entries: sortEntries(entries, "merged"),
  };
}
