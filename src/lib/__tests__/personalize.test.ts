import { describe, it, expect } from "vitest";
import {
  buildCandidateQueries,
  buildScoreContext,
  isNewContributor,
  recommendIssues,
  scoreIssue,
  WEIGHTS,
  type PersonalizationProfile,
} from "../personalize";
import type { NormalizedIssue } from "../types";

const NOW = Date.parse("2026-06-01T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();
/** The fixture issue defaults to possible_wip, which scores this on its own. */
const BASE = WEIGHTS.possibleWip;

function issue(overrides: Partial<NormalizedIssue> = {}): NormalizedIssue {
  return {
    id: "org/repo#1",
    number: 1,
    title: "Issue",
    url: "https://github.com/org/repo/issues/1",
    repo: "org/repo",
    project: "proj-a",
    labels: [],
    languages: [],
    state: "open",
    comments: 0,
    updatedAt: daysAgo(200),
    createdAt: daysAgo(300),
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "possible_wip",
    readiness: "low",
    isStale: false,
    explanation: "",
    ...overrides,
  };
}

const experienced: PersonalizationProfile = {
  topLanguages: [
    { language: "TypeScript", share: 0.6 },
    { language: "Go", share: 0.3 },
  ],
  contributions: [
    { projectId: "proj-a", projectName: "Alpha", merged: 5, total: 6 },
    { projectId: "proj-b", projectName: "Beta", merged: 0, total: 2 },
  ],
  trackedMerged: 5,
};

describe("isNewContributor", () => {
  it("is true for missing/empty profiles", () => {
    expect(isNewContributor(null)).toBe(true);
    expect(isNewContributor({})).toBe(true);
  });
  it("uses trackedMerged when present, else sums contributions", () => {
    expect(isNewContributor({ trackedMerged: 3 })).toBe(false);
    expect(isNewContributor({ trackedMerged: 2 })).toBe(true);
    expect(
      isNewContributor({
        contributions: [
          { projectId: "a", projectName: "A", merged: 2, total: 2 },
          { projectId: "b", projectName: "B", merged: 1, total: 1 },
        ],
      })
    ).toBe(false);
  });
  it("ignores garbage numbers", () => {
    expect(isNewContributor({ trackedMerged: NaN })).toBe(true);
    expect(isNewContributor({ trackedMerged: -10 })).toBe(true);
  });
});

describe("scoreIssue", () => {
  it("scores a bare issue at zero with no reasons", () => {
    const ctx = buildScoreContext({}, NOW);
    expect(scoreIssue(issue(), ctx)).toEqual({ score: BASE, reasons: [] });
  });

  it("adds language match weighted by share, top language worded specially", () => {
    const ctx = buildScoreContext(experienced, NOW);
    const ts = scoreIssue(issue({ project: "x", languages: ["typescript"] }), ctx);
    const go = scoreIssue(issue({ project: "x", languages: ["Go"] }), ctx);
    expect(ts.score).toBeCloseTo(BASE + WEIGHTS.languageBase + WEIGHTS.languageShare * 0.6);
    expect(go.score).toBeCloseTo(BASE + WEIGHTS.languageBase + WEIGHTS.languageShare * 0.3);
    expect(ts.reasons[0]).toBe("Uses TypeScript, your top language");
    expect(go.reasons[0]).toBe("Uses Go, which you write");
  });

  it("uses the best-ranked language when several match", () => {
    const ctx = buildScoreContext(experienced, NOW);
    const r = scoreIssue(issue({ project: "x", languages: ["Go", "TypeScript"] }), ctx);
    expect(r.reasons[0]).toContain("TypeScript");
  });

  it("rewards prior merged PRs more than unmerged PRs", () => {
    const ctx = buildScoreContext(experienced, NOW);
    const a = scoreIssue(issue({ project: "proj-a" }), ctx);
    const b = scoreIssue(issue({ project: "proj-b" }), ctx);
    expect(a.score).toBe(BASE + WEIGHTS.mergedInProject);
    expect(b.score).toBe(BASE + WEIGHTS.prsInProject);
    expect(a.reasons[0]).toBe("You've had 5 PRs merged in Alpha");
    expect(b.reasons[0]).toBe("You've opened PRs in Beta before");
  });

  it("uses singular PR wording", () => {
    const ctx = buildScoreContext(
      { contributions: [{ projectId: "p", projectName: "P", merged: 1, total: 1 }] },
      NOW
    );
    expect(scoreIssue(issue({ project: "p" }), ctx).reasons[0]).toBe(
      "You've had 1 PR merged in P"
    );
  });

  it("adds unclaimed, readiness, recency and stale penalty", () => {
    const ctx = buildScoreContext({}, NOW);
    const r = scoreIssue(
      issue({ status: "likely_unclaimed", readiness: "high", updatedAt: daysAgo(1) }),
      ctx
    );
    expect(r.score).toBe(WEIGHTS.unclaimed + WEIGHTS.readinessHigh + WEIGHTS.updatedWithin7d);
    expect(r.reasons).toEqual(["No open PR references it", "High readiness", "Active this week"]);

    const stale = scoreIssue(issue({ status: "stale", isStale: true }), ctx);
    expect(stale.score).toBe(WEIGHTS.stalePenalty);

    expect(scoreIssue(issue({ updatedAt: daysAgo(20) }), ctx).score).toBe(BASE + WEIGHTS.updatedWithin30d);
    expect(scoreIssue(issue({ updatedAt: daysAgo(60) }), ctx).score).toBe(BASE + WEIGHTS.updatedWithin90d);
    expect(scoreIssue(issue({ readiness: "medium" }), ctx).score).toBe(BASE + WEIGHTS.readinessMedium);
  });

  it("boosts beginner-friendly issues for newcomers only", () => {
    const newcomer = buildScoreContext({ topLanguages: [{ language: "Go", share: 1 }] }, NOW);
    const veteran = buildScoreContext(experienced, NOW);
    const i = issue({ project: "x", isBeginnerFriendly: true, languages: ["Go"] });
    const n = scoreIssue(i, newcomer);
    const v = scoreIssue(i, veteran);
    expect(n.reasons[1]).toBe("Beginner-friendly, good for a first PR");
    expect(n.score - (BASE + WEIGHTS.languageBase + WEIGHTS.languageShare)).toBe(WEIGHTS.beginnerForNewcomer);
    expect(v.reasons.join()).not.toContain("Beginner");
    expect(v.score).toBeCloseTo(
      BASE + WEIGHTS.languageBase + WEIGHTS.languageShare * 0.3 + WEIGHTS.beginnerForExperienced
    );
  });

  it("puts the beginner reason first when there is no personal match", () => {
    const ctx = buildScoreContext({}, NOW);
    const r = scoreIssue(issue({ isBeginnerFriendly: true, status: "likely_unclaimed" }), ctx);
    expect(r.reasons[0]).toBe("Beginner-friendly, good for a first PR");
  });

  it("tolerates missing or malformed fields", () => {
    const ctx = buildScoreContext(experienced, NOW);
    const broken = {
      ...issue(),
      languages: undefined,
      updatedAt: undefined,
      readiness: undefined,
      status: undefined,
      isBeginnerFriendly: undefined,
    } as unknown as NormalizedIssue;
    expect(scoreIssue(broken, ctx)).toEqual({ score: WEIGHTS.mergedInProject, reasons: ["You've had 5 PRs merged in Alpha"] });
    const weirdLangs = { ...issue({ project: "x" }), languages: [null, 3, "Go"] } as unknown as NormalizedIssue;
    expect(scoreIssue(weirdLangs, ctx).reasons[0]).toContain("Go");
  });
});

describe("buildScoreContext", () => {
  it("drops invalid languages/contributions and dedupes case-insensitively", () => {
    const ctx = buildScoreContext(
      {
        topLanguages: [
          { language: "Go", share: 2 },
          { language: "go", share: 0.1 },
          { language: "", share: 0.5 },
          null as unknown as { language: string; share: number },
        ],
        contributions: [
          { projectId: "p", projectName: "", merged: 0, total: 0 },
          { projectId: "q", projectName: "", merged: 1, total: 1 },
        ],
      },
      NOW
    );
    expect([...ctx.languages.values()]).toEqual([{ language: "Go", share: 1, rank: 0 }]);
    expect([...ctx.contributions.keys()]).toEqual(["q"]);
    expect(ctx.contributions.get("q")?.projectName).toBe("q");
  });
});

describe("recommendIssues", () => {
  it("returns [] for empty/missing input or zero limit", () => {
    expect(recommendIssues([], experienced)).toEqual([]);
    expect(recommendIssues(null, experienced)).toEqual([]);
    expect(recommendIssues(undefined, null)).toEqual([]);
    expect(recommendIssues([issue()], experienced, { limit: 0 })).toEqual([]);
  });

  it("works with an empty profile (generic ranking)", () => {
    const recs = recommendIssues(
      [
        issue({ id: "a", status: "possible_wip" }),
        issue({ id: "b", status: "likely_unclaimed", project: "p2" }),
      ],
      null,
      { now: NOW }
    );
    expect(recs.map((r) => r.issue.id)).toEqual(["b", "a"]);
    expect(recs[0].reason).toBe("No open PR references it");
    expect(recs[1].reason).toBe("Open issue in a tracked project");
  });

  it("ranks personal matches above generic ones", () => {
    const recs = recommendIssues(
      [
        issue({ id: "generic", project: "z", status: "likely_unclaimed", readiness: "high" }),
        issue({ id: "mine", project: "proj-a", languages: ["TypeScript"], status: "likely_unclaimed" }),
      ],
      experienced,
      { now: NOW }
    );
    expect(recs[0].issue.id).toBe("mine");
    expect(recs[0].reason).toBe(
      "You've had 5 PRs merged in Alpha · Uses TypeScript, your top language"
    );
  });

  it("breaks ties by recency then id, deterministically regardless of input order", () => {
    const pool = [
      issue({ id: "c", project: "p1", updatedAt: daysAgo(200) }),
      issue({ id: "a", project: "p2", updatedAt: daysAgo(200) }),
      issue({ id: "b", project: "p3", updatedAt: daysAgo(150) }),
    ];
    const first = recommendIssues(pool, {}, { now: NOW }).map((r) => r.issue.id);
    const second = recommendIssues([...pool].reverse(), {}, { now: NOW }).map((r) => r.issue.id);
    expect(first).toEqual(["b", "a", "c"]);
    expect(second).toEqual(first);
  });

  it("handles invalid updatedAt in tie-breaks", () => {
    const recs = recommendIssues(
      [issue({ id: "x", updatedAt: "nope" }), issue({ id: "w", project: "q", updatedAt: "nope" })],
      {},
      { now: NOW }
    );
    expect(recs.map((r) => r.issue.id)).toEqual(["w", "x"]);
  });

  it("dedupes by id, skips non-open issues and malformed entries", () => {
    const recs = recommendIssues(
      [
        issue({ id: "a" }),
        issue({ id: "a", project: "other" }),
        issue({ id: "closed", state: "closed" }),
        null as unknown as NormalizedIssue,
        { ...issue(), id: 5 } as unknown as NormalizedIssue,
      ],
      {},
      { now: NOW }
    );
    expect(recs.map((r) => r.issue.id)).toEqual(["a"]);
  });

  it("respects limit and per-project cap", () => {
    const pool = Array.from({ length: 10 }, (_, i) =>
      issue({ id: `a${i}`, project: "proj-a", status: "likely_unclaimed" })
    ).concat(issue({ id: "b0", project: "proj-b" }));
    const recs = recommendIssues(pool, experienced, { now: NOW, limit: 4, perProjectLimit: 2 });
    expect(recs).toHaveLength(3);
    expect(recs.filter((r) => r.issue.project === "proj-a")).toHaveLength(2);
    expect(recommendIssues(pool, experienced, { now: NOW, limit: 1 })).toHaveLength(1);
  });

  it("does not mutate the input array", () => {
    const pool = [issue({ id: "b" }), issue({ id: "a", project: "q" })];
    const copy = [...pool];
    recommendIssues(pool, {}, { now: NOW });
    expect(pool).toEqual(copy);
  });
});

describe("buildCandidateQueries", () => {
  it("falls back to a generic beginner query for an empty profile", () => {
    const qs = buildCandidateQueries(null);
    expect(qs).toHaveLength(1);
    const p = new URLSearchParams(qs[0]);
    expect(p.get("status")).toBe("likely_unclaimed");
    expect(p.get("beginnerOnly")).toBe("1");
    expect(p.get("limit")).toBe("100");
  });

  it("queries contributed projects and top languages for experienced users", () => {
    const qs = buildCandidateQueries(experienced);
    expect(qs).toHaveLength(2);
    expect(new URLSearchParams(qs[0]).getAll("project")).toEqual(["proj-a", "proj-b"]);
    const lang = new URLSearchParams(qs[1]);
    expect(lang.getAll("tech")).toEqual(["TypeScript", "Go"]);
    expect(lang.get("beginnerOnly")).toBeNull();
  });

  it("adds a beginner query for newcomers with languages, capped at 3 queries", () => {
    const qs = buildCandidateQueries({
      topLanguages: [
        { language: "A", share: 0.4 },
        { language: "B", share: 0.3 },
        { language: "C", share: 0.2 },
        { language: "D", share: 0.1 },
      ],
      contributions: [{ projectId: "p", projectName: "P", merged: 0, total: 1 }],
    });
    expect(qs).toHaveLength(3);
    expect(new URLSearchParams(qs[1]).getAll("tech")).toEqual(["A", "B", "C"]);
    expect(new URLSearchParams(qs[2]).get("beginnerOnly")).toBe("1");
  });

  it("adds a generic query when there are projects but no languages", () => {
    const qs = buildCandidateQueries({
      contributions: [{ projectId: "p", projectName: "P", merged: 4, total: 4 }],
    });
    expect(qs).toHaveLength(2);
    expect(new URLSearchParams(qs[1]).get("beginnerOnly")).toBeNull();
  });
});
