import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { CORE_QUOTA_RESERVE, fetchUserProfile } from "../fetch-profile";

const NOW = Date.parse("2026-06-01T00:00:00Z");

type Route = { status?: number; body?: unknown; headers?: Record<string, string> };

function json(route: Route): Response {
  return new Response(JSON.stringify(route.body ?? {}), {
    status: route.status ?? 200,
    headers: { "content-type": "application/json", ...(route.headers ?? {}) },
  });
}

const USER = {
  login: "Octocat",
  avatar_url: "https://avatars.githubusercontent.com/u/1",
  html_url: "https://github.com/Octocat",
  public_repos: 8,
  email: "secret@example.com",
  name: "The Octocat",
};
const REPOS = [
  { language: "TypeScript", pushed_at: "2026-05-20T00:00:00Z", stargazers_count: 10 },
  { language: "Go", pushed_at: "2025-01-01T00:00:00Z", fork: true },
];
const SEARCH = {
  total_count: 3,
  incomplete_results: false,
  items: [
    {
      state: "closed",
      repository_url: "https://api.github.com/repos/facebook/react",
      updated_at: "2026-05-01T00:00:00Z",
      pull_request: { merged_at: "2026-05-01T00:00:00Z" },
    },
    {
      state: "open",
      repository_url: "https://api.github.com/repos/facebook/react",
      updated_at: "2026-05-10T00:00:00Z",
      pull_request: { merged_at: null },
    },
    {
      state: "closed",
      repository_url: "https://api.github.com/repos/not/tracked",
      updated_at: "2026-05-10T00:00:00Z",
      pull_request: { merged_at: "2026-05-01T00:00:00Z" },
    },
  ],
};

function mockGitHub(routes: { user?: Route; repos?: Route; search?: Route; throwOn?: string }) {
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (routes.throwOn && url.includes(routes.throwOn)) throw new Error("network down");
    if (url.includes("/search/issues")) return json(routes.search ?? { body: SEARCH });
    if (url.includes("/repos?")) return json(routes.repos ?? { body: REPOS });
    if (url.includes("/users/")) return json(routes.user ?? { body: USER });
    return json({ status: 500 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("fetchUserProfile", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("builds an aggregated profile with at most 3 GitHub calls", async () => {
    const fetchMock = mockGitHub({});
    const result = await fetchUserProfile("octocat", "tok_secret", NOW);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    const p = result.profile;
    expect(p).toMatchObject({
      login: "Octocat",
      publicRepos: 8,
      trackedPrs: 2,
      trackedMerged: 1,
      totalPrs: 3,
      prsTruncated: false,
      mergeStatusUnknown: false,
      partial: false,
      partialReasons: [],
    });
    expect(p.topLanguages.map((l) => l.language)).toEqual(["TypeScript"]);
    expect(p.contributions).toHaveLength(1);
    expect(p.contributions[0]).toMatchObject({ projectId: "facebook-react", merged: 1, open: 1, closed: 0 });

    const serialized = JSON.stringify(p);
    expect(serialized).not.toContain("secret@example.com");
    expect(serialized).not.toContain("The Octocat");
    expect(serialized).not.toContain("tok_secret");
  });

  it("sends the token only as an Authorization header and uses the canonical login", async () => {
    const fetchMock = mockGitHub({});
    await fetchUserProfile("octocat", "tok_secret", NOW);
    for (const [url, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(url).not.toContain("tok_secret");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok_secret");
    }
    const searchUrl = (fetchMock.mock.calls as unknown as [string][]).find(([u]) => u.includes("/search/"))![0];
    expect(decodeURIComponent(searchUrl)).toContain("author:Octocat type:pr");
    expect(searchUrl).toContain("per_page=100");
  });

  it("omits Authorization when there is no token", async () => {
    const fetchMock = mockGitHub({});
    await fetchUserProfile("octocat", "", NOW);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("returns not_found for 404 without calling repos or search", async () => {
    const fetchMock = mockGitHub({ user: { status: 404, body: { message: "Not Found" } } });
    expect(await fetchUserProfile("ghost-user", "t", NOW)).toEqual({ kind: "not_found" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns rate_limited when the user call is rate-limited", async () => {
    mockGitHub({
      user: {
        status: 403,
        body: { message: "API rate limit exceeded" },
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NOW / 1000 + 120) },
      },
    });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind).toBe("rate_limited");
  });

  it("stops after the user call when core quota is below the reserve (token only)", async () => {
    const low = { body: USER, headers: { "x-ratelimit-remaining": String(CORE_QUOTA_RESERVE - 1) } };
    let fetchMock = mockGitHub({ user: low });
    expect((await fetchUserProfile("octocat", "t", NOW)).kind).toBe("rate_limited");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock = mockGitHub({ user: low });
    expect((await fetchUserProfile("octocat", "", NOW)).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    mockGitHub({ user: { body: USER, headers: { "x-ratelimit-remaining": String(CORE_QUOTA_RESERVE) } } });
    expect((await fetchUserProfile("octocat", "t", NOW)).kind).toBe("ok");
  });

  it("returns error on other user failures and network errors", async () => {
    mockGitHub({ user: { status: 500 } });
    expect((await fetchUserProfile("octocat", "t", NOW)).kind).toBe("error");
    mockGitHub({ throwOn: "/users/" });
    expect((await fetchUserProfile("octocat", "t", NOW)).kind).toBe("error");
  });

  it("returns error when the user payload is malformed", async () => {
    mockGitHub({ user: { body: { nope: true } } });
    expect((await fetchUserProfile("octocat", "t", NOW)).kind).toBe("error");
  });

  it("returns partial data when search is rate-limited (403 secondary limit)", async () => {
    mockGitHub({
      search: { status: 403, body: { message: "You have exceeded a secondary rate limit." } },
    });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.profile.partial).toBe(true);
    expect(r.profile.partialReasons).toEqual(["search_rate_limited"]);
    expect(r.profile.contributions).toEqual([]);
    expect(r.profile.totalPrs).toBeNull();
    expect(r.profile.topLanguages.length).toBe(1);
  });

  it("returns partial data when search returns 429", async () => {
    mockGitHub({ search: { status: 429, headers: { "retry-after": "30" } } });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind === "ok" && r.profile.partialReasons).toEqual(["search_rate_limited"]);
  });

  it("marks search_unavailable / repos_unavailable for other failures", async () => {
    mockGitHub({ search: { status: 422 }, repos: { status: 500 } });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind === "ok" && r.profile.partialReasons.sort()).toEqual([
      "repos_unavailable",
      "search_unavailable",
    ]);
  });

  it("treats non-array repos and item-less search as unavailable", async () => {
    mockGitHub({ repos: { body: { message: "weird" } }, search: { body: { total_count: 1 } } });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind === "ok" && r.profile.partialReasons.sort()).toEqual([
      "repos_unavailable",
      "search_unavailable",
    ]);
  });

  it("flags truncation when the user has more PRs than one page", async () => {
    mockGitHub({ search: { body: { ...SEARCH, total_count: 500 } } });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind === "ok" && r.profile.prsTruncated).toBe(true);
  });

  it("flags incomplete search results as truncated", async () => {
    mockGitHub({ search: { body: { ...SEARCH, incomplete_results: true } } });
    const r = await fetchUserProfile("octocat", "t", NOW);
    expect(r.kind === "ok" && r.profile.prsTruncated).toBe(true);
  });

  it("fills defaults for missing optional user fields", async () => {
    mockGitHub({ user: { body: { login: "bare" } } });
    const r = await fetchUserProfile("bare", "t", NOW);
    expect(r.kind === "ok" && r.profile).toMatchObject({
      avatarUrl: "",
      htmlUrl: "https://github.com/bare",
      publicRepos: 0,
    });
  });
});
