import { PROJECTS, type ProjectConfig } from "./projects.config";

/**
 * Public GitHub profile summary used for personalization. Contains only
 * aggregated, public data: no emails, no private fields, no raw PR lists.
 * Shared by the server route and the /me page (client-safe: no fetching here).
 */

export interface ProfileLanguage {
  language: string;
  /** Share of the user's weighted repo activity, 0..1. Shares sum to ~1. */
  share: number;
  /** Number of (non-fork) repos using this as primary language. */
  repos: number;
}

export interface ProfileContribution {
  projectId: string;
  projectName: string;
  merged: number;
  open: number;
  /** Closed without merge (or closed with unknown merge status, see mergeStatusUnknown). */
  closed: number;
  total: number;
  /** ISO date of the most recently updated PR in this project, if known. */
  lastActivityAt: string | null;
  /** GitHub search URL listing this user's PRs in the project's repos. */
  searchUrl: string;
}

export type ProfilePartialReason =
  | "search_rate_limited"
  | "search_unavailable"
  | "repos_unavailable";

export interface UserProfile {
  login: string;
  avatarUrl: string;
  htmlUrl: string;
  publicRepos: number;
  topLanguages: ProfileLanguage[];
  contributions: ProfileContribution[];
  /** PRs found in tracked projects (sum of contributions[].total). */
  trackedPrs: number;
  /** PRs merged in tracked projects. */
  trackedMerged: number;
  /** Total PRs authored on GitHub per search (all repos), when known. */
  totalPrs: number | null;
  /** True when the user has more PRs than the single search page we inspect. */
  prsTruncated: boolean;
  /** True when some closed PRs lacked merged_at, so merged counts may be low. */
  mergeStatusUnknown: boolean;
  /** True when some data could not be fetched (see partialReasons). */
  partial: boolean;
  partialReasons: ProfilePartialReason[];
  fetchedAt: string;
}

/** Max languages kept on the profile. */
export const TOP_LANGUAGES_LIMIT = 6;

/**
 * GitHub username rules: 1–39 chars, alphanumeric or single hyphens,
 * no leading or trailing hyphen, no consecutive hyphens.
 */
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i;

export function isValidGitHubUsername(value: unknown): value is string {
  return typeof value === "string" && USERNAME_RE.test(value);
}

/** Trim and strip a leading "@" or a pasted github.com profile URL. */
export function normalizeUsernameInput(raw: string): string {
  let v = raw.trim();
  const url = v.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/?$/i);
  if (url) v = url[1];
  if (v.startsWith("@")) v = v.slice(1);
  return v;
}

// ---------------------------------------------------------------------------
// Aggregation (pure)
// ---------------------------------------------------------------------------

export interface RawRepo {
  fork?: boolean;
  archived?: boolean;
  language?: string | null;
  stargazers_count?: number;
  pushed_at?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function recencyWeight(pushedAt: string | null | undefined, now: number): number {
  if (!pushedAt) return 0.5;
  const t = Date.parse(pushedAt);
  if (!Number.isFinite(t)) return 0.5;
  const age = now - t;
  if (age <= 90 * DAY_MS) return 3;
  if (age <= 365 * DAY_MS) return 2;
  if (age <= 3 * 365 * DAY_MS) return 1;
  return 0.5;
}

/**
 * Language mix from a user's own repos. Forks are excluded (they reflect
 * someone else's code). Each repo weighs by recency of push × (1 + log10(1 + stars)).
 */
export function computeTopLanguages(
  repos: unknown,
  now: number = Date.now(),
  limit = TOP_LANGUAGES_LIMIT
): ProfileLanguage[] {
  if (!Array.isArray(repos)) return [];
  const weights = new Map<string, { weight: number; repos: number }>();
  for (const r of repos as RawRepo[]) {
    if (!r || typeof r !== "object" || r.fork) continue;
    const lang = typeof r.language === "string" ? r.language.trim() : "";
    if (!lang) continue;
    const stars =
      typeof r.stargazers_count === "number" && r.stargazers_count > 0
        ? r.stargazers_count
        : 0;
    const w =
      recencyWeight(r.pushed_at, now) *
      (r.archived ? 0.5 : 1) *
      (1 + Math.log10(1 + stars));
    const entry = weights.get(lang) ?? { weight: 0, repos: 0 };
    entry.weight += w;
    entry.repos += 1;
    weights.set(lang, entry);
  }
  const total = [...weights.values()].reduce((s, e) => s + e.weight, 0);
  if (total <= 0) return [];
  return [...weights.entries()]
    .map(([language, e]) => ({
      language,
      share: e.weight / total,
      repos: e.repos,
    }))
    .sort(
      (a, b) =>
        b.share - a.share ||
        b.repos - a.repos ||
        a.language.localeCompare(b.language)
    )
    .slice(0, limit)
    .map((l) => ({ ...l, share: Math.round(l.share * 1000) / 1000 }));
}

export interface RawSearchPr {
  state?: string;
  repository_url?: string;
  updated_at?: string;
  pull_request?: { merged_at?: string | null } | null;
}

/** "https://api.github.com/repos/Owner/Repo" -> "owner/repo" */
export function repoFromRepositoryUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const m = url.match(/\/repos\/([^/]+)\/([^/?#]+)\/?$/);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

export function buildPrSearchUrl(login: string, repos: string[]): string {
  const q = ["is:pr", `author:${login}`, ...repos.map((r) => `repo:${r}`)].join(" ");
  return `https://github.com/search?q=${encodeURIComponent(q)}&type=pullrequests`;
}

let repoIndex: Map<string, ProjectConfig> | null = null;
function getRepoIndex(projects: ProjectConfig[]): Map<string, ProjectConfig> {
  if (projects === PROJECTS && repoIndex) return repoIndex;
  const map = new Map<string, ProjectConfig>();
  for (const p of projects) {
    for (const r of p.repos) map.set(r.toLowerCase(), p);
  }
  if (projects === PROJECTS) repoIndex = map;
  return map;
}

/**
 * Group the user's PRs (from the search API) by tracked project. PRs in
 * repos not tracked by IssueScout are ignored.
 */
export function computeContributions(
  login: string,
  items: unknown,
  projects: ProjectConfig[] = PROJECTS
): { contributions: ProfileContribution[]; mergeStatusUnknown: boolean } {
  if (!Array.isArray(items)) return { contributions: [], mergeStatusUnknown: false };
  const index = getRepoIndex(projects);
  const byProject = new Map<string, ProfileContribution>();
  let mergeStatusUnknown = false;

  for (const item of items as RawSearchPr[]) {
    if (!item || typeof item !== "object") continue;
    const repo = repoFromRepositoryUrl(item.repository_url);
    if (!repo) continue;
    const project = index.get(repo);
    if (!project) continue;

    let c = byProject.get(project.id);
    if (!c) {
      c = {
        projectId: project.id,
        projectName: project.name,
        merged: 0,
        open: 0,
        closed: 0,
        total: 0,
        lastActivityAt: null,
        searchUrl: buildPrSearchUrl(login, project.repos),
      };
      byProject.set(project.id, c);
    }

    const pr = item.pull_request;
    if (item.state === "open") {
      c.open += 1;
    } else if (pr && typeof pr.merged_at === "string" && pr.merged_at) {
      c.merged += 1;
    } else {
      // merged_at === null means closed without merge. A missing field means
      // GitHub didn't tell us; count it as closed and flag it.
      if (!pr || !("merged_at" in pr)) mergeStatusUnknown = true;
      c.closed += 1;
    }
    c.total += 1;

    if (typeof item.updated_at === "string" && Number.isFinite(Date.parse(item.updated_at))) {
      if (!c.lastActivityAt || Date.parse(item.updated_at) > Date.parse(c.lastActivityAt)) {
        c.lastActivityAt = item.updated_at;
      }
    }
  }

  const contributions = [...byProject.values()].sort(
    (a, b) =>
      b.merged - a.merged ||
      b.total - a.total ||
      a.projectName.localeCompare(b.projectName)
  );
  return { contributions, mergeStatusUnknown };
}
