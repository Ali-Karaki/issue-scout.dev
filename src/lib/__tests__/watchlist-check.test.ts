import { describe, it, expect, vi } from "vitest";
import type { NormalizedIssue } from "../types";
import { itemFromIssue, type WatchedIssue } from "../watchlist";
import {
  PAGE_LIMIT,
  RateLimitedError,
  buildProjectUrl,
  checkProject,
  checkWatchlist,
  planCheck,
} from "../watchlist-check";

function issue(project: string, repo: string, n: number, over: Partial<NormalizedIssue> = {}): NormalizedIssue {
  return {
    id: `${repo}#${n}`,
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/${repo}/issues/${n}`,
    repo,
    project,
    labels: [],
    languages: [],
    state: "open",
    comments: 0,
    updatedAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
    ...over,
  };
}

const known = new Set(["p1", "p2", "p3"]);

function watched(i: NormalizedIssue, lastCheckedAt?: string): WatchedIssue {
  const w = itemFromIssue(i, "2026-01-01T00:00:00Z");
  if (lastCheckedAt) w.lastCheckedAt = lastCheckedAt;
  return w;
}

/** Fake API: serves `data[project]` filtered by repo params, paginated. */
function fakeApi(data: Record<string, NormalizedIssue[]>) {
  return vi.fn(async (url: string) => {
    const u = new URL(url, "http://x");
    const project = decodeURIComponent(u.pathname.split("/").pop()!);
    const repos = u.searchParams.getAll("repo");
    const page = Number(u.searchParams.get("page"));
    const limit = Number(u.searchParams.get("limit"));
    const all = (data[project] ?? []).filter((i) => !repos.length || repos.includes(i.repo));
    const slice = all.slice((page - 1) * limit, page * limit);
    return { issues: slice, pagination: { page, limit, total: all.length, hasMore: page * limit < all.length } };
  });
}

describe("planCheck", () => {
  it("groups by project, skips unknown projects, orders oldest-checked first, caps", () => {
    const items = [
      watched(issue("p1", "a/x", 1), "2026-01-05T00:00:00Z"),
      watched(issue("p1", "a/y", 2), "2026-01-05T00:00:00Z"),
      watched(issue("p2", "b/x", 3)),
      watched(issue("gone-project", "c/x", 4)),
      watched(issue("p3", "c/z", 5), "2026-01-02T00:00:00Z"),
    ];
    const plans = planCheck(items, 10, known);
    expect(plans.map((p) => p.project)).toEqual(["p2", "p3", "p1"]);
    expect(plans[2].repos).toEqual(["a/x", "a/y"]);
    expect(planCheck(items, 1, known).map((p) => p.project)).toEqual(["p2"]);
    expect(planCheck([], 10, known)).toEqual([]);
  });

  it("builds bounded, encoded URLs", () => {
    const url = buildProjectUrl({ project: "p 1", repos: ["a/x"], ids: new Set() }, 2);
    expect(url).toBe(`/api/issues/p%201?page=2&limit=${PAGE_LIMIT}&sort=recently_updated&repo=a%2Fx`);
  });
});

describe("checkProject", () => {
  it("finds issues across pages and marks missing ones gone once the list is exhausted", async () => {
    const live = Array.from({ length: 150 }, (_, k) => issue("p1", "a/x", k + 1));
    const fetchJson = fakeApi({ p1: live });
    const [plan] = planCheck([watched(issue("p1", "a/x", 120)), watched(issue("p1", "a/x", 999))], 10, known);
    const res = await checkProject(plan, fetchJson);
    expect(res.get("a/x#120")?.kind).toBe("found");
    expect(res.get("a/x#999")?.kind).toBe("gone");
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it("stops early when all ids are found", async () => {
    const live = Array.from({ length: 250 }, (_, k) => issue("p1", "a/x", k + 1));
    const fetchJson = fakeApi({ p1: live });
    const [plan] = planCheck([watched(issue("p1", "a/x", 5))], 10, known);
    const res = await checkProject(plan, fetchJson);
    expect(res.get("a/x#5")?.kind).toBe("found");
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it("does not guess 'gone' when the page cap is hit first", async () => {
    const live = Array.from({ length: 500 }, (_, k) => issue("p1", "a/x", k + 1));
    const fetchJson = fakeApi({ p1: live });
    const [plan] = planCheck([watched(issue("p1", "a/x", 480))], 10, known);
    const res = await checkProject(plan, fetchJson, 3);
    expect(res.size).toBe(0);
    expect(fetchJson).toHaveBeenCalledTimes(3);
  });

  it("handles an empty project as all gone", async () => {
    const [plan] = planCheck([watched(issue("p1", "a/x", 1))], 10, known);
    const res = await checkProject(plan, fakeApi({ p1: [] }));
    expect(res.get("a/x#1")?.kind).toBe("gone");
  });

  it("leaves items unchecked on a malformed response", async () => {
    const [plan] = planCheck([watched(issue("p1", "a/x", 1))], 10, known);
    for (const body of [null, {}, { issues: "x" }, "oops"]) {
      const res = await checkProject(plan, async () => body);
      expect(res.size).toBe(0);
    }
  });

  it("skips malformed issue entries but keeps valid ones", async () => {
    const [plan] = planCheck([watched(issue("p1", "a/x", 1))], 10, known);
    const res = await checkProject(plan, async () => ({
      issues: [null, 3, { id: 5 }, issue("p1", "a/x", 1)],
      pagination: { hasMore: false },
    }));
    expect(res.get("a/x#1")?.kind).toBe("found");
  });
});

describe("checkWatchlist", () => {
  it("collects results and counts failed projects", async () => {
    const items = [watched(issue("p1", "a/x", 1)), watched(issue("p2", "b/x", 2))];
    const fetchJson = vi.fn(async (url: string) => {
      if (url.includes("/p2?")) throw new Error("API error 500");
      return { issues: [issue("p1", "a/x", 1, { comments: 3 })], pagination: { hasMore: false } };
    });
    const out = await checkWatchlist(items, fetchJson, { knownProjects: known });
    expect(out.checkedProjects).toBe(1);
    expect(out.failedProjects).toBe(1);
    expect(out.rateLimited).toBe(false);
    expect(out.results.get("a/x#1")).toMatchObject({ kind: "found" });
    expect(out.results.has("b/x#2")).toBe(false);
  });

  it("stops scheduling more projects after a 429", async () => {
    const items = ["p1", "p2", "p3"].map((p, k) => watched(issue(p, `${p}/r`, k + 1)));
    const fetchJson = vi.fn(async () => {
      throw new RateLimitedError();
    });
    const out = await checkWatchlist(items, fetchJson, { knownProjects: known, concurrency: 1 });
    expect(out.rateLimited).toBe(true);
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it("makes no requests for an empty watchlist", async () => {
    const fetchJson = vi.fn();
    const out = await checkWatchlist([], fetchJson, { knownProjects: known });
    expect(fetchJson).not.toHaveBeenCalled();
    expect(out.results.size).toBe(0);
  });

  it("bounds total requests by projects x pages", async () => {
    const items = ["p1", "p2", "p3"].map((p, k) => watched(issue(p, `${p}/r`, 1000 + k)));
    const big = Array.from({ length: 1000 }, (_, k) => k + 1);
    const data = Object.fromEntries(["p1", "p2", "p3"].map((p) => [p, big.map((n) => issue(p, `${p}/r`, n))]));
    const fetchJson = fakeApi(data);
    await checkWatchlist(items, fetchJson, { knownProjects: known, maxProjects: 2, maxPages: 2 });
    expect(fetchJson).toHaveBeenCalledTimes(4);
  });
});
