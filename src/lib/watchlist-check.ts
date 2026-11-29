import type { NormalizedIssue } from "./types";
import { PROJECTS } from "./projects.config";
import type { CheckResult, WatchedIssue } from "./watchlist";

/**
 * Refreshes live state for watched issues using the public
 * /api/issues/[project] endpoint. That endpoint is paginated (max 100 per
 * page) and filtered, so we narrow each request with `repo=` filters and page
 * through until every watched id in the project is found or the list ends.
 * Requests are bounded per check; projects not reached are left unchecked and
 * are prioritized next time (oldest-checked first).
 */

export const MAX_PROJECTS_PER_CHECK = 20;
export const MAX_PAGES_PER_PROJECT = 3;
export const PAGE_LIMIT = 100;
export const CHECK_CONCURRENCY = 3;

export class RateLimitedError extends Error {
  constructor() {
    super("Rate limited");
    this.name = "RateLimitedError";
  }
}

export type FetchJson = (url: string) => Promise<unknown>;

export interface ProjectPlan {
  project: string;
  repos: string[];
  ids: Set<string>;
}

const KNOWN_PROJECTS = new Set(PROJECTS.map((p) => p.id));

/** Groups items by project, oldest-checked projects first, capped. */
export function planCheck(
  items: readonly WatchedIssue[],
  maxProjects = MAX_PROJECTS_PER_CHECK,
  knownProjects: ReadonlySet<string> = KNOWN_PROJECTS
): ProjectPlan[] {
  const byProject = new Map<string, { repos: Set<string>; ids: Set<string>; oldest: number }>();
  for (const item of items) {
    if (!knownProjects.has(item.project)) continue;
    const checked = item.lastCheckedAt ? Date.parse(item.lastCheckedAt) : 0;
    const entry = byProject.get(item.project) ?? { repos: new Set(), ids: new Set(), oldest: Infinity };
    entry.repos.add(item.repo);
    entry.ids.add(item.id);
    entry.oldest = Math.min(entry.oldest, Number.isFinite(checked) ? checked : 0);
    byProject.set(item.project, entry);
  }
  return [...byProject.entries()]
    .sort((a, b) => a[1].oldest - b[1].oldest || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, maxProjects))
    .map(([project, e]) => ({ project, repos: [...e.repos].sort(), ids: e.ids }));
}

export function buildProjectUrl(plan: ProjectPlan, page: number): string {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("limit", String(PAGE_LIMIT));
  params.set("sort", "recently_updated");
  for (const r of plan.repos) params.append("repo", r);
  return `/api/issues/${encodeURIComponent(plan.project)}?${params.toString()}`;
}

interface PageShape {
  issues: NormalizedIssue[];
  hasMore: boolean;
}

function readPage(data: unknown): PageShape | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { issues?: unknown; pagination?: { hasMore?: unknown } };
  if (!Array.isArray(d.issues)) return null;
  const issues = d.issues.filter(
    (i): i is NormalizedIssue => typeof i === "object" && i !== null && typeof (i as { id?: unknown }).id === "string"
  );
  return { issues, hasMore: d.pagination?.hasMore === true };
}

/**
 * Checks one project. An id is reported "gone" only when the full filtered
 * list was read without finding it; if the page cap is hit first, missing
 * ids are left unchecked rather than guessed.
 */
export async function checkProject(
  plan: ProjectPlan,
  fetchJson: FetchJson,
  maxPages = MAX_PAGES_PER_PROJECT
): Promise<Map<string, CheckResult>> {
  const results = new Map<string, CheckResult>();
  let exhausted = false;
  for (let page = 1; page <= maxPages; page++) {
    const parsed = readPage(await fetchJson(buildProjectUrl(plan, page)));
    if (!parsed) break;
    for (const issue of parsed.issues) {
      if (plan.ids.has(issue.id)) results.set(issue.id, { kind: "found", issue });
    }
    if (!parsed.hasMore) {
      exhausted = true;
      break;
    }
    if (results.size >= plan.ids.size) break;
  }
  if (exhausted) {
    for (const id of plan.ids) {
      if (!results.has(id)) results.set(id, { kind: "gone" });
    }
  }
  return results;
}

export interface CheckOutcome {
  results: Map<string, CheckResult>;
  checkedProjects: number;
  failedProjects: number;
  rateLimited: boolean;
}

export async function checkWatchlist(
  items: readonly WatchedIssue[],
  fetchJson: FetchJson,
  options: { maxProjects?: number; maxPages?: number; concurrency?: number; knownProjects?: ReadonlySet<string> } = {}
): Promise<CheckOutcome> {
  const plans = planCheck(items, options.maxProjects, options.knownProjects);
  const results = new Map<string, CheckResult>();
  let checkedProjects = 0;
  let failedProjects = 0;
  let rateLimited = false;
  let next = 0;

  async function worker() {
    while (!rateLimited && next < plans.length) {
      const plan = plans[next++];
      try {
        const r = await checkProject(plan, fetchJson, options.maxPages);
        r.forEach((v, k) => results.set(k, v));
        checkedProjects++;
      } catch (err) {
        failedProjects++;
        if (err instanceof RateLimitedError) rateLimited = true;
      }
    }
  }

  const n = Math.max(1, Math.min(options.concurrency ?? CHECK_CONCURRENCY, plans.length));
  await Promise.all(Array.from({ length: n }, worker));
  return { results, checkedProjects, failedProjects, rateLimited };
}

const FETCH_TIMEOUT_MS = 20_000;

/** Browser fetcher for checkWatchlist. */
export const browserFetchJson: FetchJson = async (url) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 429) throw new RateLimitedError();
    if (!res.ok) throw new Error(`API error ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
};
