import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../route";
import type { IssuesResponse } from "@/lib/api/fetch-issues";
import type { NormalizedIssue } from "@/lib/types";
import { PROJECTS } from "@/lib/projects.config";

const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn();
const mockHasKv = vi.fn();
const mockGetCachedIssues = vi.fn();
const mockFetchIssuesFromGitHub = vi.fn();
const mockKvSet = vi.fn();

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: (ip: string) => mockCheckRateLimit(ip),
  getClientIp: (req: Request) => mockGetClientIp(req),
}));

vi.mock("@/lib/kv", () => ({
  hasKv: () => mockHasKv(),
  kvSet: (...args: unknown[]) => mockKvSet(...args),
}));

vi.mock("@/lib/api/fetch-issues", () => ({
  getCachedIssues: (project: string | null) => mockGetCachedIssues(project),
  fetchIssuesFromGitHub: (project: string | null, token: string) =>
    mockFetchIssuesFromGitHub(project, token),
}));

const P1 = PROJECTS[0]!.id;
const P2 = PROJECTS[1]!.id;

function makeIssue(i: number, overrides: Partial<NormalizedIssue> = {}): NormalizedIssue {
  const now = Date.now();
  return {
    id: `owner/repo#${i}`,
    number: i,
    title: `Issue ${i}`,
    url: `https://github.com/owner/repo/issues/${i}`,
    repo: "owner/repo",
    project: P1,
    labels: [],
    languages: ["TypeScript"],
    state: "open",
    comments: 0,
    updatedAt: new Date(now - 60_000).toISOString(),
    createdAt: new Date(now - 120_000).toISOString(),
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
    ...overrides,
  };
}

function makeResponse(issues: NormalizedIssue[]): IssuesResponse {
  return {
    issues,
    summary: {
      total: issues.length,
      likelyUnclaimed: issues.length,
      beginnerFriendly: 0,
      stale: 0,
      reposCovered: 1,
      failedRepos: [],
    },
  };
}

const req = (qs = "") => new NextRequest(`http://localhost/api/digest${qs}`);

describe("GET /api/digest", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "production", GITHUB_TOKEN: "" };
    mockCheckRateLimit.mockResolvedValue(true);
    mockGetClientIp.mockReturnValue("127.0.0.1");
    mockHasKv.mockReturnValue(true);
    mockKvSet.mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns 429 when rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue(false);
    const res = await GET(req());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("returns 503 when neither Redis nor a token is configured", async () => {
    mockHasKv.mockReturnValue(false);
    const res = await GET(req());
    expect(res.status).toBe(503);
  });

  it("returns 400 for an unknown project", async () => {
    const res = await GET(req(`?project=${P1},not-a-project`));
    expect(res.status).toBe(400);
    expect(mockGetCachedIssues).not.toHaveBeenCalled();
  });

  it("returns 503 on cache miss without a token", async () => {
    mockGetCachedIssues.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("300");
  });

  it("serves an Atom feed with CDN cache headers from the aggregate cache", async () => {
    mockGetCachedIssues.mockResolvedValue(makeResponse([makeIssue(1), makeIssue(2)]));
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/atom+xml; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toMatch(/public, s-maxage=\d+/);
    expect(mockGetCachedIssues).toHaveBeenCalledWith(null);
    const xml = await res.text();
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    expect(xml.match(/<entry>/g)).toHaveLength(2);
  });

  it("reads the single-project cache key when exactly one project is requested", async () => {
    mockGetCachedIssues.mockResolvedValue(makeResponse([makeIssue(1)]));
    await GET(req(`?project=${P1}`));
    expect(mockGetCachedIssues).toHaveBeenCalledWith(P1);
  });

  it("reads the aggregate and filters for multiple projects", async () => {
    mockGetCachedIssues.mockResolvedValue(
      makeResponse([
        makeIssue(1, { project: P1 }),
        makeIssue(2, { project: P2 }),
        makeIssue(3, { project: "other" }),
      ])
    );
    const res = await GET(req(`?project=${P1},${P2}`));
    expect(mockGetCachedIssues).toHaveBeenCalledWith(null);
    const xml = await res.text();
    expect(xml.match(/<entry>/g)).toHaveLength(2);
    expect(xml).not.toContain("issues/3<");
  });

  it("applies beginner and tech filters and the 7-day window", async () => {
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    mockGetCachedIssues.mockResolvedValue(
      makeResponse([
        makeIssue(1, { isBeginnerFriendly: true, languages: ["Go"] }),
        makeIssue(2, { isBeginnerFriendly: true, languages: ["Rust"] }),
        makeIssue(3, { languages: ["Go"] }),
        makeIssue(4, { isBeginnerFriendly: true, languages: ["Go"], updatedAt: old, createdAt: old }),
      ])
    );
    const xml = await (await GET(req("?beginner=1&tech=go"))).text();
    expect(xml.match(/<entry>/g)).toHaveLength(1);
    expect(xml).toContain("https://github.com/owner/repo/issues/1");
  });

  it("returns an empty but valid feed when nothing matches", async () => {
    mockGetCachedIssues.mockResolvedValue(makeResponse([]));
    const res = await GET(req());
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("<feed");
    expect(xml).not.toContain("<entry>");
  });

  it("tolerates cached data with a malformed issues field", async () => {
    mockGetCachedIssues.mockResolvedValue({ summary: {}, issues: null });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("<entry>");
  });

  it("falls back to GitHub with a token on cache miss and writes the cache", async () => {
    process.env.GITHUB_TOKEN = "t";
    mockGetCachedIssues.mockResolvedValue(null);
    mockFetchIssuesFromGitHub.mockResolvedValue(makeResponse([makeIssue(1)]));
    const res = await GET(req(`?project=${P1}`));
    expect(res.status).toBe(200);
    expect(mockFetchIssuesFromGitHub).toHaveBeenCalledWith(P1, "t");
    expect(mockKvSet).toHaveBeenCalledWith(`issues:${P1}`, expect.anything(), expect.any(Number));
  });

  it("hides error details in production", async () => {
    mockGetCachedIssues.mockRejectedValue(new Error("secret redis detail"));
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
  });
});
