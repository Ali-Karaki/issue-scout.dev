import type { NormalizedIssue } from "./types";
import type { ProfileContribution, ProfileLanguage } from "./profile";

/**
 * Pure, deterministic issue recommendations from a public GitHub profile.
 * No I/O: the caller supplies the profile and the candidate issues.
 */

export interface PersonalizationProfile {
  topLanguages?: Pick<ProfileLanguage, "language" | "share">[] | null;
  contributions?: Pick<
    ProfileContribution,
    "projectId" | "projectName" | "merged" | "total"
  >[] | null;
  trackedMerged?: number | null;
}

export interface Recommendation {
  issue: NormalizedIssue;
  score: number;
  /** Short human-readable "why recommended" line. */
  reason: string;
  /** All reasons in priority order (reason = first two joined). */
  reasons: string[];
}

export interface RecommendOptions {
  limit?: number;
  /** Max recommendations per project, for variety. */
  perProjectLimit?: number;
  now?: number;
}

/** Below this many merged PRs in tracked projects, beginner-friendly issues get a boost. */
export const NEW_CONTRIBUTOR_MERGED_THRESHOLD = 3;
export const DEFAULT_RECOMMENDATION_LIMIT = 12;
export const DEFAULT_PER_PROJECT_LIMIT = 3;

export const WEIGHTS = {
  languageBase: 20,
  languageShare: 30,
  mergedInProject: 30,
  prsInProject: 20,
  unclaimed: 25,
  possibleWip: 5,
  readinessHigh: 10,
  readinessMedium: 5,
  beginnerForNewcomer: 15,
  beginnerForExperienced: 2,
  stalePenalty: -15,
  updatedWithin7d: 8,
  updatedWithin30d: 5,
  updatedWithin90d: 2,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

interface ScoreContext {
  languages: Map<string, { language: string; share: number; rank: number }>;
  contributions: Map<string, { projectName: string; merged: number; total: number }>;
  isNewContributor: boolean;
  now: number;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

export function isNewContributor(profile: PersonalizationProfile | null | undefined): boolean {
  if (!profile) return true;
  const merged =
    typeof profile.trackedMerged === "number"
      ? num(profile.trackedMerged)
      : (profile.contributions ?? []).reduce((s, c) => s + num(c?.merged), 0);
  return merged < NEW_CONTRIBUTOR_MERGED_THRESHOLD;
}

export function buildScoreContext(
  profile: PersonalizationProfile | null | undefined,
  now: number = Date.now()
): ScoreContext {
  const languages: ScoreContext["languages"] = new Map();
  (profile?.topLanguages ?? []).forEach((l, i) => {
    if (!l || typeof l.language !== "string" || !l.language.trim()) return;
    const key = l.language.trim().toLowerCase();
    if (languages.has(key)) return;
    const share = Math.min(1, num(l.share));
    languages.set(key, { language: l.language.trim(), share, rank: i });
  });
  const contributions: ScoreContext["contributions"] = new Map();
  for (const c of profile?.contributions ?? []) {
    if (!c || typeof c.projectId !== "string") continue;
    const total = num(c.total);
    if (total === 0) continue;
    contributions.set(c.projectId, {
      projectName: typeof c.projectName === "string" && c.projectName ? c.projectName : c.projectId,
      merged: num(c.merged),
      total,
    });
  }
  return { languages, contributions, isNewContributor: isNewContributor(profile), now };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Score one issue. Higher is better. Reasons are in priority order. */
export function scoreIssue(
  issue: NormalizedIssue,
  ctx: ScoreContext
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  // Prior contribution to this project.
  const contrib = ctx.contributions.get(issue.project);
  if (contrib) {
    if (contrib.merged > 0) {
      score += WEIGHTS.mergedInProject;
      reasons.push(`You've had ${plural(contrib.merged, "PR")} merged in ${contrib.projectName}`);
    } else {
      score += WEIGHTS.prsInProject;
      reasons.push(`You've opened PRs in ${contrib.projectName} before`);
    }
  }

  // Language match: best-ranked matching language wins.
  let best: { language: string; share: number; rank: number } | null = null;
  for (const lang of Array.isArray(issue.languages) ? issue.languages : []) {
    if (typeof lang !== "string") continue;
    const m = ctx.languages.get(lang.trim().toLowerCase());
    if (m && (!best || m.rank < best.rank)) best = m;
  }
  if (best) {
    score += WEIGHTS.languageBase + WEIGHTS.languageShare * best.share;
    reasons.push(
      best.rank === 0
        ? `Uses ${best.language}, your top language`
        : `Uses ${best.language}, which you write`
    );
  }

  // Claim status.
  if (issue.status === "likely_unclaimed") {
    score += WEIGHTS.unclaimed;
    reasons.push("No open PR references it");
  } else if (issue.status === "possible_wip") {
    score += WEIGHTS.possibleWip;
  }

  // Readiness.
  if (issue.readiness === "high") {
    score += WEIGHTS.readinessHigh;
    reasons.push("High readiness");
  } else if (issue.readiness === "medium") {
    score += WEIGHTS.readinessMedium;
  }

  // Beginner-friendliness matters most for newer contributors.
  if (issue.isBeginnerFriendly === true) {
    if (ctx.isNewContributor) {
      score += WEIGHTS.beginnerForNewcomer;
      reasons.splice(contrib || best ? 1 : 0, 0, "Beginner-friendly, good for a first PR");
    } else {
      score += WEIGHTS.beginnerForExperienced;
    }
  }

  if (issue.isStale === true || issue.status === "stale") {
    score += WEIGHTS.stalePenalty;
  }

  // Recency of activity.
  const updated = Date.parse(issue.updatedAt ?? "");
  if (Number.isFinite(updated)) {
    const age = ctx.now - updated;
    if (age <= 7 * DAY_MS) {
      score += WEIGHTS.updatedWithin7d;
      reasons.push("Active this week");
    } else if (age <= 30 * DAY_MS) {
      score += WEIGHTS.updatedWithin30d;
    } else if (age <= 90 * DAY_MS) {
      score += WEIGHTS.updatedWithin90d;
    }
  }

  return { score: Math.round(score * 100) / 100, reasons };
}

function updatedTime(issue: NormalizedIssue): number {
  const t = Date.parse(issue.updatedAt ?? "");
  return Number.isFinite(t) ? t : 0;
}

/**
 * Rank issues for a profile. Deterministic: ties break on most recently
 * updated, then issue id. Duplicate ids are dropped; at most
 * perProjectLimit issues per project are returned.
 */
export function recommendIssues(
  issues: readonly NormalizedIssue[] | null | undefined,
  profile: PersonalizationProfile | null | undefined,
  options: RecommendOptions = {}
): Recommendation[] {
  const limit = Math.max(0, options.limit ?? DEFAULT_RECOMMENDATION_LIMIT);
  const perProject = Math.max(1, options.perProjectLimit ?? DEFAULT_PER_PROJECT_LIMIT);
  if (!issues?.length || limit === 0) return [];
  const ctx = buildScoreContext(profile, options.now ?? Date.now());

  const seen = new Set<string>();
  const scored: Recommendation[] = [];
  for (const issue of issues) {
    if (!issue || typeof issue.id !== "string" || seen.has(issue.id)) continue;
    if (issue.state && issue.state !== "open") continue;
    seen.add(issue.id);
    const { score, reasons } = scoreIssue(issue, ctx);
    scored.push({
      issue,
      score,
      reasons,
      reason: reasons.slice(0, 2).join(" · ") || "Open issue in a tracked project",
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      updatedTime(b.issue) - updatedTime(a.issue) ||
      (a.issue.id < b.issue.id ? -1 : a.issue.id > b.issue.id ? 1 : 0)
  );

  const perProjectCount = new Map<string, number>();
  const result: Recommendation[] = [];
  for (const rec of scored) {
    if (result.length >= limit) break;
    const n = perProjectCount.get(rec.issue.project) ?? 0;
    if (n >= perProject) continue;
    perProjectCount.set(rec.issue.project, n + 1);
    result.push(rec);
  }
  return result;
}

/**
 * Query strings for /api/issues that gather a candidate pool for this
 * profile (each ≤100 issues, the API's max page size). At most 3 queries.
 */
export function buildCandidateQueries(
  profile: PersonalizationProfile | null | undefined,
  options: { maxLanguages?: number; maxProjects?: number } = {}
): string[] {
  const maxLanguages = options.maxLanguages ?? 3;
  const maxProjects = options.maxProjects ?? 10;
  const ctx = buildScoreContext(profile);
  const langs = [...ctx.languages.values()]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, maxLanguages)
    .map((l) => l.language);
  const projects = [...ctx.contributions.keys()].slice(0, maxProjects);

  const base = () => {
    const p = new URLSearchParams();
    p.set("limit", "100");
    p.set("excludeStale", "1");
    return p;
  };
  const queries: string[] = [];

  if (projects.length) {
    const p = base();
    projects.forEach((id) => p.append("project", id));
    queries.push(p.toString());
  }
  if (langs.length) {
    const p = base();
    p.set("status", "likely_unclaimed");
    langs.forEach((l) => p.append("tech", l));
    queries.push(p.toString());
    if (ctx.isNewContributor) {
      const b = base();
      b.set("beginnerOnly", "1");
      langs.forEach((l) => b.append("tech", l));
      queries.push(b.toString());
    }
  }
  if (!langs.length) {
    const p = base();
    p.set("status", "likely_unclaimed");
    if (ctx.isNewContributor) p.set("beginnerOnly", "1");
    queries.push(p.toString());
  }
  return queries.slice(0, 3);
}
