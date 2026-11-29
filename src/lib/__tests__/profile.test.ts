import { describe, it, expect } from "vitest";
import {
  buildPrSearchUrl,
  computeContributions,
  computeTopLanguages,
  isValidGitHubUsername,
  normalizeUsernameInput,
  repoFromRepositoryUrl,
} from "../profile";
import type { ProjectConfig } from "../projects.config";

const NOW = Date.parse("2026-06-01T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();

describe("isValidGitHubUsername", () => {
  it.each(["a", "octocat", "Ali-Karaki", "a1-b2-c3", "0", "x".repeat(39), "A-B"])(
    "accepts %s",
    (u) => expect(isValidGitHubUsername(u)).toBe(true)
  );

  it.each([
    "",
    "x".repeat(40),
    "-leading",
    "trailing-",
    "double--hyphen",
    "under_score",
    "dot.name",
    "space name",
    "slash/name",
    "../etc",
    "name%20",
    "ümlaut",
    "-",
    "a\n",
  ])("rejects %j", (u) => expect(isValidGitHubUsername(u)).toBe(false));

  it("rejects non-strings", () => {
    expect(isValidGitHubUsername(undefined)).toBe(false);
    expect(isValidGitHubUsername(null)).toBe(false);
    expect(isValidGitHubUsername(42)).toBe(false);
    expect(isValidGitHubUsername(["octocat"])).toBe(false);
  });
});

describe("normalizeUsernameInput", () => {
  it("trims and strips @", () => {
    expect(normalizeUsernameInput("  @octocat ")).toBe("octocat");
  });
  it("extracts login from a profile URL", () => {
    expect(normalizeUsernameInput("https://github.com/octocat")).toBe("octocat");
    expect(normalizeUsernameInput("github.com/octocat/")).toBe("octocat");
  });
  it("leaves repo URLs alone (then fails validation)", () => {
    const v = normalizeUsernameInput("https://github.com/octocat/hello");
    expect(isValidGitHubUsername(v)).toBe(false);
  });
});

describe("computeTopLanguages", () => {
  it("returns [] for non-array or empty input", () => {
    expect(computeTopLanguages(null, NOW)).toEqual([]);
    expect(computeTopLanguages({}, NOW)).toEqual([]);
    expect(computeTopLanguages([], NOW)).toEqual([]);
  });

  it("ignores forks, missing languages and malformed entries", () => {
    const langs = computeTopLanguages(
      [
        { fork: true, language: "Rust", pushed_at: daysAgo(1) },
        { language: null, pushed_at: daysAgo(1) },
        { language: "  ", pushed_at: daysAgo(1) },
        null,
        "junk",
        { language: "Go", pushed_at: daysAgo(1) },
      ],
      NOW
    );
    expect(langs).toEqual([{ language: "Go", share: 1, repos: 1 }]);
  });

  it("weights recent pushes and stars higher", () => {
    const langs = computeTopLanguages(
      [
        { language: "Python", pushed_at: daysAgo(2000) },
        { language: "Python", pushed_at: daysAgo(2000) },
        { language: "TypeScript", pushed_at: daysAgo(10), stargazers_count: 99 },
      ],
      NOW
    );
    expect(langs[0].language).toBe("TypeScript");
    expect(langs[1]).toMatchObject({ language: "Python", repos: 2 });
    const sum = langs.reduce((s, l) => s + l.share, 0);
    expect(sum).toBeCloseTo(1, 2);
  });

  it("handles invalid dates and negative stars", () => {
    const langs = computeTopLanguages(
      [{ language: "C", pushed_at: "not-a-date", stargazers_count: -5 }],
      NOW
    );
    expect(langs).toEqual([{ language: "C", share: 1, repos: 1 }]);
  });

  it("is deterministic on ties (alphabetical) and respects limit", () => {
    const repos = ["Zig", "Ada", "Go"].map((language) => ({
      language,
      pushed_at: daysAgo(1),
    }));
    expect(computeTopLanguages(repos, NOW, 2).map((l) => l.language)).toEqual(["Ada", "Go"]);
  });
});

describe("repoFromRepositoryUrl", () => {
  it("parses and lowercases", () => {
    expect(repoFromRepositoryUrl("https://api.github.com/repos/Facebook/React")).toBe(
      "facebook/react"
    );
  });
  it("returns null for junk", () => {
    expect(repoFromRepositoryUrl(undefined)).toBeNull();
    expect(repoFromRepositoryUrl("https://example.com")).toBeNull();
  });
});

describe("buildPrSearchUrl", () => {
  it("builds a GitHub search URL with all repos", () => {
    const url = buildPrSearchUrl("octocat", ["a/b", "c/d"]);
    expect(url.startsWith("https://github.com/search?q=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("is:pr author:octocat repo:a/b repo:c/d");
    expect(url.endsWith("&type=pullrequests")).toBe(true);
  });
});

describe("computeContributions", () => {
  const projects: ProjectConfig[] = [
    { id: "p1", name: "Alpha", description: "", repos: ["org/alpha", "org/alpha-docs"] },
    { id: "p2", name: "Beta", description: "", repos: ["Org/Beta"] },
  ];
  const pr = (
    repo: string,
    state: string,
    merged_at?: string | null,
    updated_at = daysAgo(1)
  ) => ({
    state,
    repository_url: `https://api.github.com/repos/${repo}`,
    updated_at,
    pull_request: merged_at === undefined ? {} : { merged_at },
  });

  it("returns empty for non-array", () => {
    expect(computeContributions("u", null, projects)).toEqual({
      contributions: [],
      mergeStatusUnknown: false,
    });
  });

  it("counts open, merged and closed per project, ignoring untracked repos", () => {
    const { contributions, mergeStatusUnknown } = computeContributions(
      "u",
      [
        pr("org/alpha", "open", null),
        pr("org/alpha", "closed", "2026-01-01T00:00:00Z"),
        pr("org/alpha-docs", "closed", "2026-01-02T00:00:00Z"),
        pr("org/alpha", "closed", null),
        pr("org/beta", "open", null),
        pr("someone/else", "closed", "2026-01-01T00:00:00Z"),
      ],
      projects
    );
    expect(mergeStatusUnknown).toBe(false);
    expect(contributions).toHaveLength(2);
    expect(contributions[0]).toMatchObject({
      projectId: "p1",
      projectName: "Alpha",
      merged: 2,
      open: 1,
      closed: 1,
      total: 4,
    });
    expect(contributions[1]).toMatchObject({ projectId: "p2", open: 1, total: 1 });
    expect(decodeURIComponent(contributions[0].searchUrl)).toContain(
      "repo:org/alpha repo:org/alpha-docs"
    );
  });

  it("flags missing merged_at and counts as closed", () => {
    const { contributions, mergeStatusUnknown } = computeContributions(
      "u",
      [
        pr("org/alpha", "closed"),
        { state: "closed", repository_url: "https://api.github.com/repos/org/alpha" },
      ],
      projects
    );
    expect(mergeStatusUnknown).toBe(true);
    expect(contributions[0]).toMatchObject({ merged: 0, closed: 2, total: 2 });
  });

  it("leaves lastActivityAt null when no item has a valid date", () => {
    const { contributions } = computeContributions(
      "u",
      [{ state: "open", repository_url: "https://api.github.com/repos/org/beta" }],
      projects
    );
    expect(contributions[0].lastActivityAt).toBeNull();
  });

  it("tracks the latest valid updated_at", () => {
    const { contributions } = computeContributions(
      "u",
      [
        pr("org/alpha", "open", null, daysAgo(5)),
        pr("org/alpha", "open", null, daysAgo(1)),
        pr("org/alpha", "open", null, "garbage"),
      ],
      projects
    );
    expect(contributions[0].lastActivityAt).toBe(daysAgo(1));
  });

  it("skips malformed items", () => {
    const { contributions } = computeContributions(
      "u",
      [null, 1, {}, { repository_url: 5 }],
      projects
    );
    expect(contributions).toEqual([]);
  });

  it("uses real PROJECTS by default", () => {
    const { contributions } = computeContributions("u", [pr("facebook/react", "open", null)]);
    expect(contributions[0].projectId).toBe("facebook-react");
  });
});
