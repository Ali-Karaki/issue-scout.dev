import { describe, it, expect } from "vitest";
import {
  extractReferences,
  stripNonProse,
  MAX_REFERENCES,
} from "../references";

const REPO = "owner/repo";

function refs(body: string, self?: number) {
  return extractReferences(body, REPO, self).map(
    (r) => `${r.kind}:${r.repo}#${r.number}`
  );
}

describe("extractReferences - positive", () => {
  it("extracts same-repo #123", () => {
    expect(refs("See #123 for context")).toEqual(["reference:owner/repo#123"]);
  });

  it("extracts owner/repo#123", () => {
    expect(refs("Related to facebook/react#456.")).toEqual([
      "reference:facebook/react#456",
    ]);
  });

  it("extracts full issue URLs, with trailing punctuation and anchors", () => {
    expect(
      refs(
        "See https://github.com/vercel/next.js/issues/789. Also (https://github.com/a/b/issues/5#issuecomment-1)"
      )
    ).toEqual(["reference:vercel/next.js#789", "reference:a/b#5"]);
  });

  it("ignores pull request URLs", () => {
    expect(refs("Fixed by https://github.com/a/b/pull/12")).toEqual([]);
  });

  it("normalizes same-repo owner/repo and URL refs to the current repo", () => {
    expect(
      refs("Owner/Repo#7 and https://github.com/OWNER/repo/issues/7")
    ).toEqual(["reference:owner/repo#7"]);
  });

  it("detects duplicate markers", () => {
    expect(refs("Duplicate of #12")).toEqual(["duplicate:owner/repo#12"]);
    expect(refs("dupe of #13")).toEqual(["duplicate:owner/repo#13"]);
    expect(refs("Possibly the same as a/b#14")).toEqual(["duplicate:a/b#14"]);
    expect(refs("This duplicates #15")).toEqual(["duplicate:owner/repo#15"]);
    expect(refs("Possible duplicate: #16")).toEqual(["duplicate:owner/repo#16"]);
    expect(
      refs("duplicate of https://github.com/x/y/issues/17")
    ).toEqual(["duplicate:x/y#17"]);
    expect(refs("Duplicate of [#18](https://github.com/owner/repo/issues/18)")).toEqual([
      "duplicate:owner/repo#18",
    ]);
  });

  it("ignores negated duplicate markers", () => {
    expect(refs("This is not a duplicate of #12")).toEqual([
      "reference:owner/repo#12",
    ]);
    expect(refs("Not the same as #9")).toEqual(["reference:owner/repo#9"]);
  });

  it("puts duplicates first and upgrades a repeated ref to duplicate", () => {
    expect(refs("Mentioned #1 and #2. Actually a duplicate of #2.")).toEqual([
      "duplicate:owner/repo#2",
      "reference:owner/repo#1",
    ]);
  });

  it("caps the number of references", () => {
    const body = Array.from({ length: 20 }, (_, i) => `#${i + 1}`).join(" ");
    expect(extractReferences(body, REPO)).toHaveLength(MAX_REFERENCES);
  });

  it("skips self references", () => {
    expect(refs("This is #42, see #43", 42)).toEqual(["reference:owner/repo#43"]);
  });
});

describe("extractReferences - negative", () => {
  it("returns [] for empty/missing/malformed input", () => {
    expect(extractReferences(null, REPO)).toEqual([]);
    expect(extractReferences(undefined, REPO)).toEqual([]);
    expect(extractReferences("", REPO)).toEqual([]);
    expect(extractReferences(123 as unknown as string, REPO)).toEqual([]);
    expect(extractReferences("#12", "")).toEqual([]);
  });

  it("ignores headings, hex colours and version-like strings", () => {
    expect(refs("# Title\n## 1. Steps\n### Expected")).toEqual([]);
    expect(refs("color: #fff; background: #1a2b3c; border: #000")).toEqual([]);
    expect(refs("Broken since v1.2#3 and build 4.5#6")).toEqual([]);
  });

  it("ignores html entities, mentions and in-word hashes", () => {
    expect(refs("&#123; foo#12 @#5 C#7")).toEqual([]);
  });

  it("ignores code blocks, inline code and HTML comments", () => {
    const body = [
      "<!-- Please search #1 before filing -->",
      "```js",
      "const x = arr[#2];",
      "// see #3",
      "```",
      "Use `#4` in config",
      "~~~",
      "#5",
      "~~~",
      "Real ref #6",
    ].join("\n");
    expect(refs(body)).toEqual(["reference:owner/repo#6"]);
  });

  it("treats an unclosed fence as code to the end", () => {
    expect(refs("Before #1\n```\n#2\n#3")).toEqual(["reference:owner/repo#1"]);
  });

  it("ignores anchors in non-GitHub URLs and non-issue GitHub URLs", () => {
    expect(
      refs(
        "https://example.com/page#123 https://github.com/a/b/blob/main/x.md#L10 https://github.com/a/b/discussions/5"
      )
    ).toEqual([]);
  });

  it("ignores leading-zero and oversized numbers", () => {
    expect(refs("#0 #007 #123456789")).toEqual([]);
  });
});

describe("stripNonProse", () => {
  it("keeps prose lines", () => {
    expect(stripNonProse("a\nb")).toBe("a\nb");
  });

  it("handles a huge body quickly", () => {
    const body = "word #1 ".repeat(50_000);
    const start = performance.now();
    extractReferences(body, REPO);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
