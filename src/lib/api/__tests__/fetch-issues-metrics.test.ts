import { vi, describe, it, expect, beforeEach } from "vitest";
import { refreshProjectsBatch } from "../fetch-issues";
import { PROJECTS } from "../../projects.config";

const mockGetIssuesForRepos = vi.fn();
const mockKvGet = vi.fn();
const mockKvSet = vi.fn();
const mockRefreshMetrics = vi.fn();
const mockRebuildLeaderboard = vi.fn();

vi.mock("../../kv", () => ({
  hasKv: () => true,
  kvGet: (key: string) => mockKvGet(key),
  kvSet: (key: string, value: unknown, ttl: number) => mockKvSet(key, value, ttl),
  kvSetNx: async () => true,
  kvDel: async () => true,
  kvMGet: async (keys: string[]) => Promise.all(keys.map((k) => mockKvGet(k))),
  kvListGet: async () => [],
  kvListSet: async () => true,
}));

vi.mock("../../github", () => ({
  getIssuesForRepos: (...args: unknown[]) => mockGetIssuesForRepos(...args),
}));

vi.mock("../../metrics/store", () => ({
  refreshMetricsForProjects: (...args: unknown[]) => mockRefreshMetrics(...args),
  rebuildLeaderboard: () => mockRebuildLeaderboard(),
}));

function indexAt(i: number) {
  mockKvGet.mockImplementation(async (key: string) => {
    if (key === "cron:refresh:index") return i;
    if (key.startsWith("issues:")) {
      return {
        issues: [],
        summary: { total: 0, likelyUnclaimed: 0, beginnerFriendly: 0, stale: 0, reposCovered: 0, failedRepos: [] },
      };
    }
    return null;
  });
}

describe("refreshProjectsBatch metrics integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockKvSet.mockResolvedValue(true);
    mockGetIssuesForRepos.mockResolvedValue({ raw: [], failedRepos: [] });
    mockRefreshMetrics.mockResolvedValue({ fetched: [], skippedFresh: [], deferred: [], failed: [] });
    mockRebuildLeaderboard.mockResolvedValue(null);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("refreshes metrics only for projects whose issues refresh succeeded", async () => {
    indexAt(0);
    mockGetIssuesForRepos.mockImplementation(async (_repos: string[], projectId: string) => {
      if (projectId === PROJECTS[2]!.id) throw new Error("boom");
      return { raw: [], failedRepos: [] };
    });

    const result = await refreshProjectsBatch("tok");

    expect(mockRefreshMetrics).toHaveBeenCalledTimes(1);
    const [projects, token] = mockRefreshMetrics.mock.calls[0]!;
    const ids = (projects as { id: string }[]).map((p) => p.id);
    expect(token).toBe("tok");
    expect(ids).not.toContain(PROJECTS[2]!.id);
    expect(ids).toHaveLength(result.projects.filter((p) => p.ok).length);
    expect(mockRebuildLeaderboard).not.toHaveBeenCalled();
  });

  it("a throwing metrics refresh does not fail the issues refresh", async () => {
    indexAt(0);
    mockRefreshMetrics.mockRejectedValue(new Error("metrics exploded"));

    const result = await refreshProjectsBatch("tok");

    expect(result.ok).toBe(true);
    expect(result.projects.every((p) => p.ok)).toBe(true);
    expect(mockKvSet).toHaveBeenCalledWith("cron:refresh:index", expect.any(Number), expect.any(Number));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("metrics exploded"));
  });

  it("rebuilds the leaderboard when the cycle completes, and survives its failure", async () => {
    indexAt(PROJECTS.length - 3);
    mockRebuildLeaderboard.mockRejectedValue(new Error("rebuild failed"));

    const result = await refreshProjectsBatch("tok");

    expect(result.cycleComplete).toBe(true);
    expect(result.ok).toBe(true);
    expect(mockRebuildLeaderboard).toHaveBeenCalledTimes(1);
    expect(mockKvSet).toHaveBeenCalledWith("issues:pool", expect.any(Object), expect.any(Number));
  });
});
