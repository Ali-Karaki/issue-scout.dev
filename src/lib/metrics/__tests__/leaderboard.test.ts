import { describe, it, expect } from "vitest";
import {
  buildLeaderboard,
  isLeaderboardSort,
  MIN_PRS_FOR_SPEED,
  sortEntries,
} from "../leaderboard";
import type { AuthorMetrics, LeaderboardEntry, RepoMetrics } from "../types";

function repoMetrics(repo: string, project: string, authors: AuthorMetrics[]): RepoMetrics {
  return {
    version: 1,
    repo,
    project,
    fetchedAt: "2026-01-10T00:00:00.000Z",
    pulls: {
      closed: 10,
      merged: 5,
      mergeRate: 0.5,
      timeToMerge: { count: 5, medianHours: 3, p75Hours: 5 },
      window: { oldest: `2026-01-0${repo.length % 9 + 1}T00:00:00.000Z`, newest: "2026-01-09T00:00:00.000Z" },
      botsExcluded: 0,
    },
    issues: {
      closed: 3,
      timeToClose: { count: 3, medianHours: 10, p75Hours: 20 },
      window: null,
      botsExcluded: 0,
    },
    authors,
  };
}

function author(login: string, mergeHours: number[], issuesResolved = 0): AuthorMetrics {
  return { login, mergedPrs: mergeHours.length, mergeHours, issuesResolved };
}

function entry(login: string, mergedPrs: number, issuesResolved: number, medianMergeHours: number | null): LeaderboardEntry {
  return { login, mergedPrs, issuesResolved, medianMergeHours, repos: 1, topProjects: [] };
}

describe("buildLeaderboard", () => {
  it("returns an empty board for no or invalid metrics", () => {
    const now = new Date("2026-02-01T00:00:00Z");
    const data = buildLeaderboard([null, undefined, 42, { repo: "x" }], { now });
    expect(data).toEqual({
      generatedAt: "2026-02-01T00:00:00.000Z",
      reposCovered: 0,
      totalContributors: 0,
      window: null,
      entries: [],
    });
  });

  it("aggregates contributors across repos case-insensitively with pooled median", () => {
    const data = buildLeaderboard(
      [
        repoMetrics("a/one", "proj-a", [author("alice", [1, 2], 1), author("bob", [10])]),
        repoMetrics("b/two", "proj-b", [author("Alice", [3, 4, 100], 2)]),
      ],
      { projectOfRepo: (r) => (r === "a/one" ? "proj-a" : "proj-b") }
    );
    expect(data.reposCovered).toBe(2);
    expect(data.totalContributors).toBe(2);
    const alice = data.entries[0]!;
    expect(alice.login).toBe("alice");
    expect(alice.mergedPrs).toBe(5);
    expect(alice.issuesResolved).toBe(3);
    // median of [1,2,3,4,100] — not a median of medians
    expect(alice.medianMergeHours).toBe(3);
    expect(alice.repos).toBe(2);
    expect(alice.topProjects).toEqual([
      { id: "proj-b", mergedPrs: 3 },
      { id: "proj-a", mergedPrs: 2 },
    ]);
    expect(data.window).toEqual({
      oldest: "2026-01-06T00:00:00.000Z",
      newest: "2026-01-09T00:00:00.000Z",
    });
  });

  it("counts a repo only once even if listed twice", () => {
    const m = repoMetrics("a/one", "p", [author("alice", [1])]);
    const data = buildLeaderboard([m, m]);
    expect(data.reposCovered).toBe(1);
    expect(data.entries[0]!.mergedPrs).toBe(1);
  });

  it("tolerates malformed author records", () => {
    const m = repoMetrics("a/one", "p", [
      author("ok", [1]),
      { login: "", mergedPrs: 3, mergeHours: [1], issuesResolved: 0 },
      { login: "nan", mergedPrs: NaN, mergeHours: [1], issuesResolved: 0 },
      { login: "weird", mergedPrs: 2, mergeHours: "x" as unknown as number[], issuesResolved: NaN },
      null as unknown as AuthorMetrics,
    ]);
    const data = buildLeaderboard([m]);
    expect(data.entries.map((e) => e.login).sort()).toEqual(["ok", "weird"]);
    const weird = data.entries.find((e) => e.login === "weird")!;
    expect(weird.medianMergeHours).toBeNull();
    expect(weird.issuesResolved).toBe(0);
  });

  it("caps the pool to the union of top merged and top resolved", () => {
    const authors = [
      author("m1", [1, 1, 1, 1]),
      author("m2", [1, 1, 1]),
      author("r1", [1], 9),
      author("low", [1]),
    ];
    const data = buildLeaderboard([repoMetrics("a/one", "p", authors)], { poolSize: 1 });
    expect(data.totalContributors).toBe(4);
    expect(data.entries.map((e) => e.login).sort()).toEqual(["m1", "r1"]);
  });
});

describe("sortEntries", () => {
  const entries = [
    entry("a", 5, 1, 10),
    entry("b", 8, 0, 50),
    entry("c", 2, 7, 1),
    entry("d", 5, 3, null),
    entry("e", 3, 0, 2),
  ];

  it("sorts by merged PRs with issues-resolved tiebreak", () => {
    expect(sortEntries(entries, "merged").map((e) => e.login)).toEqual(["b", "d", "a", "e", "c"]);
  });

  it("sorts by issues resolved", () => {
    expect(sortEntries(entries, "resolved").map((e) => e.login)).toEqual(["c", "d", "a", "b", "e"]);
  });

  it("speed ranks only contributors with enough PRs and a known median", () => {
    expect(MIN_PRS_FOR_SPEED).toBe(3);
    expect(sortEntries(entries, "speed").map((e) => e.login)).toEqual(["e", "a", "b"]);
  });

  it("does not mutate input and handles empty", () => {
    const copy = [...entries];
    sortEntries(entries, "resolved");
    expect(entries).toEqual(copy);
    expect(sortEntries([], "speed")).toEqual([]);
  });
});

describe("isLeaderboardSort", () => {
  it("validates", () => {
    expect(isLeaderboardSort("merged")).toBe(true);
    expect(isLeaderboardSort("speed")).toBe(true);
    expect(isLeaderboardSort("bogus")).toBe(false);
    expect(isLeaderboardSort(null)).toBe(false);
  });
});
