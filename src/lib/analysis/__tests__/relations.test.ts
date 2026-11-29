import { describe, it, expect } from "vitest";
import {
  annotateRelations,
  buildRepoProjectIndex,
  resolveRelated,
} from "../relations";
import { normalizeIssue } from "../normalize";
import type { RawIssueWithPrCount } from "../../github";
import { PROJECTS } from "../../projects.config";

const index = buildRepoProjectIndex([
  { id: "proj-a", repos: ["org/alpha", "org/alpha-docs"] },
  { id: "proj-b", repos: ["Other/Beta"] },
]);

let n = 0;
function raw(
  overrides: Partial<RawIssueWithPrCount["issue"]> = {},
  repo = "org/alpha",
  project = "proj-a"
): RawIssueWithPrCount {
  n += 1;
  const number = overrides.number ?? n;
  return {
    issue: {
      number,
      title: `Distinct title ${n}`,
      state: "open",
      created_at: new Date(Date.UTC(2024, 0, 1) + n * 1000).toISOString(),
      updated_at: new Date().toISOString(),
      html_url: `https://github.com/${repo}/issues/${number}`,
      comments: 0,
      labels: [],
      ...overrides,
    },
    repo,
    project,
    matchedOpenPrs: 0,
    languages: [],
  };
}

describe("resolveRelated (cross-project)", () => {
  it("flags refs to a repo of a different tracked project", () => {
    expect(
      resolveRelated([{ repo: "other/beta", number: 3, kind: "reference" }], "proj-a", index)
    ).toEqual([
      { repo: "Other/Beta", number: 3, kind: "reference", crossProject: true, project: "proj-b" },
    ]);
  });

  it("does not flag refs within the same project (other repo) or untracked repos", () => {
    expect(
      resolveRelated(
        [
          { repo: "org/alpha-docs", number: 1, kind: "reference" },
          { repo: "random/untracked", number: 2, kind: "duplicate" },
        ],
        "proj-a",
        index
      )
    ).toEqual([
      { repo: "org/alpha-docs", number: 1, kind: "reference" },
      { repo: "random/untracked", number: 2, kind: "duplicate" },
    ]);
  });

  it("default index covers every configured repo", () => {
    const def = buildRepoProjectIndex();
    for (const p of PROJECTS) {
      for (const r of p.repos) expect(def.get(r.toLowerCase())?.repo).toBe(r);
    }
  });
});

describe("annotateRelations", () => {
  it("adds related and duplicateOf from bodies without storing the body", () => {
    const raws = [
      raw({ number: 10, body: "Duplicate of #11. Also see other/beta#5 and https://github.com/org/alpha-docs/issues/2" }),
      raw({ number: 11, body: null }),
    ];
    const out = annotateRelations(raws, raws.map(normalizeIssue), index);
    expect(out[0]!.duplicateOf).toEqual({ repo: "org/alpha", number: 11, reason: "marker" });
    expect(out[0]!.related).toEqual([
      { repo: "org/alpha", number: 11, kind: "duplicate" },
      { repo: "Other/Beta", number: 5, kind: "reference", crossProject: true, project: "proj-b" },
      { repo: "org/alpha-docs", number: 2, kind: "reference" },
    ]);
    expect(out[1]!.related).toBeUndefined();
    expect(out[1]!.duplicateOf).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("Also see");
    expect(JSON.stringify(out)).not.toContain("body");
  });

  it("returns issues unchanged (same objects) when nothing is related", () => {
    const raws = [raw({ body: "No refs here" }), raw({})];
    const issues = raws.map(normalizeIssue);
    const out = annotateRelations(raws, issues, index);
    expect(out[0]).toBe(issues[0]);
    expect(out[1]).toBe(issues[1]);
    expect("related" in out[0]!).toBe(false);
  });

  it("detects title duplicates within a repo", () => {
    const raws = [
      raw({ title: "Crash when opening large markdown files in editor" }),
      raw({ title: "Crash opening large markdown files in the editor" }),
    ];
    const out = annotateRelations(raws, raws.map(normalizeIssue), index);
    expect(out[0]!.duplicateOf).toBeUndefined();
    expect(out[1]!.duplicateOf).toEqual({
      repo: "org/alpha",
      number: raws[0]!.issue.number,
      reason: "title",
    });
  });

  it("tolerates mismatched arrays and malformed bodies", () => {
    const raws = [raw({ body: 42 as unknown as string })];
    const issues = raws.map(normalizeIssue);
    expect(annotateRelations(raws, issues, index)).toEqual(issues);
    expect(annotateRelations([], issues, index)).toEqual(issues);
  });
});
