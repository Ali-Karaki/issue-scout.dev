import type { NormalizedIssue } from "./types";
import { applyFiltersAndSort, INITIAL_FILTERS } from "./filters";

/**
 * Weekly digest: an Atom feed of likely-unclaimed issues created or updated in
 * the last 7 days. Delivered through feed readers or RSS-to-email services, so
 * there is no email infrastructure here; everything is pure and testable.
 */

export const DIGEST_WINDOW_DAYS = 7;
export const DIGEST_WINDOW_MS = DIGEST_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const DEFAULT_DIGEST_LIMIT = 30;
export const MAX_DIGEST_LIMIT = 100;
export const DIGEST_PATH = "/api/digest";

const MAX_LIST_VALUES = 20;
const MAX_VALUE_LENGTH = 64;
const MAX_ENTRY_LABELS = 10;

export interface DigestParams {
  projects: string[];
  tech: string[];
  beginner: boolean;
  limit: number;
}

export type ParseDigestResult =
  | { ok: true; params: DigestParams }
  | { ok: false; error: string };

/** Accept both `?project=a,b` and `?project=a&project=b`; trim, dedupe, drop empties. */
function readList(searchParams: URLSearchParams, key: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of searchParams.getAll(key)) {
    for (const part of raw.split(",")) {
      const v = part.trim();
      if (!v) continue;
      const k = v.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(v);
    }
  }
  return out;
}

export function parseDigestParams(
  searchParams: URLSearchParams,
  validProjectIds: readonly string[]
): ParseDigestResult {
  const projects = readList(searchParams, "project");
  if (projects.length > MAX_LIST_VALUES) {
    return { ok: false, error: "Too many projects" };
  }
  const valid = new Set(validProjectIds);
  for (const p of projects) {
    if (!valid.has(p)) return { ok: false, error: "Invalid project" };
  }

  const tech = readList(searchParams, "tech");
  if (tech.length > MAX_LIST_VALUES) {
    return { ok: false, error: "Too many tech values" };
  }
  if (tech.some((t) => t.length > MAX_VALUE_LENGTH)) {
    return { ok: false, error: "Invalid tech" };
  }

  const b = (searchParams.get("beginner") ?? "").toLowerCase();
  const beginner = b === "1" || b === "true";

  const rawLimit = parseInt(searchParams.get("limit") ?? "", 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_DIGEST_LIMIT, Math.max(1, rawLimit))
    : DEFAULT_DIGEST_LIMIT;

  return { ok: true, params: { projects, tech, beginner, limit } };
}

function toTime(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Newest of createdAt/updatedAt, or null when neither parses. */
function lastActivity(issue: NormalizedIssue): number | null {
  const c = toTime(issue.createdAt);
  const u = toTime(issue.updatedAt);
  if (c === null) return u;
  if (u === null) return c;
  return Math.max(c, u);
}

function isUsableIssue(issue: unknown): issue is NormalizedIssue {
  if (!issue || typeof issue !== "object") return false;
  const i = issue as Partial<NormalizedIssue>;
  return (
    typeof i.id === "string" &&
    typeof i.url === "string" &&
    typeof i.repo === "string" &&
    typeof i.project === "string" &&
    Array.isArray(i.labels)
  );
}

/**
 * Pick the top `limit` likely-unclaimed issues active (created or updated)
 * within the last 7 days, matching the project / tech / beginner filters.
 * Ordering reuses the site's "best match" ranking.
 */
export function selectDigestIssues(
  issues: readonly unknown[],
  params: DigestParams,
  now: number
): NormalizedIssue[] {
  const since = now - DIGEST_WINDOW_MS;
  const recent = issues.filter((raw): raw is NormalizedIssue => {
    if (!isUsableIssue(raw)) return false;
    const t = lastActivity(raw);
    return t !== null && t >= since;
  });
  const filtered = applyFiltersAndSort(recent, {
    ...INITIAL_FILTERS,
    project: params.projects,
    tech: params.tech,
    beginnerOnly: params.beginner,
    status: "likely_unclaimed",
  });
  return filtered.slice(0, Math.max(0, params.limit));
}

/** Canonical query string (sorted values) for the feed's own URL. */
export function buildDigestQuery(filters: {
  projects?: readonly string[];
  tech?: readonly string[];
  beginner?: boolean;
}): string {
  const params = new URLSearchParams();
  const projects = [...new Set((filters.projects ?? []).filter(Boolean))].sort();
  const tech = [...new Set((filters.tech ?? []).filter(Boolean))].sort();
  if (projects.length) params.set("project", projects.join(","));
  if (tech.length) params.set("tech", tech.join(","));
  if (filters.beginner) params.set("beginner", "1");
  return params.toString();
}

/** Relative digest feed path for the given filters (for links in the UI). */
export function buildDigestPath(filters: {
  projects?: readonly string[];
  tech?: readonly string[];
  beginner?: boolean;
}): string {
  const qs = buildDigestQuery(filters);
  return qs ? `${DIGEST_PATH}?${qs}` : DIGEST_PATH;
}

// Characters allowed by XML 1.0; everything else (control chars, lone
// surrogates, U+FFFE/U+FFFF) would make the feed unparseable.
const INVALID_XML_CHARS =
  /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu;

export function escapeXml(value: unknown): string {
  const s = value == null ? "" : String(value);
  return s
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isoOr(value: unknown, fallback: number): string {
  const t = toTime(value);
  return new Date(t ?? fallback).toISOString();
}

/** Only emit http(s) links; anything else falls back to the given URL. */
function safeHref(url: unknown, fallback: string): string {
  if (typeof url !== "string") return fallback;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}

export interface BuildFeedOptions {
  issues: readonly NormalizedIssue[];
  params: Pick<DigestParams, "projects" | "tech" | "beginner">;
  now: number;
  siteUrl: string;
  /** Map project id to display name for the feed title. */
  projectNames?: Readonly<Record<string, string>>;
}

function feedTitle(opts: BuildFeedOptions): string {
  const parts = ["IssueScout weekly digest"];
  const { projects, tech, beginner } = opts.params;
  if (projects.length) {
    parts.push(projects.map((p) => opts.projectNames?.[p] ?? p).join(", "));
  }
  if (tech.length) parts.push(tech.join(", "));
  if (beginner) parts.push("beginner-friendly");
  return parts.join(" · ");
}

function alternatePageUrl(siteUrl: string, opts: BuildFeedOptions): string {
  const { projects, tech, beginner } = opts.params;
  const qs = new URLSearchParams();
  const single = projects.length === 1 ? projects[0]! : null;
  if (!single) for (const p of projects) qs.append("project", p);
  for (const t of tech) qs.append("tech", t);
  qs.set("status", "likely_unclaimed");
  if (beginner) qs.set("beginnerOnly", "1");
  const path = single ? `/project/${encodeURIComponent(single)}` : "/issues";
  return `${siteUrl}${path}?${qs.toString()}`;
}

function entrySummary(issue: NormalizedIssue): string {
  const bits: string[] = [`${issue.repo} #${issue.number}`];
  if (issue.isBeginnerFriendly) bits.push("beginner-friendly");
  const langs = Array.isArray(issue.languages) ? issue.languages : [];
  if (langs.length) bits.push(langs.join(", "));
  if (typeof issue.comments === "number") {
    bits.push(`${issue.comments} comment${issue.comments === 1 ? "" : "s"}`);
  }
  let text = bits.join(" · ");
  if (issue.explanation) text += `. ${issue.explanation}`;
  return text;
}

/** Build a valid Atom 1.0 document. Empty issue lists produce a feed with no entries. */
export function buildAtomFeed(opts: BuildFeedOptions): string {
  const siteUrl = opts.siteUrl.replace(/\/+$/, "");
  const qs = buildDigestQuery(opts.params);
  const selfUrl = `${siteUrl}${DIGEST_PATH}${qs ? `?${qs}` : ""}`;
  const newest = opts.issues.reduce<number | null>((max, i) => {
    const t = toTime(i.updatedAt);
    return t !== null && (max === null || t > max) ? t : max;
  }, null);
  const feedUpdated = new Date(newest ?? opts.now).toISOString();

  const lines: string[] = [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<feed xmlns="http://www.w3.org/2005/Atom">`,
    `  <id>${escapeXml(selfUrl)}</id>`,
    `  <title>${escapeXml(feedTitle(opts))}</title>`,
    `  <subtitle>Likely-unclaimed open issues created or updated in the last ${DIGEST_WINDOW_DAYS} days.</subtitle>`,
    `  <updated>${feedUpdated}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(selfUrl)}"/>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(alternatePageUrl(siteUrl, opts))}"/>`,
    `  <author><name>IssueScout</name><uri>${escapeXml(siteUrl)}</uri></author>`,
    `  <generator uri="${escapeXml(siteUrl)}">IssueScout</generator>`,
  ];

  for (const issue of opts.issues) {
    const href = safeHref(issue.url, `${siteUrl}/issues`);
    const title = `${issue.title ?? ""}`.trim() || `${issue.repo} #${issue.number}`;
    lines.push(
      `  <entry>`,
      `    <id>${escapeXml(href)}</id>`,
      `    <title type="text">${escapeXml(`${title} (${issue.repo}#${issue.number})`)}</title>`,
      `    <link rel="alternate" type="text/html" href="${escapeXml(href)}"/>`,
      `    <updated>${isoOr(issue.updatedAt, toTime(issue.createdAt) ?? opts.now)}</updated>`,
      `    <published>${isoOr(issue.createdAt, toTime(issue.updatedAt) ?? opts.now)}</published>`,
      `    <summary type="text">${escapeXml(entrySummary(issue))}</summary>`
    );
    for (const label of issue.labels.slice(0, MAX_ENTRY_LABELS)) {
      if (typeof label === "string" && label.trim()) {
        lines.push(`    <category term="${escapeXml(label)}"/>`);
      }
    }
    lines.push(`  </entry>`);
  }

  lines.push(`</feed>`);
  return lines.join("\n") + "\n";
}
