import { vi, describe, it, expect, beforeEach } from "vitest";
import { __resetIssuesStoreForTesting, encodeValue } from "../../issues-store";
import {
  getIssuesFromCache,
  getCachedIssues,
  getProjectSummary,
  getCachedIssuesForProjects,
  MAX_FULL_PROJECTS,
  refreshAllProjects,
  refreshProjectsBatch,
  type IssuesResponse,
} from "../fetch-issues";
import { PROJECTS } from "../../projects.config";
import type { RawIssueWithPrCount } from "../../github";

const mockGetIssuesForRepos = vi.fn();
const mockHasKv = vi.fn();
const mockKvGet = vi.fn();
const mockKvSet = vi.fn();
const mockKvSetNx = vi.fn();
const mockKvDel = vi.fn();

vi.mock("../../kv", () => ({
  hasKv: () => mockHasKv(),
  kvGet: (key: string) => mockKvGet(key),
  kvSet: (key: string, value: unknown, ttl: number) =>
    mockKvSet(key, value, ttl),
  kvSetNx: (key: string, value: unknown, ttl: number) =>
    mockKvSetNx(key, value, ttl),
  kvDel: (key: string) => mockKvDel(key),
  kvMGet: async (keys: string[]) => Promise.all(keys.map((k) => mockKvGet(k))),
  kvListGet: async (key: string) => {
    const v = await mockKvGet(key);
    return Array.isArray(v) ? v : [];
  },
  kvListSet: (key: string, value: string[], ttl?: number) =>
    mockKvSet(key, value, ttl ?? 604800),
}));

vi.mock("../../github", () => ({
  getIssuesForRepos: (...args: unknown[]) => mockGetIssuesForRepos(...args),
}));

function makeMockResponse(projectId: string): IssuesResponse {
  return {
    issues: [
      {
        id: "owner/repo#1",
        number: 1,
        title: "Test",
        url: "https://github.com/owner/repo/issues/1",
        repo: "owner/repo",
        project: projectId,
        labels: ["bug"],
        languages: [],
        state: "open",
        comments: 0,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        isBeginnerFriendly: false,
        matchedOpenPrs: 0,
        status: "likely_unclaimed",
        readiness: "high",
        isStale: false,
        explanation: "",
      },
    ],
    summary: {
      total: 1,
      likelyUnclaimed: 1,
      beginnerFriendly: 0,
      stale: 0,
      reposCovered: 1,
      failedRepos: [],
    },
  };
}

describe("getIssuesFromCache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
  });

  it("single project, KV configured, cache hit returns cached data", async () => {
    const cached = makeMockResponse("tanstack");
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(cached);

    const result = await getIssuesFromCache("tanstack");

    expect(result).toEqual(cached);
    expect(mockKvGet).toHaveBeenCalledWith("issues:tanstack");
    expect(mockGetIssuesForRepos).not.toHaveBeenCalled();
  });

  it("single project, KV configured, cache miss returns null", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(null);

    const result = await getIssuesFromCache("tanstack");

    expect(result).toBeNull();
    expect(mockKvGet).toHaveBeenCalledWith("issues:tanstack");
    expect(mockGetIssuesForRepos).not.toHaveBeenCalled();
  });

  it("single project, KV not configured, returns null", async () => {
    mockHasKv.mockReturnValue(false);

    const result = await getIssuesFromCache("tanstack");

    expect(result).toBeNull();
    expect(mockKvGet).not.toHaveBeenCalled();
  });

  it("single project decodes a compressed value", async () => {
    const cached = makeMockResponse("tanstack");
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(encodeValue(cached));

    const result = await getIssuesFromCache("tanstack");

    expect(result).toEqual(cached);
  });

  it("single project is served from memory on repeat reads", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(makeMockResponse("tanstack"));

    await getIssuesFromCache("tanstack");
    await getIssuesFromCache("tanstack");

    expect(mockKvGet).toHaveBeenCalledTimes(1);
  });

  it('"all" projects reads the pool and sums per-project summaries', async () => {
    const a = makeMockResponse(PROJECTS[0]!.id);
    const b = makeMockResponse(PROJECTS[1]!.id);
    b.summary = { ...b.summary, total: 40, likelyUnclaimed: 7 };
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation((key: string) =>
      Promise.resolve(
        key === "issues:pool"
          ? encodeValue({
              v: 1,
              updatedAt: "2026-01-01T00:00:00Z",
              projects: {
                [PROJECTS[0]!.id]: a,
                [PROJECTS[1]!.id]: b,
                "removed-project": a,
              },
            })
          : null
      )
    );

    const result = await getIssuesFromCache(null);

    expect(result!.issues).toHaveLength(2);
    expect(result!.summary.total).toBe(41);
    expect(result!.summary.likelyUnclaimed).toBe(8);
    expect(mockKvGet).not.toHaveBeenCalledWith(`issues:${PROJECTS[2]!.id}`);
  });

  it('"all" projects falls back to the legacy issues:all key while no pool exists', async () => {
    const legacy = makeMockResponse("tanstack");
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation((key: string) =>
      Promise.resolve(key === "issues:all" ? legacy : null)
    );

    const result = await getIssuesFromCache(null);

    expect(result).toEqual(legacy);
  });

  it('"all" projects never scans every project key on a miss', async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(null);

    const result = await getIssuesFromCache(null);

    expect(result).toBeNull();
    expect(mockKvGet).toHaveBeenCalledTimes(2); // issues:pool, issues:all
    expect(mockKvSet).not.toHaveBeenCalled();
  });
});

describe("getCachedIssuesForProjects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
    mockHasKv.mockReturnValue(true);
  });

  it("reads a small selection of projects in full", async () => {
    const ids = PROJECTS.slice(0, 3).map((p) => p.id);
    mockKvGet.mockImplementation((key: string) =>
      Promise.resolve(makeMockResponse(key.replace("issues:", "")))
    );

    const result = await getCachedIssuesForProjects(ids);

    expect(result!.issues.map((i) => i.project).sort()).toEqual([...ids].sort());
    expect(result!.summary.total).toBe(3);
    expect(mockKvGet).not.toHaveBeenCalledWith("issues:pool");
  });

  it("uses the pool for large selections", async () => {
    const ids = PROJECTS.slice(0, MAX_FULL_PROJECTS + 1).map((p) => p.id);
    mockKvGet.mockResolvedValue(null);

    await getCachedIssuesForProjects(ids);

    expect(mockKvGet).toHaveBeenCalledWith("issues:pool");
    expect(mockKvGet).not.toHaveBeenCalledWith(`issues:${ids[0]}`);
  });
});

describe("getProjectSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
  });

  it("returns cached summary when present", async () => {
    const summary = { tanstack: { total: 10, unclaimed: 3 } };
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(summary);

    const result = await getProjectSummary();

    expect(result).toEqual(summary);
    expect(mockKvGet).toHaveBeenCalledWith("issues:summary");
  });

  it("rebuilds summary from the pool when summary missing", async () => {
    mockHasKv.mockReturnValue(true);
    const projects = Object.fromEntries(
      PROJECTS.map((p) => [p.id, makeMockResponse(p.id)])
    );
    mockKvGet.mockImplementation((key: string) =>
      Promise.resolve(
        key === "issues:pool"
          ? encodeValue({ v: 1, updatedAt: "2026-01-01T00:00:00Z", projects })
          : null
      )
    );

    const result = await getProjectSummary();

    expect(result).not.toBeNull();
    expect(Object.keys(result!)).toHaveLength(PROJECTS.length);
    expect(mockKvSet).toHaveBeenCalledWith(
      "issues:summary",
      expect.any(Object),
      expect.any(Number)
    );
  });
});

describe("getCachedIssues", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
  });

  it("returns cached data when KV configured", async () => {
    const cached = makeMockResponse("tanstack");
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(cached);

    const result = await getCachedIssues("tanstack");

    expect(result).toEqual(cached);
    expect(mockKvGet).toHaveBeenCalledWith("issues:tanstack");
  });

  it("returns null when KV configured and cache miss", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(null);

    const result = await getCachedIssues("tanstack");

    expect(result).toBeNull();
  });

  it("falls back to getIssuesFromCache when KV not configured", async () => {
    mockHasKv.mockReturnValue(false);

    const result = await getCachedIssues("tanstack");

    expect(result).toBeNull();
    expect(mockKvGet).not.toHaveBeenCalled();
  });
});

describe("refreshAllProjects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
    mockGetIssuesForRepos.mockImplementation(
      async (_repos: string[], projectId: string) => {
        const raw: RawIssueWithPrCount = {
          issue: {
            number: 1,
            title: "Test",
            state: "open",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            html_url: "https://github.com/owner/repo/issues/1",
            comments: 0,
            labels: [{ name: "bug" }],
          },
          repo: "owner/repo",
          project: projectId,
          matchedOpenPrs: 0,
          languages: [],
        };
        return { raw: [raw], failedRepos: [] };
      }
    );
  });

  it("fetches and writes all projects when KV configured", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvSet.mockResolvedValue(true);

    const result = await refreshAllProjects("token");

    expect(result.ok).toBe(true);
    expect(result.projects).toHaveLength(PROJECTS.length);
    expect(result.projects.every((p) => p.ok)).toBe(true);
    expect(mockGetIssuesForRepos).toHaveBeenCalledTimes(PROJECTS.length);
    expect(mockKvSet).toHaveBeenCalledTimes(PROJECTS.length + 2);
  });

  it("returns error when KV not configured", async () => {
    mockHasKv.mockReturnValue(false);

    const result = await refreshAllProjects("token");

    expect(result.ok).toBe(false);
    expect(result.projects.every((p) => !p.ok && p.error === "Redis cache required")).toBe(true);
    expect(mockGetIssuesForRepos).not.toHaveBeenCalled();
    expect(mockKvSet).not.toHaveBeenCalled();
  });

  it("reports partial failure when one project fails", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvSet.mockResolvedValue(true);
    mockGetIssuesForRepos
      .mockResolvedValueOnce({ raw: [], failedRepos: [] })
      .mockRejectedValueOnce(new Error("GitHub API error"))
      .mockResolvedValue({ raw: [], failedRepos: [] });

    const result = await refreshAllProjects("token");

    expect(result.ok).toBe(false);
    expect(result.projects).toHaveLength(PROJECTS.length);
    const failed = result.projects.find((p) => !p.ok);
    expect(failed?.error).toBe("GitHub API error");
  });
});

describe("refreshProjectsBatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetIssuesStoreForTesting();
    mockKvSetNx.mockResolvedValue(true);
    mockKvDel.mockResolvedValue(true);
    mockGetIssuesForRepos.mockImplementation(
      async (_repos: string[], projectId: string) => {
        const raw: RawIssueWithPrCount = {
          issue: {
            number: 1,
            title: "Test",
            state: "open",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            html_url: "https://github.com/owner/repo/issues/1",
            comments: 0,
            labels: [{ name: "bug" }],
          },
          repo: "owner/repo",
          project: projectId,
          matchedOpenPrs: 0,
          languages: [],
        };
        return { raw: [raw], failedRepos: [] };
      }
    );
  });

  it("returns error when KV not configured", async () => {
    mockHasKv.mockReturnValue(false);

    const result = await refreshProjectsBatch("token");

    expect(result.ok).toBe(false);
    expect(result.nextIndex).toBe(0);
    expect(result.cycleComplete).toBe(false);
    expect(mockGetIssuesForRepos).not.toHaveBeenCalled();
    expect(mockKvSet).not.toHaveBeenCalled();
  });

  it("returns skipped when lock is held", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvSetNx.mockResolvedValue(false);
    mockKvGet.mockImplementation((key: string) => {
      if (key === "cron:refresh:index") return Promise.resolve(5);
      if (key === "cron:retry:queue") return Promise.resolve(["p1", "p2"]);
      return Promise.resolve(null);
    });

    const result = await refreshProjectsBatch("token");

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("lock held");
    expect(result.nextIndex).toBe(5);
    expect(result.retryQueueSize).toBe(2);
    expect(result.projects).toEqual([]);
    expect(mockGetIssuesForRepos).not.toHaveBeenCalled();
    expect(mockKvDel).not.toHaveBeenCalled();
  });

  it("keeps cached issues and queues a retry when every repo fetch failed", async () => {
    const failing = PROJECTS[0]!;
    const ok = mockGetIssuesForRepos.getMockImplementation()!;
    mockGetIssuesForRepos.mockImplementation(
      async (repos: string[], projectId: string) =>
        projectId === failing.id
          ? { raw: [], failedRepos: repos }
          : ok(repos, projectId)
    );
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation(async (key: string) =>
      key === "cron:refresh:index" ? 0 : null
    );
    mockKvSet.mockResolvedValue(true);

    const result = await refreshProjectsBatch("token");

    const writtenKeys = mockKvSet.mock.calls.map((c) => c[0]);
    expect(writtenKeys).not.toContain(`issues:${failing.id}`);
    expect(writtenKeys).toContain(`issues:${PROJECTS[1]!.id}`);
    expect(result.ok).toBe(false);
    expect(result.projects.find((p) => p.id === failing.id)?.ok).toBe(false);
    expect(result.retryQueueSize).toBe(1);
  });

  it("writes an empty list when the fetch succeeded with no open issues", async () => {
    mockGetIssuesForRepos.mockResolvedValue({ raw: [], failedRepos: [] });
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(0);
    mockKvSet.mockResolvedValue(true);

    const result = await refreshProjectsBatch("token");

    expect(result.ok).toBe(true);
    expect(mockKvSet.mock.calls.map((c) => c[0])).toContain(
      `issues:${PROJECTS[0]!.id}`
    );
  });

  it("fetches batch and updates index when KV configured", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockResolvedValue(0);
    mockKvSet.mockResolvedValue(true);

    const result = await refreshProjectsBatch("token");

    expect(result.ok).toBe(true);
    expect(result.projects.length).toBeLessThanOrEqual(10);
    expect(result.nextIndex).toBe(result.projects.length);
    expect(mockKvGet).toHaveBeenCalledWith("cron:refresh:index");
    expect(mockGetIssuesForRepos).toHaveBeenCalledTimes(result.projects.length);
  });

  it("adds failed projects to retry queue and only advances index for successes", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation((key: string) => {
      if (key === "cron:refresh:index") return Promise.resolve(0);
      if (key === "cron:retry:queue") return Promise.resolve([]);
      if (key === "cron:retry:counts") return Promise.resolve(null);
      return Promise.resolve(null);
    });
    mockKvSet.mockResolvedValue(true);

    let callCount = 0;
    mockGetIssuesForRepos.mockImplementation(
      async (_repos: string[], projectId: string) => {
        callCount++;
        if (projectId === PROJECTS[1]!.id) {
          throw new Error("Rate limited");
        }
        const raw: RawIssueWithPrCount = {
          issue: {
            number: 1,
            title: "Test",
            state: "open",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            html_url: "https://github.com/owner/repo/issues/1",
            comments: 0,
            labels: [],
          },
          repo: "owner/repo",
          project: projectId,
          matchedOpenPrs: 0,
          languages: [],
        };
        return { raw: [raw], failedRepos: [] };
      }
    );

    const result = await refreshProjectsBatch("token");

    expect(result.ok).toBe(false);
    expect(result.retryQueueSize).toBe(1);
    expect(result.nextIndex).toBe(9);
    expect(mockKvSet).toHaveBeenCalledWith(
      "cron:retry:queue",
      [PROJECTS[1]!.id],
      expect.any(Number)
    );
  });

  it("drops failed project from retry queue when at cap", async () => {
    const fullQueue = Array.from({ length: 60 }, (_, i) => PROJECTS[i % PROJECTS.length]!.id);
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation((key: string) => {
      if (key === "cron:refresh:index") return Promise.resolve(0);
      if (key === "cron:retry:queue") return Promise.resolve(fullQueue);
      if (key === "cron:retry:counts") return Promise.resolve({});
      return Promise.resolve(null);
    });
    mockKvSet.mockResolvedValue(true);

    let callCount = 0;
    mockGetIssuesForRepos.mockImplementation(
      async (_repos: string[], projectId: string) => {
        callCount++;
        if (callCount === 1) throw new Error("Rate limited");
        const raw: RawIssueWithPrCount = {
          issue: {
            number: 1,
            title: "Test",
            state: "open",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            html_url: "https://github.com/owner/repo/issues/1",
            comments: 0,
            labels: [],
          },
          repo: "owner/repo",
          project: projectId,
          matchedOpenPrs: 0,
          languages: [],
        };
        return { raw: [raw], failedRepos: [] };
      }
    );

    const result = await refreshProjectsBatch("token");

    expect(result.ok).toBe(false);
    expect(result.retryQueueSize).toBe(50);
    expect(mockKvSet).toHaveBeenCalledWith(
      "cron:retry:queue",
      expect.any(Array),
      expect.any(Number)
    );
    const retryQueueArg = mockKvSet.mock.calls.find(
      (c) => c[0] === "cron:retry:queue"
    )?.[1] as string[];
    expect(retryQueueArg.length).toBe(50);
  });

  it("updates issues:pool and issues:summary with every batch", async () => {
    mockHasKv.mockReturnValue(true);
    mockKvGet.mockImplementation((key: string) => {
      if (key === "cron:refresh:index") {
        return Promise.resolve(PROJECTS.length - 3);
      }
      if (key.startsWith("issues:")) {
        const id = key.replace("issues:", "");
        if (id === "all" || id === "summary") return Promise.resolve(null);
        return Promise.resolve(makeMockResponse(id));
      }
      return Promise.resolve(null);
    });
    mockKvSet.mockResolvedValue(true);

    const result = await refreshProjectsBatch("token");

    expect(result.cycleComplete).toBe(true);
    expect(mockKvSet).toHaveBeenCalledWith(
      "issues:pool",
      expect.objectContaining({ v: 2, gz: expect.any(String) }),
      expect.any(Number)
    );
    expect(mockKvSet).not.toHaveBeenCalledWith("issues:all", expect.anything(), expect.anything());
    expect(mockKvSet).toHaveBeenCalledWith(
      "issues:summary",
      expect.any(Object),
      expect.any(Number)
    );
  });
});
