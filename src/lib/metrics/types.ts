/**
 * Repository health metrics and contributor leaderboard types.
 *
 * All metrics are computed from a single page (up to 100 items) of recently
 * updated closed PRs and closed issues per repo. They are a sample, not a full
 * history. "Maintainer responsiveness" is approximated by time-to-merge and
 * time-to-close; true first-response time would need per-issue comment fetches.
 */

export interface DurationStats {
  /** Number of durations the stats were computed from. */
  count: number;
  medianHours: number | null;
  p75Hours: number | null;
}

export interface SampleWindow {
  /** ISO date of the oldest close/merge in the sample. */
  oldest: string;
  /** ISO date of the newest close/merge in the sample. */
  newest: string;
}

export interface AuthorMetrics {
  login: string;
  /** GitHub avatar URL (only https://avatars.githubusercontent.com/ URLs are kept). */
  avatarUrl?: string;
  mergedPrs: number;
  /** Time-to-merge in hours for each merged PR in the sample. */
  mergeHours: number[];
  /**
   * Distinct issue numbers referenced by this author's merged PRs
   * (fixes/closes/resolves/refs #N in the body, or #N in the title).
   */
  issuesResolved: number;
}

export interface RepoMetrics {
  version: 1;
  repo: string;
  project: string;
  /** ISO timestamp when the sample was fetched from GitHub. */
  fetchedAt: string;
  pulls: {
    /** Closed non-bot PRs in the sample (merged + closed without merge). */
    closed: number;
    merged: number;
    /** merged / closed, or null when the sample has no closed PRs. */
    mergeRate: number | null;
    /** created_at -> merged_at for merged PRs. */
    timeToMerge: DurationStats;
    window: SampleWindow | null;
    botsExcluded: number;
  };
  issues: {
    /** Closed non-bot issues in the sample (PRs excluded). */
    closed: number;
    /** created_at -> closed_at. */
    timeToClose: DurationStats;
    window: SampleWindow | null;
    botsExcluded: number;
  };
  authors: AuthorMetrics[];
}

/** RepoMetrics without per-author data, as returned by /api/metrics/[project]. */
export type RepoMetricsSummary = Omit<RepoMetrics, "authors"> & {
  contributors: number;
};

export interface LeaderboardEntry {
  login: string;
  avatarUrl?: string;
  mergedPrs: number;
  issuesResolved: number;
  medianMergeHours: number | null;
  repos: number;
  /** Projects with the most merged PRs by this contributor, highest first (max 3). */
  topProjects: { id: string; mergedPrs: number }[];
}

export interface LeaderboardData {
  generatedAt: string;
  reposCovered: number;
  /** Contributors found before any cap was applied. */
  totalContributors: number;
  window: SampleWindow | null;
  entries: LeaderboardEntry[];
}

export type LeaderboardSort = "merged" | "resolved" | "speed";
