import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeRepoMetrics, fetchRepoMetrics } from "../collect";

const REPO = "owner/repo";
const AVATAR = "https://avatars.githubusercontent.com/u/1?v=4";

function pr(
  number: number,
  opts: {
    login?: string;
    type?: string;
    created?: string;
    closed?: string | null;
    merged?: string | null;
    title?: string;
    body?: string | null;
    avatar?: string;
  } = {}
) {
  return {
    number,
    title: opts.title ?? `PR ${number}`,
    body: opts.body ?? null,
    user: { login: opts.login ?? "alice", type: opts.type ?? "User", avatar_url: opts.avatar ?? AVATAR },
    created_at: opts.created ?? "2026-01-01T00:00:00Z",
    closed_at: opts.closed === undefined ? "2026-01-02T00:00:00Z" : opts.closed,
    merged_at: opts.merged === undefined ? "2026-01-02T00:00:00Z" : opts.merged,
  };
}

function issue(
  number: number,
  opts: { login?: string; type?: string; created?: string; closed?: string | null; isPr?: boolean } = {}
) {
  return {
    number,
    title: `Issue ${number}`,
    user: { login: opts.login ?? "bob", type: opts.type ?? "User" },
    created_at: opts.created ?? "2026-01-01T00:00:00Z",
    closed_at: opts.closed === undefined ? "2026-01-01T10:00:00Z" : opts.closed,
    ...(opts.isPr && { pull_request: { url: "x" } }),
  };
}

describe("computeRepoMetrics", () => {
  it("returns empty stats for empty or malformed input", () => {
    for (const bad of [[], null, undefined, "nope", { a: 1 }, [null, 1, "x", []]]) {
      const m = computeRepoMetrics({ repo: REPO, project: "p", pulls: bad, issues: bad });
      expect(m.pulls).toEqual({
        closed: 0,
        merged: 0,
        mergeRate: null,
        timeToMerge: { count: 0, medianHours: null, p75Hours: null },
        window: null,
        botsExcluded: 0,
      });
      expect(m.issues.closed).toBe(0);
      expect(m.issues.timeToClose.medianHours).toBeNull();
      expect(m.authors).toEqual([]);
    }
  });

  it("computes merge rate, merge time and window from closed PRs", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [
        pr(1, { merged: "2026-01-01T02:00:00Z", closed: "2026-01-01T02:00:00Z" }),
        pr(2, { merged: "2026-01-01T04:00:00Z", closed: "2026-01-01T04:00:00Z" }),
        pr(3, { merged: "2026-01-01T10:00:00Z", closed: "2026-01-01T10:00:00Z" }),
        pr(4, { merged: null, closed: "2026-01-05T00:00:00Z" }),
      ],
      issues: [],
      fetchedAt: new Date("2026-02-01T00:00:00Z"),
    });
    expect(m.fetchedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(m.pulls.closed).toBe(4);
    expect(m.pulls.merged).toBe(3);
    expect(m.pulls.mergeRate).toBe(0.75);
    expect(m.pulls.timeToMerge).toEqual({ count: 3, medianHours: 4, p75Hours: 7 });
    expect(m.pulls.window).toEqual({
      oldest: "2026-01-01T02:00:00.000Z",
      newest: "2026-01-05T00:00:00.000Z",
    });
  });

  it("excludes bot PRs and bot issues from all stats", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [
        pr(1, { login: "dependabot[bot]", type: "Bot" }),
        pr(2, { login: "renovate", type: "Bot" }),
        pr(3, { login: "weird[bot]", type: "User" }),
        pr(4, { login: "alice" }),
      ],
      issues: [issue(10, { login: "github-actions[bot]" }), issue(11)],
    });
    expect(m.pulls.botsExcluded).toBe(3);
    expect(m.pulls.closed).toBe(1);
    expect(m.pulls.merged).toBe(1);
    expect(m.authors.map((a) => a.login)).toEqual(["alice"]);
    expect(m.issues.botsExcluded).toBe(1);
    expect(m.issues.closed).toBe(1);
  });

  it("skips PRs that are not closed and PRs listed in the issues endpoint", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [pr(1, { closed: null, merged: null })],
      issues: [issue(5, { isPr: true }), issue(6), issue(7, { closed: null })],
    });
    expect(m.pulls.closed).toBe(0);
    expect(m.issues.closed).toBe(1);
    expect(m.issues.timeToClose).toEqual({ count: 1, medianHours: 10, p75Hours: 10 });
  });

  it("ignores negative and invalid durations but still counts the item", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [
        pr(1, { created: "2026-01-03T00:00:00Z", merged: "2026-01-02T00:00:00Z" }),
        pr(2, { created: "garbage" }),
      ],
      issues: [issue(3, { created: "2026-01-02T00:00:00Z", closed: "2026-01-01T00:00:00Z" })],
    });
    expect(m.pulls.merged).toBe(2);
    expect(m.pulls.timeToMerge.count).toBe(0);
    expect(m.authors[0]!.mergeHours).toEqual([]);
    expect(m.issues.closed).toBe(1);
    expect(m.issues.timeToClose.count).toBe(0);
  });

  it("aggregates per-author stats with issues-resolved credit from references", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [
        pr(100, { login: "alice", body: "Fixes #10 and closes #11", merged: "2026-01-01T02:00:00Z" }),
        pr(101, { login: "Alice", body: "resolves owner/repo#10", merged: "2026-01-01T06:00:00Z" }),
        pr(102, { login: "bob", title: "Follow-up to #100 (fix #12)", body: "See other/repo#99" }),
        pr(103, { login: "carol", body: "fixes #13", merged: null }),
        pr(104, { login: "dave", title: "Self ref #104" }),
      ],
      issues: [],
    });
    const byLogin = Object.fromEntries(m.authors.map((a) => [a.login.toLowerCase(), a]));
    // Case-insensitive grouping; distinct issues 10, 11
    expect(byLogin.alice!.mergedPrs).toBe(2);
    expect(byLogin.alice!.issuesResolved).toBe(2);
    expect(byLogin.alice!.mergeHours).toEqual([2, 6]);
    expect(byLogin.alice!.avatarUrl).toBe(AVATAR);
    // #100 is a PR in the sample; other/repo#99 is another repo -> only #12 counts
    expect(byLogin.bob!.issuesResolved).toBe(1);
    // Unmerged PRs give no credit
    expect(byLogin.carol).toBeUndefined();
    // Own number is not an issue
    expect(byLogin.dave!.issuesResolved).toBe(0);
    // Sorted by merged PRs desc
    expect(m.authors[0]!.login.toLowerCase()).toBe("alice");
  });

  it("drops non-GitHub avatar URLs and invalid logins", () => {
    const m = computeRepoMetrics({
      repo: REPO,
      project: "p",
      pulls: [
        pr(1, { login: "eve", avatar: "javascript:alert(1)" }),
        pr(2, { login: "<script>" }),
        pr(3, { login: "-leadinghyphen" }),
      ],
      issues: [],
    });
    expect(m.pulls.merged).toBe(3);
    expect(m.authors).toHaveLength(1);
    expect(m.authors[0]!.login).toBe("eve");
    expect(m.authors[0]).not.toHaveProperty("avatarUrl");
  });
});

describe("fetchRepoMetrics", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  }

  it("makes exactly two first-page calls and computes metrics", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/pulls?") ? json([pr(1)]) : json([issue(2)])
    );
    const m = await fetchRepoMetrics(REPO, "p", "tok", new Date("2026-02-01T00:00:00Z"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map((c) => c[0] as string).sort();
    expect(urls).toEqual([
      "https://api.github.com/repos/owner/repo/issues?state=closed&sort=updated&direction=desc&per_page=100",
      "https://api.github.com/repos/owner/repo/pulls?state=closed&sort=updated&direction=desc&per_page=100",
    ]);
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe("Bearer tok");
    expect(m.pulls.merged).toBe(1);
    expect(m.issues.closed).toBe(1);
  });

  it("throws on a non-OK response without retrying 429", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/pulls?") ? json({ message: "rate limited" }, 429) : json([])
    );
    await expect(fetchRepoMetrics(REPO, "p", "tok")).rejects.toThrow("GitHub API error 429");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws on a non-array body", async () => {
    fetchMock.mockImplementation(async () => json({ message: "Not Found" }));
    await expect(fetchRepoMetrics(REPO, "p", "tok")).rejects.toThrow(/non-array/);
  });

  it("rejects an invalid repo name without calling GitHub", async () => {
    await expect(fetchRepoMetrics("noslash", "p", "tok")).rejects.toThrow("Invalid repo");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
