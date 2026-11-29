import { vi, describe, it, expect, beforeEach } from "vitest";
import {
  __resetMetricsCacheForTesting,
  getLeaderboard,
  getProjectLeaderboard,
  getProjectRepoMetrics,
  isFresh,
  LEADERBOARD_KEY,
  LEADERBOARD_SELF_HEAL_TTL_SECONDS,
  METRICS_TTL_SECONDS,
  rebuildLeaderboard,
  refreshMetricsForProjects,
} from "../store";
import { PROJECTS } from "../../projects.config";
import type { RepoMetrics } from "../types";

const mockHasKv = vi.fn();
const mockKvGet = vi.fn();
const mockKvSet = vi.fn();
const mockKvMGet = vi.fn();
const mockFetchRepoMetrics = vi.fn();

vi.mock("../../kv", () => ({
  hasKv: () => mockHasKv(),
  kvGet: (key: string) => mockKvGet(key),
  kvSet: (key: string, value: unknown, ttl: number) => mockKvSet(key, value, ttl),
  kvMGet: (keys: string[]) => mockKvMGet(keys),
}));

vi.mock("../collect", () => ({
  fetchRepoMetrics: (...args: unknown[]) => mockFetchRepoMetrics(...args),
}));

const NOW = new Date("2026-03-01T12:00:00Z");

function metrics(repo: string, fetchedAt: string, logins: string[] = ["alice"]): RepoMetrics {
  return {
    version: 1,
    repo,
    project: "p",
    fetchedAt,
    pulls: {
      closed: 2,
      merged: 1,
      mergeRate: 0.5,
      timeToMerge: { count: 1, medianHours: 2, p75Hours: 2 },
      window: null,
      botsExcluded: 0,
    },
    issues: { closed: 0, timeToClose: { count: 0, medianHours: null, p75Hours: null }, window: null, botsExcluded: 0 },
    authors: logins.map((login) => ({ login, mergedPrs: 1, mergeHours: [2], issuesResolved: 1 })),
  };
}

/** KV store backed by a Map, so MGET/GET/SET behave consistently. */
function useFakeKv(initial: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(initial));
  mockKvMGet.mockImplementation(async (keys: string[]) => keys.map((k) => store.get(k) ?? null));
  mockKvGet.mockImplementation(async (k: string) => store.get(k) ?? null);
  mockKvSet.mockImplementation(async (k: string, v: unknown) => {
    store.set(k, v);
    return true;
  });
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetMetricsCacheForTesting();
  mockHasKv.mockReturnValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("isFresh", () => {
  it("is fresh within 24h, stale after, and stale for missing/invalid/future dates", () => {
    expect(isFresh(metrics("a/b", "2026-03-01T00:00:00Z"), NOW)).toBe(true);
    expect(isFresh(metrics("a/b", "2026-02-28T12:00:00Z"), NOW)).toBe(false);
    expect(isFresh(metrics("a/b", "2026-02-28T12:00:01Z"), NOW)).toBe(true);
    expect(isFresh(metrics("a/b", "garbage"), NOW)).toBe(false);
    expect(isFresh(metrics("a/b", "2026-03-02T00:00:00Z"), NOW)).toBe(false);
    expect(isFresh(null, NOW)).toBe(false);
  });
});

describe("refreshMetricsForProjects", () => {
  it("skips repos fetched in the last 24h and fetches stale or missing ones", async () => {
    const store = useFakeKv({
      "metrics:a/fresh": metrics("a/fresh", "2026-03-01T06:00:00Z"),
      "metrics:a/stale": metrics("a/stale", "2026-02-27T00:00:00Z"),
    });
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => metrics(repo, NOW.toISOString()));

    const result = await refreshMetricsForProjects(
      [{ id: "p1", repos: ["a/fresh", "a/stale"] }, { id: "p2", repos: ["a/missing", "a/fresh"] }],
      "tok",
      { now: NOW }
    );

    expect(result.skippedFresh).toEqual(["a/fresh"]);
    expect(result.fetched.sort()).toEqual(["a/missing", "a/stale"]);
    expect(result.failed).toEqual([]);
    expect(mockFetchRepoMetrics).toHaveBeenCalledTimes(2);
    expect(mockFetchRepoMetrics).toHaveBeenCalledWith("a/missing", "p2", "tok", NOW);
    expect(mockKvMGet).toHaveBeenCalledTimes(1);
    expect(mockKvSet).toHaveBeenCalledWith("metrics:a/stale", expect.any(Object), METRICS_TTL_SECONDS);
    expect((store.get("metrics:a/stale") as RepoMetrics).fetchedAt).toBe(NOW.toISOString());
  });

  it("isolates per-repo failures and keeps previous data", async () => {
    const old = metrics("a/bad", "2026-01-01T00:00:00Z");
    const store = useFakeKv({ "metrics:a/bad": old });
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => {
      if (repo === "a/bad") throw new Error("GitHub API error 500");
      return metrics(repo, NOW.toISOString());
    });

    const result = await refreshMetricsForProjects(
      [{ id: "p", repos: ["a/bad", "a/good"] }],
      "tok",
      { now: NOW }
    );

    expect(result.fetched).toEqual(["a/good"]);
    expect(result.failed).toEqual([{ repo: "a/bad", error: "GitHub API error 500" }]);
    expect(store.get("metrics:a/bad")).toBe(old);
  });

  it("reports KV write failures as failed", async () => {
    useFakeKv();
    mockKvSet.mockResolvedValue(false);
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => metrics(repo, NOW.toISOString()));
    const result = await refreshMetricsForProjects([{ id: "p", repos: ["a/x"] }], "tok", { now: NOW });
    expect(result.failed).toEqual([{ repo: "a/x", error: "KV write failed" }]);
  });

  it("defers repos past the per-run cap", async () => {
    useFakeKv();
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => metrics(repo, NOW.toISOString()));
    const result = await refreshMetricsForProjects(
      [{ id: "p", repos: ["a/1", "a/2", "a/3"] }],
      "tok",
      { now: NOW, maxRepos: 2 }
    );
    expect(result.fetched).toHaveLength(2);
    expect(result.deferred).toEqual(["a/3"]);
  });

  it("defers remaining repos once the time budget is spent", async () => {
    useFakeKv();
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => metrics(repo, NOW.toISOString()));
    const result = await refreshMetricsForProjects(
      [{ id: "p", repos: ["a/1", "a/2"] }],
      "tok",
      { now: NOW, timeBudgetMs: -1, concurrency: 1 }
    );
    expect(result.fetched).toEqual([]);
    expect(result.deferred).toEqual(["a/1", "a/2"]);
    expect(mockFetchRepoMetrics).not.toHaveBeenCalled();
  });

  it("treats an MGET failure as all-stale (still bounded by the cap)", async () => {
    useFakeKv();
    mockKvMGet.mockResolvedValue(null);
    mockFetchRepoMetrics.mockImplementation(async (repo: string) => metrics(repo, NOW.toISOString()));
    const result = await refreshMetricsForProjects([{ id: "p", repos: ["a/1"] }], "tok", { now: NOW });
    expect(result.fetched).toEqual(["a/1"]);
  });

  it("does nothing without KV or repos", async () => {
    mockHasKv.mockReturnValue(false);
    const r1 = await refreshMetricsForProjects([{ id: "p", repos: ["a/1"] }], "tok");
    mockHasKv.mockReturnValue(true);
    const r2 = await refreshMetricsForProjects([], "tok");
    for (const r of [r1, r2]) {
      expect(r).toEqual({ fetched: [], skippedFresh: [], deferred: [], failed: [] });
    }
    expect(mockFetchRepoMetrics).not.toHaveBeenCalled();
    expect(mockKvMGet).not.toHaveBeenCalled();
  });
});

describe("rebuildLeaderboard", () => {
  it("reads all tracked repos in chunked MGETs and writes the leaderboard key", async () => {
    const repo0 = PROJECTS[0]!.repos[0]!;
    useFakeKv({ [`metrics:${repo0}`]: metrics(repo0, NOW.toISOString(), ["alice", "bob"]) });

    const data = await rebuildLeaderboard(NOW);

    const totalRepos = new Set(PROJECTS.flatMap((p) => p.repos)).size;
    expect(mockKvMGet).toHaveBeenCalledTimes(Math.ceil(totalRepos / 50));
    for (const call of mockKvMGet.mock.calls) expect((call[0] as string[]).length).toBeLessThanOrEqual(50);
    expect(data?.reposCovered).toBe(1);
    expect(data?.entries.map((e) => e.login).sort()).toEqual(["alice", "bob"]);
    expect(data?.entries[0]!.topProjects[0]!.id).toBe(PROJECTS[0]!.id);
    expect(mockKvSet).toHaveBeenCalledWith(LEADERBOARD_KEY, data, expect.any(Number));
  });

  it("does not write when nothing is collected", async () => {
    useFakeKv();
    expect(await rebuildLeaderboard(NOW)).toBeNull();
    expect(mockKvSet).not.toHaveBeenCalled();
  });
});

describe("getLeaderboard", () => {
  it("returns the stored key with a single read and caches in memory", async () => {
    const stored = { generatedAt: NOW.toISOString(), reposCovered: 1, totalContributors: 0, window: null, entries: [] };
    useFakeKv({ [LEADERBOARD_KEY]: stored });

    expect(await getLeaderboard()).toEqual(stored);
    expect(await getLeaderboard()).toEqual(stored);
    expect(mockKvGet).toHaveBeenCalledTimes(1);
    expect(mockKvMGet).not.toHaveBeenCalled();
  });

  it("self-heals from per-repo metrics with a short TTL when the key is missing", async () => {
    const repo0 = PROJECTS[0]!.repos[0]!;
    useFakeKv({ [`metrics:${repo0}`]: metrics(repo0, NOW.toISOString()) });

    const data = await getLeaderboard();
    expect(data?.entries[0]!.login).toBe("alice");
    expect(mockKvSet).toHaveBeenCalledWith(LEADERBOARD_KEY, data, LEADERBOARD_SELF_HEAL_TTL_SECONDS);
  });

  it("returns null when nothing is collected, and null without KV", async () => {
    useFakeKv();
    expect(await getLeaderboard()).toBeNull();
    __resetMetricsCacheForTesting();
    mockHasKv.mockReturnValue(false);
    expect(await getLeaderboard()).toBeNull();
  });
});

describe("project reads", () => {
  it("getProjectRepoMetrics strips authors and marks missing repos", async () => {
    const proj = PROJECTS[0]!;
    useFakeKv({ [`metrics:${proj.repos[0]}`]: metrics(proj.repos[0]!, NOW.toISOString(), ["a", "b"]) });
    const repos = await getProjectRepoMetrics(proj.id);
    expect(repos).toHaveLength(proj.repos.length);
    expect(repos![0]!.metrics).not.toHaveProperty("authors");
    expect(repos![0]!.metrics!.contributors).toBe(2);
    expect(mockKvMGet).toHaveBeenCalledTimes(1);
  });

  it("getProjectRepoMetrics returns null metrics for malformed values", async () => {
    const proj = PROJECTS[0]!;
    useFakeKv({ [`metrics:${proj.repos[0]}`]: { junk: true } });
    const repos = await getProjectRepoMetrics(proj.id);
    expect(repos![0]!.metrics).toBeNull();
  });

  it("getProjectLeaderboard builds from the project's repos only", async () => {
    const proj = PROJECTS[1]!;
    useFakeKv({ [`metrics:${proj.repos[0]}`]: metrics(proj.repos[0]!, NOW.toISOString(), ["zed"]) });
    const data = await getProjectLeaderboard(proj.id);
    expect(data?.entries.map((e) => e.login)).toEqual(["zed"]);
    expect(data?.entries[0]!.topProjects).toEqual([{ id: proj.id, mergedPrs: 1 }]);
  });

  it("unknown project returns null", async () => {
    useFakeKv();
    expect(await getProjectLeaderboard("nope")).toBeNull();
    expect(await getProjectRepoMetrics("nope")).toBeNull();
  });
});
