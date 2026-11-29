import type { NormalizedIssue } from "./types";
import type { IssueStatus } from "./types";
import { isPossibleDuplicate } from "./analysis/dedupe";

export type SortOption =
  | "best_match"
  | "best_for_beginners"
  | "most_ready"
  | "recently_updated"
  | "most_comments";

export type SortColumn =
  | "title"
  | "repo"
  | "claim"
  | "beginner"
  | "readiness"
  | "comments";

export interface FilterState {
  project: string[];
  repo: string[];
  status: IssueStatus | "";
  beginnerOnly: boolean;
  excludeStale: boolean;
  /** Optional so older FilterState literals stay valid. */
  hideDuplicates?: boolean;
  tech: string[];
  sort: SortOption;
  sortColumn: SortColumn | null;
  sortDesc: boolean;
  q: string;
}

export const INITIAL_FILTERS: FilterState = {
  project: [],
  repo: [],
  status: "",
  beginnerOnly: false,
  excludeStale: false,
  hideDuplicates: false,
  tech: [],
  sort: "best_match",
  sortColumn: null,
  sortDesc: false,
  q: "",
};

export function applyFiltersAndSort(
  issues: NormalizedIssue[],
  filters: FilterState,
  options?: { skipProjectFilter?: boolean }
): NormalizedIssue[] {
  let result = [...issues];

  if (filters.q.trim()) {
    const q = filters.q.trim().toLowerCase();
    result = result.filter(
      (i) =>
        (i.title ?? "").toLowerCase().includes(q) ||
        i.labels.some((l) => l.toLowerCase().includes(q))
    );
  }
  if (!options?.skipProjectFilter && filters.project.length) {
    const projectSet = new Set(filters.project);
    result = result.filter((i) => projectSet.has(i.project));
  }
  if (filters.repo.length) {
    const repoSet = new Set(filters.repo);
    result = result.filter((i) => repoSet.has(i.repo));
  }
  if (filters.status) {
    result = result.filter((i) => i.status === filters.status);
  }
  if (filters.tech.length) {
    const techSet = new Set(filters.tech.map((t) => t.toLowerCase()));
    result = result.filter((i) =>
      (i.languages ?? []).some((l) => techSet.has(l.toLowerCase()))
    );
  }
  if (filters.beginnerOnly) {
    result = result.filter((i) => i.isBeginnerFriendly);
  }
  if (filters.excludeStale) {
    result = result.filter((i) => !i.isStale);
  }
  if (filters.hideDuplicates) {
    result = result.filter((i) => !isPossibleDuplicate(i));
  }

  const readinessOrder = { high: 3, medium: 2, low: 1 };
  const statusOrder: Record<NormalizedIssue["status"], number> = {
    likely_unclaimed: 3,
    possible_wip: 2,
    stale: 1,
  };
  const unclaimedScore = (i: NormalizedIssue) =>
    i.status === "likely_unclaimed" ? 3 : i.status === "possible_wip" ? 1 : 0;

  const sortColumn = filters.sortColumn;
  const sortDesc = filters.sortDesc;

  if (sortColumn) {
    result.sort((a, b) => {
      let cmp = 0;
      switch (sortColumn) {
        case "title":
          cmp = (a.title ?? "").localeCompare(b.title ?? "");
          break;
        case "repo":
          cmp = a.repo.localeCompare(b.repo);
          break;
        case "claim":
          cmp = statusOrder[a.status] - statusOrder[b.status];
          break;
        case "beginner":
          cmp = (a.isBeginnerFriendly ? 1 : 0) - (b.isBeginnerFriendly ? 1 : 0);
          break;
        case "readiness":
          cmp = readinessOrder[a.readiness] - readinessOrder[b.readiness];
          break;
        case "comments":
          cmp = a.comments - b.comments;
          break;
        default:
          return 0;
      }
      return sortDesc ? -cmp : cmp;
    });
  } else {
    // Parse each date once (not per comparison): this runs on ~25k issues.
    const time = new Map<NormalizedIssue, number>();
    for (const i of result) {
      const t = Date.parse(i.updatedAt);
      time.set(i, Number.isFinite(t) ? t : 0);
    }
    const t = (i: NormalizedIssue) => time.get(i) ?? 0;
    const sort = filters.sort;
    let cmp: ((a: NormalizedIssue, b: NormalizedIssue) => number) | null = null;
    switch (sort) {
      case "best_match": {
        const score = new Map<NormalizedIssue, number>();
        for (const i of result) {
          score.set(
            i,
            unclaimedScore(i) * 100 +
              (i.isBeginnerFriendly ? 10 : 0) +
              readinessOrder[i.readiness] +
              (i.isStale ? -5 : 0) +
              t(i) / 1e12
          );
        }
        cmp = (a, b) => score.get(b)! - score.get(a)!;
        break;
      }
      case "best_for_beginners":
        cmp = (a, b) =>
          (b.isBeginnerFriendly ? 1 : 0) - (a.isBeginnerFriendly ? 1 : 0) ||
          readinessOrder[b.readiness] - readinessOrder[a.readiness] ||
          unclaimedScore(b) - unclaimedScore(a);
        break;
      case "most_ready":
        cmp = (a, b) =>
          readinessOrder[b.readiness] - readinessOrder[a.readiness] ||
          unclaimedScore(b) - unclaimedScore(a) ||
          t(b) - t(a);
        break;
      case "recently_updated":
        cmp = (a, b) => t(b) - t(a);
        break;
      case "most_comments":
        cmp = (a, b) => b.comments - a.comments;
        break;
    }
    if (cmp) result.sort(cmp);
  }

  return result;
}
