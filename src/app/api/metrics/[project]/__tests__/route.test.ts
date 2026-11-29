import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../route";

const mockCheckRateLimit = vi.fn();
const mockHasKv = vi.fn();
const mockGetProjectRepoMetrics = vi.fn();

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: (ip: string) => mockCheckRateLimit(ip),
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/kv", () => ({
  hasKv: () => mockHasKv(),
}));

vi.mock("@/lib/metrics/store", () => ({
  getProjectRepoMetrics: (id: string) => mockGetProjectRepoMetrics(id),
}));

function ctx(project: string) {
  return { params: Promise.resolve({ project }) };
}

const URL_BASE = "http://localhost:3000/api/metrics/";

describe("GET /api/metrics/[project]", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: "production" };
    mockCheckRateLimit.mockResolvedValue(true);
    mockHasKv.mockReturnValue(true);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns 400 for invalid project", async () => {
    const res = await GET(new NextRequest(`${URL_BASE}nope`), ctx("nope"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid project");
    expect(mockGetProjectRepoMetrics).not.toHaveBeenCalled();
  });

  it("returns 429 when rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue(false);
    const res = await GET(new NextRequest(`${URL_BASE}facebook-react`), ctx("facebook-react"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("returns 503 without KV", async () => {
    mockHasKv.mockReturnValue(false);
    const res = await GET(new NextRequest(`${URL_BASE}facebook-react`), ctx("facebook-react"));
    expect(res.status).toBe(503);
  });

  it("returns repo metrics with a long cache when collected", async () => {
    const repos = [{ repo: "facebook/react", metrics: { repo: "facebook/react", contributors: 3 } }];
    mockGetProjectRepoMetrics.mockResolvedValue(repos);
    const res = await GET(new NextRequest(`${URL_BASE}facebook-react`), ctx("facebook-react"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ project: "facebook-react", repos });
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=86400");
    expect(mockGetProjectRepoMetrics).toHaveBeenCalledWith("facebook-react");
  });

  it("returns 200 with a short cache when nothing is collected", async () => {
    mockGetProjectRepoMetrics.mockResolvedValue([{ repo: "facebook/react", metrics: null }]);
    const res = await GET(new NextRequest(`${URL_BASE}facebook-react`), ctx("facebook-react"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=300");
  });

  it("returns 500 with a generic message in production on error", async () => {
    mockGetProjectRepoMetrics.mockRejectedValue(new Error("secret detail"));
    const res = await GET(new NextRequest(`${URL_BASE}facebook-react`), ctx("facebook-react"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Internal server error");
  });
});
