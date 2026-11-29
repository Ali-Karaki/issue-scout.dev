import { GITHUB_API } from "../constants";
import { extractFromBody, extractFromTitle, fetchWithRetry } from "../github";
import { durationStats, hoursBetween, isBot, parseDate, roundTo } from "./stats";
import type { AuthorMetrics, RepoMetrics, SampleWindow } from "./types";

const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const AVATAR_PREFIX = "https://avatars.githubusercontent.com/";

interface RawUser {
  login?: unknown;
  type?: unknown;
  avatar_url?: unknown;
}

interface RawItem {
  number?: unknown;
  title?: unknown;
  body?: unknown;
  user?: RawUser | null;
  created_at?: unknown;
  closed_at?: unknown;
  merged_at?: unknown;
  pull_request?: unknown;
}

function asItems(data: unknown): RawItem[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (d): d is RawItem => d !== null && typeof d === "object" && !Array.isArray(d)
  );
}

function windowOf(dates: number[]): SampleWindow | null {
  if (dates.length === 0) return null;
  let min = dates[0]!;
  let max = dates[0]!;
  for (const d of dates) {
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return { oldest: new Date(min).toISOString(), newest: new Date(max).toISOString() };
}

function safeAvatar(url: unknown): string | undefined {
  return typeof url === "string" && url.startsWith(AVATAR_PREFIX) ? url : undefined;
}

/**
 * Issue numbers a merged PR references, excluding its own number and numbers
 * known to be PRs in the sample (a "#123" in a title often points at a PR).
 */
function referencedIssues(
  pr: RawItem,
  repo: string,
  knownPrNumbers: Set<number>
): number[] {
  const body = typeof pr.body === "string" ? pr.body : null;
  const title = typeof pr.title === "string" ? pr.title : null;
  const nums = new Set([...extractFromBody(body, repo), ...extractFromTitle(title)]);
  return [...nums].filter(
    (n) => Number.isInteger(n) && n > 0 && !knownPrNumbers.has(n)
  );
}

export interface ComputeInput {
  repo: string;
  project: string;
  /** Raw items from GET /repos/{repo}/pulls?state=closed */
  pulls: unknown;
  /** Raw items from GET /repos/{repo}/issues?state=closed (PRs are filtered out here) */
  issues: unknown;
  fetchedAt?: Date;
}

/** Pure computation of repo metrics from raw GitHub list responses. */
export function computeRepoMetrics(input: ComputeInput): RepoMetrics {
  const { repo, project } = input;
  const pulls = asItems(input.pulls);
  const issues = asItems(input.issues).filter((i) => !("pull_request" in i));

  const knownPrNumbers = new Set<number>();
  for (const pr of pulls) {
    if (typeof pr.number === "number") knownPrNumbers.add(pr.number);
  }

  let prBots = 0;
  let closedPrs = 0;
  let mergedPrs = 0;
  const mergeHours: number[] = [];
  const prCloseDates: number[] = [];
  const authors = new Map<
    string,
    { login: string; avatarUrl?: string; mergeHours: number[]; merged: number; issues: Set<number> }
  >();

  for (const pr of pulls) {
    const closedAt = parseDate(pr.closed_at);
    if (closedAt === null) continue; // not actually closed or malformed
    if (isBot(pr.user)) {
      prBots++;
      continue;
    }
    closedPrs++;
    prCloseDates.push(closedAt);

    if (parseDate(pr.merged_at) === null) continue;
    mergedPrs++;
    const hours = hoursBetween(pr.created_at, pr.merged_at);
    if (hours !== null) mergeHours.push(hours);

    const login = pr.user?.login;
    if (typeof login !== "string" || !LOGIN_RE.test(login)) continue;
    const key = login.toLowerCase();
    let a = authors.get(key);
    if (!a) {
      a = { login, avatarUrl: safeAvatar(pr.user?.avatar_url), mergeHours: [], merged: 0, issues: new Set() };
      authors.set(key, a);
    }
    a.merged++;
    if (hours !== null) a.mergeHours.push(roundTo(hours));
    for (const n of referencedIssues(pr, repo, knownPrNumbers)) a.issues.add(n);
  }

  let issueBots = 0;
  const closeHours: number[] = [];
  const issueCloseDates: number[] = [];
  for (const issue of issues) {
    const closedAt = parseDate(issue.closed_at);
    if (closedAt === null) continue;
    if (isBot(issue.user)) {
      issueBots++;
      continue;
    }
    issueCloseDates.push(closedAt);
    const hours = hoursBetween(issue.created_at, issue.closed_at);
    if (hours !== null) closeHours.push(hours);
  }

  const authorList: AuthorMetrics[] = [...authors.values()]
    .map((a) => ({
      login: a.login,
      ...(a.avatarUrl && { avatarUrl: a.avatarUrl }),
      mergedPrs: a.merged,
      mergeHours: a.mergeHours,
      issuesResolved: a.issues.size,
    }))
    .sort((x, y) => y.mergedPrs - x.mergedPrs || x.login.localeCompare(y.login));

  return {
    version: 1,
    repo,
    project,
    fetchedAt: (input.fetchedAt ?? new Date()).toISOString(),
    pulls: {
      closed: closedPrs,
      merged: mergedPrs,
      mergeRate: closedPrs > 0 ? roundTo(mergedPrs / closedPrs, 3) : null,
      timeToMerge: durationStats(mergeHours),
      window: windowOf(prCloseDates),
      botsExcluded: prBots,
    },
    issues: {
      closed: issueCloseDates.length,
      timeToClose: durationStats(closeHours),
      window: windowOf(issueCloseDates),
      botsExcluded: issueBots,
    },
    authors: authorList,
  };
}

async function fetchJsonPage(url: string, token: string): Promise<unknown[]> {
  // No 429 retries: metrics are best-effort and must not stall the cron batch.
  const res = await fetchWithRetry(url, token, 0);
  if (!res.ok) throw new Error(`GitHub API error ${res.status}`);
  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error("GitHub API returned unexpected non-array response");
  return data;
}

/**
 * Fetch one page of recently updated closed PRs and closed issues (2 API calls)
 * and compute metrics. Throws if either call fails.
 */
export async function fetchRepoMetrics(
  repo: string,
  project: string,
  token: string,
  now: Date = new Date()
): Promise<RepoMetrics> {
  const [owner, name] = repo.split("/");
  if (!owner || !name) throw new Error(`Invalid repo: ${repo}`);
  const base = `${GITHUB_API}/repos/${owner}/${name}`;
  const query = "state=closed&sort=updated&direction=desc&per_page=100";
  const [pulls, issues] = await Promise.all([
    fetchJsonPage(`${base}/pulls?${query}`, token),
    fetchJsonPage(`${base}/issues?${query}`, token),
  ]);
  return computeRepoMetrics({ repo, project, pulls, issues, fetchedAt: now });
}
