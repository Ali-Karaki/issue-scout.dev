import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../route";

const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn();
const mockKvGet = vi.fn();
const mockKvSet = vi.fn();

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: (key: string) => mockCheckRateLimit(key),
  getClientIp: (req: Request) => mockGetClientIp(req),
}));

vi.mock("@/lib/kv", () => ({
  kvGet: (key: string) => mockKvGet(key),
  kvSet: (...args: unknown[]) => mockKvSet(...args),
}));

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const USER = {
  login: "Octocat",
  avatar_url: "https://avatars.githubusercontent.com/u/1",
  html_url: "https://github.com/Octocat",
  public_repos: 2,
  email: "private@example.com",
};
const REPOS = [{ language: "TypeScript", pushed_at: new Date().toISOString() }];
const SEARCH = {
  total_count: 1,
  incomplete_results: false,
  items: [
    {
      state: "closed",
      repository_url: "https://api.github.com/repos/facebook/react",
      updated_at: "2026-05-01T00:00:00Z",
      pull_request: { merged_at: "2026-05-01T00:00:00Z" },
    },
  ],
};

function stubGitHub(overrides: { user?: Response; search?: Response } = {}) {
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/search/issues")) return overrides.search ?? json(SEARCH);
    if (url.includes("/repos?")) return json(REPOS);
    return overrides.user ?? json(USER);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function call(username: string) {
  const req = new NextRequest(`http://localhost:3000/api/profile/${username}`);
  return GET(req, { params: Promise.resolve({ username }) });
}

describe("GET /api/profile/[username]", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    process.env = { ...originalEnv, GITHUB_TOKEN: "tok_secret" };
    mockCheckRateLimit.mockResolvedValue(true);
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockKvGet.mockResolvedValue(null);
    mockKvSet.mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.unstubAllGlobals();
  });

  it.each(["-bad", "bad-", "a--b", "x".repeat(40), "a_b", "a.b", "%2e%2e"])(
    "returns 400 for invalid username %j without calling GitHub",
    async (u) => {
      const fetchMock = stubGitHub();
      const res = await call(u);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid GitHub username");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
    }
  );

  it("returns 429 when rate limited, keyed separately from /api/issues", async () => {
    mockCheckRateLimit.mockResolvedValue(false);
    const fetchMock = stubGitHub();
    const res = await call("octocat");
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(mockCheckRateLimit).toHaveBeenCalledWith("profile:1.2.3.4");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches, caches for 24h under a lowercased key and sets cache headers", async () => {
    const fetchMock = stubGitHub();
    const res = await call("OctoCat");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cached).toBe(false);
    expect(body.profile.login).toBe("Octocat");
    expect(body.profile.contributions[0]).toMatchObject({ projectId: "facebook-react", merged: 1 });
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
    expect(mockKvGet).toHaveBeenCalledWith("profile:octocat");
    expect(mockKvSet).toHaveBeenCalledWith("profile:octocat", { profile: body.profile }, 86400);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600");

    const text = JSON.stringify(body);
    expect(text).not.toContain("private@example.com");
    expect(text).not.toContain("tok_secret");
  });

  it("serves from KV without calling GitHub", async () => {
    const fetchMock = stubGitHub();
    const profile = {
      login: "Octocat",
      topLanguages: [],
      contributions: [],
      partial: false,
      partialReasons: [],
    };
    mockKvGet.mockResolvedValue({ profile });
    const res = await call("octocat");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ profile, cached: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { profile: { login: 5 } },
    { profile: { login: "x", topLanguages: [], contributions: [] } }, // no partialReasons
    "garbage",
  ])("ignores malformed cache entry %j and refetches", async (entry) => {
    const fetchMock = stubGitHub();
    mockKvGet.mockImplementation(async (key: string) => (key.startsWith("profile:") ? entry : null));
    const res = await call("octocat");
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("returns 404 for unknown users and caches the miss", async () => {
    const fetchMock = stubGitHub({ user: json({ message: "Not Found" }, 404) });
    const res = await call("no-such-user");
    expect(res.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockKvSet).toHaveBeenCalledWith("profile:no-such-user", { notFound: true }, 3600);
  });

  it("returns cached 404 without calling GitHub", async () => {
    const fetchMock = stubGitHub();
    mockKvGet.mockResolvedValue({ notFound: true });
    const res = await call("no-such-user");
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns partial data with a flag and short TTL when search is rate-limited", async () => {
    stubGitHub({
      search: json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" }),
    });
    const res = await call("octocat");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.partial).toBe(true);
    expect(body.profile.partialReasons).toContain("search_rate_limited");
    expect(body.profile.topLanguages[0].language).toBe("TypeScript");
    expect(mockKvSet).toHaveBeenCalledWith("profile:octocat", expect.anything(), 3600);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=300");
  });

  it("returns 503 with rateLimited flag when the user lookup is rate-limited", async () => {
    stubGitHub({ user: json({ message: "rate limit" }, 429, { "retry-after": "42" }) });
    const res = await call("octocat");
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect((await res.json()).rateLimited).toBe(true);
    expect(mockKvSet).toHaveBeenCalledTimes(1);
    expect(mockKvSet).toHaveBeenCalledWith("profile-quota-low", expect.any(Number), 42);
    expect(mockKvSet).not.toHaveBeenCalledWith("profile:octocat", expect.anything(), expect.anything());
  });

  it("stops before repos/search when the token's core quota is below the reserve", async () => {
    const fetchMock = stubGitHub({
      user: json(USER, 200, { "x-ratelimit-remaining": "999", "retry-after": "120" }),
    });
    const res = await call("octocat");
    expect(res.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockKvSet).toHaveBeenCalledWith("profile-quota-low", expect.any(Number), 120);
  });

  it("skips GitHub entirely while the quota-low marker is set", async () => {
    const fetchMock = stubGitHub();
    mockKvGet.mockImplementation(async (key: string) =>
      key === "profile-quota-low" ? Date.now() + 30_000 : null
    );
    const res = await call("octocat");
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockKvSet).not.toHaveBeenCalled();
  });

  it("ignores an expired quota-low marker", async () => {
    const fetchMock = stubGitHub();
    mockKvGet.mockImplementation(async (key: string) =>
      key === "profile-quota-low" ? Date.now() - 1000 : null
    );
    const res = await call("octocat");
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("returns 502 for other GitHub failures without caching", async () => {
    stubGitHub({ user: json({}, 500) });
    const res = await call("octocat");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mockKvSet).not.toHaveBeenCalled();
  });

  it("returns 500 when something unexpected throws", async () => {
    mockKvGet.mockRejectedValue(new Error("boom"));
    stubGitHub();
    const res = await call("octocat");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Internal server error");
  });
});
