import {
  getCachedIssues,
  getCachedIssuesForProjects,
  getProjectSummary,
  type IssuesResponse,
  type ProjectSummary,
} from "./fetch-issues";
import { applyFiltersAndSort, INITIAL_FILTERS, type FilterState } from "../filters";
import { filtersToParams, paramsToFilters } from "../url-filters";
import { PROJECTS } from "../projects.config";
import { cachedRead } from "../server-cache";
import { DATA_REVALIDATE_SECONDS, tagsFor } from "../cache-tags";

/** Page size used by the issues UI (and the API default). */
export const ISSUES_PAGE_LIMIT = 50;
export const MAX_ISSUES_PAGE_LIMIT = 100;

export function parsePage(raw: string | null | undefined): number {
  const n = parseInt(raw ?? "1", 10);
  return Number.isFinite(n) ? Math.max(1, n) : 1;
}

export function parseLimit(raw: string | null | undefined): number {
  const n = parseInt(raw ?? String(ISSUES_PAGE_LIMIT), 10);
  return Number.isFinite(n)
    ? Math.min(MAX_ISSUES_PAGE_LIMIT, Math.max(1, n))
    : ISSUES_PAGE_LIMIT;
}

/** Next.js page searchParams to URLSearchParams (repeated keys preserved). */
export function toSearchParams(
  record: Record<string, string | string[] | undefined>
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value)) value.forEach((v) => params.append(key, v));
    else if (value !== undefined) params.append(key, value);
  }
  return params;
}

/**
 * Filters for the all-issues page from URL params. Unknown project ids are
 * dropped (the API would reject them), so server and client agree on one state.
 */
export function issuesPageFilters(params: URLSearchParams): FilterState {
  const filters = params.toString() ? paramsToFilters(params) : { ...INITIAL_FILTERS };
  filters.project = filters.project.filter((p) => PROJECTS.some((e) => e.id === p));
  return filters;
}

/** Filters for a project page: URL params with the project pinned. */
export function projectPageFilters(projectId: string, params: URLSearchParams): FilterState {
  const base = { ...INITIAL_FILTERS, project: [projectId] };
  if (!params.toString()) return base;
  return { ...base, ...paramsToFilters(params), project: [projectId] };
}

/** Which Upstash key the all-issues view reads: one project's, or the aggregate. */
export function issuesSource(filters: FilterState): string | null {
  return filters.project.length === 1 ? filters.project[0]! : null;
}

function isEmptyResponse(data: IssuesResponse): boolean {
  return data.summary.total === 0 && data.issues.length === 0;
}

/** Filter, sort and paginate a cached dataset into an API/page response. Pure. */
export function buildIssuesPage(
  data: IssuesResponse,
  filters: FilterState,
  page: number,
  limit: number,
  options?: { skipProjectFilter?: boolean }
): IssuesResponse {
  const filteredIssues = applyFiltersAndSort(data.issues, filters, options);
  const total = filteredIssues.length;
  const start = (page - 1) * limit;
  const issues = filteredIssues.slice(start, start + limit);
  return {
    issues,
    summary: data.summary,
    filteredSummary: {
      total,
      likelyUnclaimed: filteredIssues.filter((i) => i.status === "likely_unclaimed").length,
      beginnerFriendly: filteredIssues.filter((i) => i.isBeginnerFriendly).length,
      stale: filteredIssues.filter((i) => i.isStale).length,
      reposCovered: new Set(filteredIssues.map((i) => i.repo)).size,
      failedRepos: data.summary.failedRepos,
    },
    pagination: {
      page,
      limit,
      total,
      hasMore: start + issues.length < total,
    },
  };
}

export interface IssuesPageQuery {
  /** Project id for single-project views (cache tag), or null for the aggregate. */
  source: string | null;
  filters: FilterState;
  page: number;
  limit: number;
  /** Project route: the project filter is implied by the source. */
  skipProjectFilter?: boolean;
  /**
   * Checked only on a data-cache miss, before reading Upstash. Returning false
   * skips the read and returns null (nothing cached). Pages use it to apply the
   * API's per-IP rate limit, since every distinct filter/search/page value is a
   * new key and a miss reads the whole dataset.
   */
  beforeUpstashRead?: () => Promise<boolean>;
}

/**
 * One page of filtered issues, through the Next.js data cache. Shared by the
 * server-rendered pages and the /api/issues routes, so a page render and the
 * API request for the same view hit the same entry. Upstash is read only on a
 * miss (at most once per view per refresh). Returns null on an Upstash miss;
 * empty aggregates are returned but not cached.
 */
export async function getIssuesPage(query: IssuesPageQuery): Promise<IssuesResponse | null> {
  const { source, filters, page, limit, skipProjectFilter = false, beforeUpstashRead } = query;
  return cachedRead(
    [
      "issues-page",
      source ?? "all",
      skipProjectFilter ? "project-route" : "all-route",
      filtersToParams(filters).toString(),
      String(page),
      String(limit),
    ],
    async () => {
      if (beforeUpstashRead && !(await beforeUpstashRead())) return null;
      // Project route: that project's full data. All-issues route: the selected
      // projects in full (up to 10), else the cross-project pool.
      const data = skipProjectFilter
        ? await getCachedIssues(source)
        : await getCachedIssuesForProjects(filters.project);
      if (!data) return null;
      return {
        // An empty aggregate means "not built yet" (see getIssuesFromCache) and is
        // not cached; a project with zero open issues is real data and is.
        empty: source === null && isEmptyResponse(data),
        page: buildIssuesPage(data, filters, page, limit, { skipProjectFilter }),
      };
    },
    {
      tags: tagsFor(source),
      revalidate: DATA_REVALIDATE_SECONDS,
      shouldCache: (v) => !v.empty,
    }
  ).then((v) => v?.page ?? null);
}

/** Per-project totals (issues:summary), through the data cache. */
export function getCachedProjectSummary(): Promise<ProjectSummary | null> {
  return cachedRead(["project-summary"], () => getProjectSummary(), {
    tags: tagsFor(null),
    revalidate: DATA_REVALIDATE_SECONDS,
  });
}

/** projectId -> latest issue updatedAt (ISO), for sitemap lastModified. */
export type ProjectLastModified = Record<string, string>;

export function latestUpdatePerProject(data: IssuesResponse): ProjectLastModified {
  const out: ProjectLastModified = {};
  for (const issue of data.issues) {
    const t = Date.parse(issue.updatedAt);
    if (!Number.isFinite(t)) continue;
    const prev = out[issue.project];
    if (!prev || t > Date.parse(prev)) out[issue.project] = new Date(t).toISOString();
  }
  return out;
}

/**
 * Latest issue update per project, from the aggregate. Only the small derived
 * map is cached; the aggregate is read from Upstash at most once per refresh cycle.
 */
export function getProjectLastModified(): Promise<ProjectLastModified | null> {
  return cachedRead(
    ["project-last-modified"],
    async () => {
      const data = await getCachedIssues(null);
      return data ? latestUpdatePerProject(data) : null;
    },
    {
      tags: tagsFor(null),
      revalidate: DATA_REVALIDATE_SECONDS,
      shouldCache: (v) => Object.keys(v).length > 0,
    }
  );
}
