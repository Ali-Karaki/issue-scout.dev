import { describe, it, expect, vi, beforeEach } from "vitest";
import type { IssuesResponse } from "../fetch-issues";
import type { NormalizedIssue } from "@/lib/types";

const entries = new Map<string, { value: unknown; tags: string[] }>();
vi.mock("next/cache", () => ({
  unstable_cache:
    (cb: () => Promise<unknown>, keyParts: string[], opts: { tags: string[] }) =>
    async () => {
      const key = keyParts.join("|");
      const hit = entries.get(key);
      if (hit) return hit.value;
      const value = await cb();
      entries.set(key, { value, tags: opts.tags });
      return value;
    },
}));

const mockGetCachedIssues = vi.fn();
const mockGetProjectSummary = vi.fn();
vi.mock("../fetch-issues", () => ({
  getCachedIssues: (p: string | null) => mockGetCachedIssues(p),
  // All-issues route: one project id, or null for the pool (2+ projects is the same call shape).
  getCachedIssuesForProjects: (ids: string[]) =>
    mockGetCachedIssues(ids.length === 1 ? ids[0] : null),
  getProjectSummary: () => mockGetProjectSummary(),
}));

import {
  buildIssuesPage,
  getIssuesPage,
  issuesPageFilters,
  issuesSource,
  latestUpdatePerProject,
  parseLimit,
  parsePage,
  projectPageFilters,
  toSearchParams,
  ISSUES_PAGE_LIMIT,
} from "../issues-page";
import { INITIAL_FILTERS } from "@/lib/filters";
import { PROJECTS } from "@/lib/projects.config";
import { DEFAULT_LIMIT } from "@/hooks/use-issues-fetch";

const P1 = PROJECTS[0]!.id;
const P2 = PROJECTS[1]!.id;

function issue(i: number, overrides: Partial<NormalizedIssue> = {}): NormalizedIssue {
  return {
    id: `o/r#${i}`,
    number: i,
    title: `Issue ${i}`,
    url: `https://github.com/o/r/issues/${i}`,
    repo: "o/r",
    project: P1,
    labels: [],
    languages: [],
    state: "open",
    comments: i,
    updatedAt: new Date(Date.UTC(2026, 0, i)).toISOString(),
    createdAt: new Date(Date.UTC(2025, 0, 1)).toISOString(),
    isBeginnerFriendly: i % 2 === 0,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
    ...overrides,
  };
}

function dataset(n: number, project = P1): IssuesResponse {
  const issues = Array.from({ length: n }, (_, i) => issue(i + 1, { project }));
  return {
    issues,
    summary: {
      total: n,
      likelyUnclaimed: n,
      beginnerFriendly: issues.filter((i) => i.isBeginnerFriendly).length,
      stale: 0,
      reposCovered: 1,
      failedRepos: [],
    },
  };
}

const EMPTY: IssuesResponse = {
  issues: [],
  summary: { total: 0, likelyUnclaimed: 0, beginnerFriendly: 0, stale: 0, reposCovered: 0, failedRepos: [] },
};

describe("param helpers", () => {
  it("parses page and limit like the API", () => {
    expect(parsePage(null)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(parseLimit(null)).toBe(50);
    expect(parseLimit("500")).toBe(100);
    expect(parseLimit("0")).toBe(1);
  });

  it("uses the same page size as the client hook", () => {
    expect(ISSUES_PAGE_LIMIT).toBe(DEFAULT_LIMIT);
  });

  it("keeps repeated search params", () => {
    expect(toSearchParams({ tech: ["a", "b"], q: "x", skip: undefined }).toString()).toBe(
      "tech=a&tech=b&q=x"
    );
  });

  it("drops unknown projects from the all-issues filters", () => {
    const f = issuesPageFilters(new URLSearchParams(`project=${P1}&project=nope&status=stale`));
    expect(f.project).toEqual([P1]);
    expect(f.status).toBe("stale");
    expect(issuesPageFilters(new URLSearchParams())).toEqual(INITIAL_FILTERS);
  });

  it("pins the project on project pages, whatever the URL says", () => {
    const f = projectPageFilters(P1, new URLSearchParams(`project=${P2}&beginnerOnly=1`));
    expect(f.project).toEqual([P1]);
    expect(f.beginnerOnly).toBe(true);
    expect(projectPageFilters(P1, new URLSearchParams())).toEqual({ ...INITIAL_FILTERS, project: [P1] });
  });

  it("reads one project's key only when exactly one project is selected", () => {
    expect(issuesSource({ ...INITIAL_FILTERS, project: [P1] })).toBe(P1);
    expect(issuesSource({ ...INITIAL_FILTERS, project: [P1, P2] })).toBeNull();
    expect(issuesSource(INITIAL_FILTERS)).toBeNull();
  });
});

describe("buildIssuesPage", () => {
  it("paginates and reports filtered totals", () => {
    const res = buildIssuesPage(dataset(120), INITIAL_FILTERS, 3, 50);
    expect(res.issues).toHaveLength(20);
    expect(res.pagination).toEqual({ page: 3, limit: 50, total: 120, hasMore: false });
    expect(res.summary.total).toBe(120);
    const filtered = buildIssuesPage(dataset(10), { ...INITIAL_FILTERS, beginnerOnly: true }, 1, 50);
    expect(filtered.filteredSummary?.total).toBe(5);
    expect(filtered.pagination?.hasMore).toBe(false);
  });

  it("returns an empty page past the end", () => {
    const res = buildIssuesPage(dataset(3), INITIAL_FILTERS, 9, 50);
    expect(res.issues).toEqual([]);
    expect(res.pagination?.total).toBe(3);
  });
});

describe("getIssuesPage", () => {
  beforeEach(() => {
    entries.clear();
    mockGetCachedIssues.mockReset();
  });

  it("reads Upstash once per view and tags by source", async () => {
    mockGetCachedIssues.mockResolvedValue(dataset(60));
    const q = { source: null, filters: INITIAL_FILTERS, page: 1, limit: 50 };
    await getIssuesPage(q);
    const again = await getIssuesPage(q);
    expect(mockGetCachedIssues).toHaveBeenCalledTimes(1);
    expect(again?.issues).toHaveLength(50);
    expect([...entries.values()][0]!.tags).toEqual(["issues", "issues:aggregate"]);

    await getIssuesPage({ ...q, source: P1, filters: { ...INITIAL_FILTERS, project: [P1] } });
    expect([...entries.values()][1]!.tags).toEqual(["issues", `issues:project:${P1}`]);
  });

  it("uses distinct entries for different pages and filters", async () => {
    mockGetCachedIssues.mockResolvedValue(dataset(60));
    const base = { source: null, filters: INITIAL_FILTERS, page: 1, limit: 50 };
    await getIssuesPage(base);
    await getIssuesPage({ ...base, page: 2 });
    await getIssuesPage({ ...base, filters: { ...INITIAL_FILTERS, q: "x" } });
    await getIssuesPage({ ...base, source: P1, skipProjectFilter: true });
    expect(entries.size).toBe(4);
  });

  it("returns null on an Upstash miss without caching it", async () => {
    mockGetCachedIssues.mockResolvedValueOnce(null).mockResolvedValueOnce(dataset(2));
    const q = { source: P1, filters: INITIAL_FILTERS, page: 1, limit: 50 };
    expect(await getIssuesPage(q)).toBeNull();
    expect((await getIssuesPage(q))?.issues).toHaveLength(2);
  });

  it("does not cache an empty aggregate, but caches a project with no issues", async () => {
    mockGetCachedIssues.mockResolvedValue(EMPTY);
    const all = { source: null, filters: INITIAL_FILTERS, page: 1, limit: 50 };
    expect((await getIssuesPage(all))?.issues).toEqual([]);
    await getIssuesPage(all);
    expect(mockGetCachedIssues).toHaveBeenCalledTimes(2);

    mockGetCachedIssues.mockClear();
    const proj = { ...all, source: P1 };
    await getIssuesPage(proj);
    await getIssuesPage(proj);
    expect(mockGetCachedIssues).toHaveBeenCalledTimes(1);
  });

  it("skips the Upstash read when the guard refuses", async () => {
    mockGetCachedIssues.mockResolvedValue(dataset(2));
    const guard = vi.fn().mockResolvedValue(false);
    const q = { source: P1, filters: INITIAL_FILTERS, page: 1, limit: 50, beforeUpstashRead: guard };
    expect(await getIssuesPage(q)).toBeNull();
    expect(mockGetCachedIssues).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
  });
});

describe("latestUpdatePerProject", () => {
  it("keeps the newest updatedAt per project and skips bad dates", () => {
    const data = {
      ...dataset(0),
      issues: [
        issue(1, { project: P1, updatedAt: "2026-01-05T00:00:00Z" }),
        issue(2, { project: P1, updatedAt: "2026-02-01T00:00:00Z" }),
        issue(3, { project: P2, updatedAt: "not a date" }),
      ],
    };
    expect(latestUpdatePerProject(data)).toEqual({ [P1]: "2026-02-01T00:00:00.000Z" });
  });
});
