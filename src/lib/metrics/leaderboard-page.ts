import { cachedRead } from "../server-cache";
import { DATA_REVALIDATE_SECONDS, tagsFor } from "../cache-tags";
import { MIN_PRS_FOR_SPEED, sortEntries } from "./leaderboard";
export { LEADERBOARD_DEFAULT_LIMIT, LEADERBOARD_MAX_LIMIT } from "./leaderboard";
import { getLeaderboard, getProjectLeaderboard, getProjectRepoMetrics } from "./store";
import type {
  LeaderboardData,
  LeaderboardEntry,
  LeaderboardSort,
  RepoMetricsSummary,
  SampleWindow,
} from "./types";

/** The leaderboard changes when a cron cycle completes, so cached reads live at most 1h. */
export const LEADERBOARD_REVALIDATE_SECONDS = 3600;

export type RankedEntry = LeaderboardEntry & { rank: number };

export interface LeaderboardResponse {
  entries: RankedEntry[];
  sort: LeaderboardSort;
  project: string | null;
  limit: number;
  generatedAt: string | null;
  reposCovered: number;
  totalContributors: number;
  window: SampleWindow | null;
  minPrsForSpeed: number;
}

/** Sort, slice and rank leaderboard data into the API/page response. Pure. */
export function buildLeaderboardResponse(
  data: LeaderboardData | null,
  sort: LeaderboardSort,
  project: string | null,
  limit: number
): LeaderboardResponse {
  const entries = data
    ? sortEntries(data.entries, sort)
        .slice(0, limit)
        .map((e, i) => ({ rank: i + 1, ...e }))
    : [];
  return {
    entries,
    sort,
    project,
    limit,
    generatedAt: data?.generatedAt ?? null,
    reposCovered: data?.reposCovered ?? 0,
    totalContributors: data?.totalContributors ?? 0,
    window: data?.window ?? null,
    minPrsForSpeed: MIN_PRS_FOR_SPEED,
  };
}

/**
 * Leaderboard response through the Next.js data cache, shared by the
 * /leaderboard page and /api/leaderboard. "Not collected yet" responses are
 * returned but not cached, so data shows up as soon as it exists.
 */
export async function getLeaderboardPage(
  sort: LeaderboardSort,
  project: string | null,
  limit: number
): Promise<LeaderboardResponse> {
  const res = await cachedRead(
    ["leaderboard-page", project ?? "all", sort, String(limit)],
    async () => {
      const data = project ? await getProjectLeaderboard(project) : await getLeaderboard();
      return buildLeaderboardResponse(data, sort, project, limit);
    },
    {
      tags: tagsFor(project),
      revalidate: LEADERBOARD_REVALIDATE_SECONDS,
      shouldCache: (v) => v.generatedAt !== null,
    }
  );
  return res ?? buildLeaderboardResponse(null, sort, project, limit);
}

export interface RepoHealthResponse {
  project: string;
  repos: { repo: string; metrics: RepoMetricsSummary | null }[];
}

/** Per-repo health for a project page, through the data cache. Null when nothing is collected. */
export function getCachedRepoHealth(projectId: string): Promise<RepoHealthResponse | null> {
  return cachedRead(
    ["repo-health", projectId],
    async () => {
      const repos = await getProjectRepoMetrics(projectId);
      if (!repos || !repos.some((r) => r.metrics !== null)) return null;
      return { project: projectId, repos };
    },
    { tags: tagsFor(projectId), revalidate: DATA_REVALIDATE_SECONDS }
  );
}
