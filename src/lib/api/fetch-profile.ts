import { GITHUB_API } from "../constants";
import {
  computeContributions,
  computeTopLanguages,
  type ProfilePartialReason,
  type UserProfile,
} from "../profile";

/**
 * Server-only: builds a UserProfile from public GitHub data in at most 3 API
 * calls (user, repos, PR search). The token is only used in request headers
 * and never appears in the returned data.
 */

export type FetchProfileResult =
  | { kind: "ok"; profile: UserProfile }
  | { kind: "not_found" }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  | { kind: "error"; message: string };

const REQUEST_TIMEOUT_MS = 10_000;
export const PR_SEARCH_PAGE_SIZE = 100;
/**
 * Core API calls kept in reserve for the cron issue refresh, which shares the
 * token. When the token's remaining core quota drops below this, profile
 * lookups stop (and report rate_limited) until the quota resets.
 */
export const CORE_QUOTA_RESERVE = 1000;

type CallResult =
  | { ok: true; data: unknown; remaining: number | null; retryAfterSeconds: number }
  | { ok: false; status: number; rateLimited: boolean; retryAfterSeconds: number };

async function isRateLimitedResponse(res: Response): Promise<boolean> {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  if (res.headers.get("x-ratelimit-remaining") === "0") return true;
  try {
    const body = await res.clone().json();
    return typeof body?.message === "string" && /rate limit/i.test(body.message);
  } catch {
    return false;
  }
}

function retryAfterFrom(res: Response): number {
  const ra = parseInt(res.headers.get("retry-after") ?? "", 10);
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra, 3600);
  const reset = parseInt(res.headers.get("x-ratelimit-reset") ?? "", 10);
  if (Number.isFinite(reset)) {
    const secs = Math.ceil(reset - Date.now() / 1000);
    if (secs > 0) return Math.min(secs, 3600);
  }
  return 60;
}

async function githubGet(path: string, token: string): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${GITHUB_API}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const rateLimited = await isRateLimitedResponse(res);
      return {
        ok: false,
        status: res.status,
        rateLimited,
        retryAfterSeconds: rateLimited ? retryAfterFrom(res) : 0,
      };
    }
    const remaining = parseInt(res.headers.get("x-ratelimit-remaining") ?? "", 10);
    return {
      ok: true,
      data: await res.json(),
      remaining: Number.isFinite(remaining) ? remaining : null,
      retryAfterSeconds: retryAfterFrom(res),
    };
  } catch {
    return { ok: false, status: 0, rateLimited: false, retryAfterSeconds: 0 };
  } finally {
    clearTimeout(timer);
  }
}

interface RawUser {
  login?: unknown;
  avatar_url?: unknown;
  html_url?: unknown;
  public_repos?: unknown;
}

export async function fetchUserProfile(
  username: string,
  token: string,
  now: number = Date.now()
): Promise<FetchProfileResult> {
  const userRes = await githubGet(`/users/${encodeURIComponent(username)}`, token);
  if (!userRes.ok) {
    if (userRes.status === 404) return { kind: "not_found" };
    if (userRes.rateLimited) {
      return { kind: "rate_limited", retryAfterSeconds: userRes.retryAfterSeconds };
    }
    return { kind: "error", message: `GitHub API error ${userRes.status || "network"}` };
  }
  const user = (userRes.data ?? {}) as RawUser;
  if (typeof user.login !== "string" || !user.login) {
    return { kind: "error", message: "GitHub API returned an unexpected user" };
  }
  const login = user.login;

  // Only meaningful with a token: unauthenticated quota is tiny anyway.
  if (token && userRes.remaining !== null && userRes.remaining < CORE_QUOTA_RESERVE) {
    return { kind: "rate_limited", retryAfterSeconds: userRes.retryAfterSeconds };
  }

  const searchQuery = encodeURIComponent(`author:${login} type:pr`);
  const [reposRes, searchRes] = await Promise.all([
    githubGet(
      `/users/${encodeURIComponent(login)}/repos?per_page=100&sort=pushed&type=owner`,
      token
    ),
    githubGet(
      `/search/issues?q=${searchQuery}&per_page=${PR_SEARCH_PAGE_SIZE}&sort=updated&order=desc`,
      token
    ),
  ]);

  const partialReasons: ProfilePartialReason[] = [];

  let topLanguages: UserProfile["topLanguages"] = [];
  if (reposRes.ok && Array.isArray(reposRes.data)) {
    topLanguages = computeTopLanguages(reposRes.data, now);
  } else {
    partialReasons.push("repos_unavailable");
  }

  let contributions: UserProfile["contributions"] = [];
  let mergeStatusUnknown = false;
  let totalPrs: number | null = null;
  let prsTruncated = false;
  const searchData =
    searchRes.ok && searchRes.data && typeof searchRes.data === "object"
      ? (searchRes.data as { total_count?: unknown; incomplete_results?: unknown; items?: unknown })
      : null;
  if (searchData && Array.isArray(searchData.items)) {
    const result = computeContributions(login, searchData.items);
    contributions = result.contributions;
    mergeStatusUnknown = result.mergeStatusUnknown;
    totalPrs =
      typeof searchData.total_count === "number" ? searchData.total_count : null;
    prsTruncated =
      searchData.incomplete_results === true ||
      (totalPrs !== null && totalPrs > searchData.items.length);
  } else if (!searchRes.ok && searchRes.rateLimited) {
    partialReasons.push("search_rate_limited");
  } else {
    partialReasons.push("search_unavailable");
  }

  const profile: UserProfile = {
    login,
    avatarUrl: typeof user.avatar_url === "string" ? user.avatar_url : "",
    htmlUrl:
      typeof user.html_url === "string" ? user.html_url : `https://github.com/${login}`,
    publicRepos: typeof user.public_repos === "number" ? user.public_repos : 0,
    topLanguages,
    contributions,
    trackedPrs: contributions.reduce((s, c) => s + c.total, 0),
    trackedMerged: contributions.reduce((s, c) => s + c.merged, 0),
    totalPrs,
    prsTruncated,
    mergeStatusUnknown,
    partial: partialReasons.length > 0,
    partialReasons,
    fetchedAt: new Date(now).toISOString(),
  };
  return { kind: "ok", profile };
}
