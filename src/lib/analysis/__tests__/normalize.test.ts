import { describe, it, expect } from "vitest";
import { normalizeIssue } from "../normalize";
import type { RawIssueWithPrCount } from "../../github";

function makeRaw(overrides: Partial<RawIssueWithPrCount> = {}): RawIssueWithPrCount {
  const recentDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  return {
    issue: {
      number: 1,
      title: "Test issue",
      state: "open",
      created_at: recentDate,
      updated_at: recentDate,
      html_url: "https://github.com/owner/repo/issues/1",
      comments: 3,
      labels: [{ name: "bug" }],
    },
    repo: "owner/repo",
    project: "tanstack",
    matchedOpenPrs: 0,
    languages: [],
    ...overrides,
  };
}

describe("normalizeIssue", () => {
  it("returns correct shape with required fields", () => {
    const raw = makeRaw();
    const result = normalizeIssue(raw);

    expect(result).toMatchObject({
      id: "owner/repo#1",
      number: 1,
      title: "Test issue",
      url: "https://github.com/owner/repo/issues/1",
      repo: "owner/repo",
      project: "tanstack",
      labels: ["bug"],
      languages: [],
      state: "open",
      comments: 3,
      matchedOpenPrs: 0,
      isBeginnerFriendly: false,
      isStale: false,
    });

    expect(result.status).toBe("likely_unclaimed");
    expect(result.readiness).toBeDefined();
    expect(["high", "medium", "low"]).toContain(result.readiness);
    expect(result.explanation).toBeDefined();
    expect(typeof result.explanation).toBe("string");
    expect(result.updatedAt).toBeDefined();
    expect(result.createdAt).toBeDefined();
  });

  it("uses Untitled when title is null", () => {
    const raw = makeRaw({
      issue: {
        ...makeRaw().issue,
        title: null,
      },
    });
    const result = normalizeIssue(raw);
    expect(result.title).toBe("Untitled");
  });

  it("sets isBeginnerFriendly when good first issue label present", () => {
    const raw = makeRaw({
      issue: {
        ...makeRaw().issue,
        labels: [{ name: "good first issue" }],
      },
    });
    const result = normalizeIssue(raw);
    expect(result.isBeginnerFriendly).toBe(true);
  });

  it("sets status to possible_wip when matchedOpenPrs > 0", () => {
    const raw = makeRaw({ matchedOpenPrs: 2 });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("possible_wip");
  });

  it("omits wipSignals and codeAreas when there are none", () => {
    const result = normalizeIssue(makeRaw());
    expect(result).not.toHaveProperty("wipSignals");
    expect(result).not.toHaveProperty("codeAreas");
    expect(result.explanation).toBe("No open PR references found");
  });

  it("treats an assigned issue without PRs as possible_wip", () => {
    const raw = makeRaw({
      issue: {
        ...makeRaw().issue,
        assignees: [{ login: "alice" }],
        assignee: { login: "alice" },
      },
    });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("possible_wip");
    expect(result.wipSignals).toEqual({ assignees: ["alice"] });
    expect(result.explanation).toBe("Assigned to @alice");
    expect(result.explanation).not.toContain("No open PR references found");
  });

  it("lowers readiness for assigned issues", () => {
    const base = makeRaw({
      issue: { ...makeRaw().issue, labels: [{ name: "good first issue" }] },
    });
    const assigned = makeRaw({
      issue: { ...base.issue, assignees: [{ login: "alice" }] },
    });
    expect(normalizeIssue(base).readiness).toBe("high");
    expect(normalizeIssue(assigned).readiness).toBe("medium");
  });

  it("combines PR refs and assignees in the explanation", () => {
    const raw = makeRaw({
      matchedOpenPrs: 1,
      issue: {
        ...makeRaw().issue,
        assignees: ["a", "b", "c", "d"].map((login) => ({ login })),
      },
    });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("possible_wip");
    expect(result.wipSignals?.assignees).toEqual(["a", "b", "c"]);
    expect(result.explanation).toBe(
      "Referenced by 1 open PR(s). Assigned to @a, @b, @c and 1 more"
    );
  });

  it("keeps stale status for stale assigned issues but mentions the assignee", () => {
    const staleDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    const raw = makeRaw({
      issue: {
        ...makeRaw().issue,
        created_at: staleDate,
        updated_at: staleDate,
        assignees: [{ login: "bob" }],
      },
    });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("stale");
    expect(result.explanation).toBe("Assigned to @bob. No recent activity");
  });

  it("treats an author claim in the body as possible_wip", () => {
    const raw = makeRaw({
      issue: { ...makeRaw().issue, body: "Crash on save.\n\nI'll submit a PR." },
    });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("possible_wip");
    expect(result.wipSignals).toEqual({ assignees: [], authorClaim: true });
    expect(result.explanation).toBe("Author says they are working on it");
  });

  it("detects code areas from labels and body without storing the body", () => {
    const raw = makeRaw({
      issue: {
        ...makeRaw().issue,
        labels: [{ name: "bug" }, { name: "area: parser" }],
        body: "Fails in `packages/core/src/index.ts`",
      },
    });
    const result = normalizeIssue(raw);
    expect(result.codeAreas).toEqual(["parser", "packages/core"]);
    expect(result).not.toHaveProperty("body");
    expect(JSON.stringify(result)).not.toContain("Fails in");
  });

  it("handles null assignees and body", () => {
    const raw = makeRaw({
      issue: { ...makeRaw().issue, assignees: null, assignee: null, body: null },
    });
    const result = normalizeIssue(raw);
    expect(result.status).toBe("likely_unclaimed");
    expect(result.wipSignals).toBeUndefined();
    expect(result.codeAreas).toBeUndefined();
  });

  it("passes through languages from raw", () => {
    const raw = makeRaw({ languages: ["TypeScript", "JavaScript"] });
    const result = normalizeIssue(raw);
    expect(result.languages).toEqual(["TypeScript", "JavaScript"]);
  });
});
