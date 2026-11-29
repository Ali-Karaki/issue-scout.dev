import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../route";
import type { LeaderboardData, LeaderboardEntry } from "@/lib/metrics/types";

const mockCheckRateLimit = vi.fn();
const mockHasKv = vi.fn();
const mockGetLeaderboard = vi.fn();
const mockGetProjectLeaderboard = vi.fn();

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: (ip: string) => mockCheckRateLimit(ip),
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/kv", () => ({
  hasKv: () => mockHasKv(),
}));

vi.mock("@/lib/metrics/store", () => ({
  getLeaderboard: () => mockGetLeaderboard(),
  getProjectLeaderboard: (id: string) => mockGetProjectLeaderboard(id),
}));

function entry(login: string, mergedPrs: number, issuesResolved: number, medianMergeHours: number | null): LeaderboardEntry {
  return { login, mergedPrs, issuesResolved, medianMergeHours, repos: 1, topProjects: [] };
}

const DATA: LeaderboardData = {
  generatedAt: "2026-03-01T00:00:00.000Z",
  reposCovered: 2,
  totalContributors: 4,
  window: { oldest: "2026-02-01T00:00:00.000Z", newest: "2026-03-01T00:00:00.000Z" },
  entries: [entry("a", 10, 1, 50), entry("b", 4, 9, 2), entry("c", 1, 0, 0.1), entry("d", 3, 2, 10)],
};

const BASE = "http://localhost:3000/api/leaderboard";

describe("GET /api/leaderboard", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "production" };
    mockCheckRateLimit.mockResolvedValue(true);
    mockHasKv.mockReturnValue(true);
    mockGetLeaderboard.mockResolvedValue(DATA);
    mockGetProjectLeaderboard.mockResolvedValue(DATA);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns 429 when rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue(false);
    const res = await GET(new NextRequest(BASE));
    expect(res.status).toBe(429);
    expect(mockGetLeaderboard).not.toHaveBeenCalled();
  });

  it("returns 503 without KV", async () => {
    mockHasKv.mockReturnValue(false);
    const res = await GET(new NextRequest(BASE));
    expect(res.status).toBe(503);
  });

  it("rejects invalid project and sort", async () => {
    const r1 = await GET(new NextRequest(`${BASE}?project=nope`));
    expect(r1.status).toBe(400);
    expect((await r1.json()).error).toBe("Invalid project");
    const r2 = await GET(new NextRequest(`${BASE}?sort=bogus`));
    expect(r2.status).toBe(400);
    expect((await r2.json()).error).toBe("Invalid sort");
  });

  it("defaults to merged sort with ranks and cache headers", async () => {
    const res = await GET(new NextRequest(BASE));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.sort).toBe("merged");
    expect(body.project).toBeNull();
    expect(body.entries.map((e: { login: string; rank: number }) => [e.rank, e.login])).toEqual([
      [1, "a"],
      [2, "b"],
      [3, "d"],
      [4, "c"],
    ]);
    expect(body.reposCovered).toBe(2);
    expect(body.minPrsForSpeed).toBe(3);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600");
  });

  it("sorts by resolved and speed (speed excludes low-PR contributors)", async () => {
    const r1 = await (await GET(new NextRequest(`${BASE}?sort=resolved`))).json();
    expect(r1.entries.map((e: { login: string }) => e.login)).toEqual(["b", "d", "a", "c"]);
    const r2 = await (await GET(new NextRequest(`${BASE}?sort=speed`))).json();
    expect(r2.entries.map((e: { login: string }) => e.login)).toEqual(["b", "d", "a"]);
  });

  it("clamps limit", async () => {
    const r1 = await (await GET(new NextRequest(`${BASE}?limit=2`))).json();
    expect(r1.entries).toHaveLength(2);
    expect(r1.limit).toBe(2);
    const r2 = await (await GET(new NextRequest(`${BASE}?limit=0`))).json();
    expect(r2.limit).toBe(1);
    const r3 = await (await GET(new NextRequest(`${BASE}?limit=9999`))).json();
    expect(r3.limit).toBe(100);
    const r4 = await (await GET(new NextRequest(`${BASE}?limit=abc`))).json();
    expect(r4.limit).toBe(50);
  });

  it("uses the project leaderboard when project is given", async () => {
    const res = await GET(new NextRequest(`${BASE}?project=facebook-react`));
    const body = await res.json();
    expect(mockGetProjectLeaderboard).toHaveBeenCalledWith("facebook-react");
    expect(mockGetLeaderboard).not.toHaveBeenCalled();
    expect(body.project).toBe("facebook-react");
  });

  it("returns an empty 200 with a short cache when not collected yet", async () => {
    mockGetLeaderboard.mockResolvedValue(null);
    const res = await GET(new NextRequest(BASE));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.entries).toEqual([]);
    expect(body.generatedAt).toBeNull();
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=300");
  });

  it("returns 500 with a generic message in production on error", async () => {
    mockGetLeaderboard.mockRejectedValue(new Error("secret"));
    const res = await GET(new NextRequest(BASE));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Internal server error");
  });
});
