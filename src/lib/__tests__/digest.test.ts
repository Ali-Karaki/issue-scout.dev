// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import {
  buildAtomFeed,
  buildDigestPath,
  buildDigestQuery,
  escapeXml,
  parseDigestParams,
  selectDigestIssues,
  DEFAULT_DIGEST_LIMIT,
  MAX_DIGEST_LIMIT,
  type DigestParams,
} from "../digest";
import type { NormalizedIssue } from "../types";

const NOW = Date.parse("2026-11-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

let seq = 0;
function issue(overrides: Partial<NormalizedIssue> = {}): NormalizedIssue {
  seq++;
  return {
    id: `owner/repo#${seq}`,
    number: seq,
    title: `Issue ${seq}`,
    url: `https://github.com/owner/repo/issues/${seq}`,
    repo: "owner/repo",
    project: "proj-a",
    labels: ["bug"],
    languages: ["TypeScript"],
    state: "open",
    comments: 1,
    updatedAt: iso(NOW - DAY),
    createdAt: iso(NOW - 2 * DAY),
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "No linked PRs.",
    ...overrides,
  };
}

const ALL: DigestParams = { projects: [], tech: [], beginner: false, limit: 30 };

function parseFeed(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
}

/** Every '&' in the document must start a predefined entity; no raw '<' inside text. */
function expectStrictlyEscaped(xml: string) {
  expect(xml).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos);)/);
  const body = xml.replace(/^<\?xml[^>]*\?>/, "");
  for (const m of body.matchAll(/>([^<]*)</g)) {
    expect(m[1]).not.toMatch(/[<>]/);
  }
}

describe("parseDigestParams", () => {
  const ids = ["proj-a", "proj-b"];

  it("defaults to all projects, no filters, default limit", () => {
    const r = parseDigestParams(new URLSearchParams(""), ids);
    expect(r).toEqual({
      ok: true,
      params: { projects: [], tech: [], beginner: false, limit: DEFAULT_DIGEST_LIMIT },
    });
  });

  it("parses comma lists and repeated params, trimming and deduping", () => {
    const r = parseDigestParams(
      new URLSearchParams("project=proj-a, proj-b,&project=proj-a&tech=Go,go,Rust&beginner=1"),
      ids
    );
    expect(r.ok && r.params).toEqual({
      projects: ["proj-a", "proj-b"],
      tech: ["Go", "Rust"],
      beginner: true,
      limit: DEFAULT_DIGEST_LIMIT,
    });
  });

  it("rejects unknown projects", () => {
    const r = parseDigestParams(new URLSearchParams("project=proj-a,evil"), ids);
    expect(r).toEqual({ ok: false, error: "Invalid project" });
  });

  it("rejects oversized tech values and lists", () => {
    expect(
      parseDigestParams(new URLSearchParams(`tech=${"x".repeat(65)}`), ids).ok
    ).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`).join(",");
    expect(parseDigestParams(new URLSearchParams(`tech=${many}`), ids).ok).toBe(false);
  });

  it("treats only 1/true as beginner", () => {
    for (const [v, want] of [["1", true], ["true", true], ["0", false], ["yes", false]] as const) {
      const r = parseDigestParams(new URLSearchParams(`beginner=${v}`), ids);
      expect(r.ok && r.params.beginner).toBe(want);
    }
  });

  it("clamps limit and ignores garbage", () => {
    const get = (q: string) => {
      const r = parseDigestParams(new URLSearchParams(q), ids);
      return r.ok ? r.params.limit : -1;
    };
    expect(get("limit=5")).toBe(5);
    expect(get("limit=0")).toBe(1);
    expect(get("limit=100000")).toBe(MAX_DIGEST_LIMIT);
    expect(get("limit=abc")).toBe(DEFAULT_DIGEST_LIMIT);
  });
});

describe("selectDigestIssues", () => {
  it("returns empty for empty input", () => {
    expect(selectDigestIssues([], ALL, NOW)).toEqual([]);
  });

  it("keeps only issues created or updated within the last 7 days", () => {
    const fresh = issue({ updatedAt: iso(NOW - 6 * DAY), createdAt: iso(NOW - 60 * DAY) });
    const newlyCreated = issue({ createdAt: iso(NOW - DAY), updatedAt: iso(NOW - 60 * DAY) });
    const edge = issue({ updatedAt: iso(NOW - 7 * DAY), createdAt: iso(NOW - 30 * DAY) });
    const old = issue({ updatedAt: iso(NOW - 7 * DAY - 1), createdAt: iso(NOW - 30 * DAY) });
    const ids = selectDigestIssues([fresh, newlyCreated, edge, old], ALL, NOW).map((i) => i.id);
    expect(ids).toContain(fresh.id);
    expect(ids).toContain(newlyCreated.id);
    expect(ids).toContain(edge.id);
    expect(ids).not.toContain(old.id);
  });

  it("only includes likely-unclaimed issues", () => {
    const a = issue();
    const wip = issue({ status: "possible_wip" });
    const stale = issue({ status: "stale" });
    expect(selectDigestIssues([a, wip, stale], ALL, NOW).map((i) => i.id)).toEqual([a.id]);
  });

  it("filters by project, tech (case-insensitive) and beginner", () => {
    const a = issue({ project: "proj-a", languages: ["Go"], isBeginnerFriendly: true });
    const b = issue({ project: "proj-b", languages: ["Rust"] });
    const c = issue({ project: "proj-a", languages: ["TypeScript"] });
    const run = (p: Partial<DigestParams>) =>
      selectDigestIssues([a, b, c], { ...ALL, ...p }, NOW).map((i) => i.id).sort();
    expect(run({ projects: ["proj-a"] })).toEqual([a.id, c.id].sort());
    expect(run({ tech: ["go"] })).toEqual([a.id]);
    expect(run({ beginner: true })).toEqual([a.id]);
    expect(run({ projects: ["proj-b"], beginner: true })).toEqual([]);
  });

  it("caps the result at the limit", () => {
    const many = Array.from({ length: 50 }, () => issue());
    expect(selectDigestIssues(many, { ...ALL, limit: 30 }, NOW)).toHaveLength(30);
  });

  it("skips malformed entries and unparseable dates", () => {
    const good = issue();
    const badDates = issue({ updatedAt: "not a date", createdAt: "" });
    const onlyCreated = issue({
      updatedAt: undefined as unknown as string,
      createdAt: iso(NOW - DAY),
    });
    const input: unknown[] = [null, 42, "x", { id: "x" }, good, badDates, onlyCreated];
    const ids = selectDigestIssues(input, ALL, NOW).map((i) => i.id);
    expect(ids.sort()).toEqual([good.id, onlyCreated.id].sort());
  });

  it("tolerates missing optional fields such as languages", () => {
    const noLangs = issue({ languages: undefined as unknown as string[] });
    expect(selectDigestIssues([noLangs], ALL, NOW)).toHaveLength(1);
    expect(selectDigestIssues([noLangs], { ...ALL, tech: ["Go"] }, NOW)).toHaveLength(0);
  });
});

describe("buildDigestQuery / buildDigestPath", () => {
  it("is empty without filters", () => {
    expect(buildDigestQuery({})).toBe("");
    expect(buildDigestPath({})).toBe("/api/digest");
  });

  it("is canonical regardless of input order", () => {
    const a = buildDigestQuery({ projects: ["b", "a"], tech: ["Rust", "Go"], beginner: true });
    const b = buildDigestQuery({ projects: ["a", "b", "a"], tech: ["Go", "Rust"], beginner: true });
    expect(a).toBe(b);
    expect(a).toBe("project=a%2Cb&tech=Go%2CRust&beginner=1");
  });

  it("round-trips through parseDigestParams", () => {
    const path = buildDigestPath({ projects: ["proj-a"], tech: ["C++", "C#"], beginner: true });
    const qs = new URL(path, "https://x.test").searchParams;
    const r = parseDigestParams(qs, ["proj-a"]);
    expect(r.ok && r.params).toMatchObject({
      projects: ["proj-a"],
      tech: ["C#", "C++"],
      beginner: true,
    });
  });
});

describe("escapeXml", () => {
  it("escapes the five XML special characters", () => {
    expect(escapeXml(`<a href="x">Tom & Jerry's</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&apos;s&lt;/a&gt;"
    );
  });

  it("strips characters that are illegal in XML 1.0", () => {
    expect(escapeXml("a\u0000b\u0008c\u001Fd￾e\uD800f")).toBe("abcdef");
    expect(escapeXml("tab\tnl\ncr\r")).toBe("tab\tnl\ncr\r");
    expect(escapeXml("emoji 🦞")).toBe("emoji 🦞");
  });

  it("handles null and undefined", () => {
    expect(escapeXml(null)).toBe("");
    expect(escapeXml(undefined)).toBe("");
  });
});

describe("buildAtomFeed", () => {
  const site = "https://issuescout.test/";

  it("builds a valid empty feed", () => {
    const xml = buildAtomFeed({ issues: [], params: ALL, now: NOW, siteUrl: site });
    const doc = parseFeed(xml);
    const feed = doc.documentElement;
    expect(feed.tagName).toBe("feed");
    expect(feed.getAttribute("xmlns")).toBe("http://www.w3.org/2005/Atom");
    expect(feed.getElementsByTagName("entry")).toHaveLength(0);
    expect(doc.querySelector("feed > id")?.textContent).toBe("https://issuescout.test/api/digest");
    expect(doc.querySelector("feed > updated")?.textContent).toBe(iso(NOW));
    expect(doc.querySelector("feed > author > name")?.textContent).toBe("IssueScout");
    expect(doc.querySelector('feed > link[rel="self"]')?.getAttribute("href")).toBe(
      "https://issuescout.test/api/digest"
    );
  });

  it("includes required entry elements and uses the newest update for feed updated", () => {
    const a = issue({ updatedAt: iso(NOW - 3 * DAY) });
    const b = issue({ updatedAt: iso(NOW - DAY) });
    const doc = parseFeed(buildAtomFeed({ issues: [a, b], params: ALL, now: NOW, siteUrl: site }));
    expect(doc.querySelector("feed > updated")?.textContent).toBe(iso(NOW - DAY));
    const entries = [...doc.getElementsByTagName("entry")];
    expect(entries).toHaveLength(2);
    const e = entries[0]!;
    expect(e.querySelector("id")?.textContent).toBe(a.url);
    expect(e.querySelector("title")?.textContent).toBe(`${a.title} (owner/repo#${a.number})`);
    expect(e.querySelector("link")?.getAttribute("href")).toBe(a.url);
    expect(e.querySelector("updated")?.textContent).toBe(a.updatedAt);
    expect(e.querySelector("published")?.textContent).toBe(a.createdAt);
    expect(e.querySelector("summary")?.textContent).toContain("owner/repo #");
    expect(e.querySelector("category")?.getAttribute("term")).toBe("bug");
  });

  it("escapes hostile titles, labels, summaries and URLs so they round-trip", () => {
    const nasty = `</title><script>alert("x")</script> & 'q' ]]>`;
    const i = issue({
      title: nasty,
      labels: [`a"b<c>&d`],
      explanation: "<b>bold</b> & more",
      url: "https://github.com/owner/repo/issues/1?a=1&b=2",
    });
    const xml = buildAtomFeed({ issues: [i], params: ALL, now: NOW, siteUrl: site });
    expectStrictlyEscaped(xml);
    expect(xml).not.toContain("<script>");
    const doc = parseFeed(xml);
    const entry = doc.getElementsByTagName("entry")[0]!;
    expect(entry.querySelector("title")?.textContent).toBe(`${nasty} (owner/repo#${i.number})`);
    expect(entry.querySelector("category")?.getAttribute("term")).toBe(`a"b<c>&d`);
    expect(entry.querySelector("summary")?.textContent).toContain("<b>bold</b> & more");
    expect(entry.querySelector("link")?.getAttribute("href")).toBe(
      "https://github.com/owner/repo/issues/1?a=1&b=2"
    );
  });

  it("replaces non-http issue URLs with a safe fallback", () => {
    const i = issue({ url: "javascript:alert(1)" });
    const xml = buildAtomFeed({ issues: [i], params: ALL, now: NOW, siteUrl: site });
    expect(xml).not.toContain("javascript:");
    expect(xml).toContain('href="https://issuescout.test/issues"');
  });

  it("falls back for empty titles and missing dates", () => {
    const i = issue({
      title: "",
      updatedAt: "garbage",
      createdAt: iso(NOW - 2 * DAY),
      labels: [],
      explanation: "",
    });
    const doc = parseFeed(buildAtomFeed({ issues: [i], params: ALL, now: NOW, siteUrl: site }));
    const e = doc.getElementsByTagName("entry")[0]!;
    expect(e.querySelector("title")?.textContent).toBe(
      `owner/repo #${i.number} (owner/repo#${i.number})`
    );
    expect(e.querySelector("updated")?.textContent).toBe(iso(NOW - 2 * DAY));
    expect(e.getElementsByTagName("category")).toHaveLength(0);
  });

  it("reflects filters in title, self link and alternate page", () => {
    const params = { projects: ["proj-a"], tech: ["Go"], beginner: true };
    const doc = parseFeed(
      buildAtomFeed({
        issues: [],
        params,
        now: NOW,
        siteUrl: site,
        projectNames: { "proj-a": "Project A & Co" },
      })
    );
    expect(doc.querySelector("feed > title")?.textContent).toBe(
      "IssueScout weekly digest · Project A & Co · Go · beginner-friendly"
    );
    expect(doc.querySelector('feed > link[rel="self"]')?.getAttribute("href")).toBe(
      "https://issuescout.test/api/digest?project=proj-a&tech=Go&beginner=1"
    );
    const alt = doc.querySelector('feed > link[rel="alternate"]')?.getAttribute("href") ?? "";
    expect(alt.startsWith("https://issuescout.test/project/proj-a?")).toBe(true);
    expect(alt).toContain("beginnerOnly=1");
    expect(alt).toContain("status=likely_unclaimed");
  });

  it("links multi-project feeds to the issues page", () => {
    const doc = parseFeed(
      buildAtomFeed({
        issues: [],
        params: { projects: ["a", "b"], tech: [], beginner: false },
        now: NOW,
        siteUrl: site,
      })
    );
    const alt = doc.querySelector('feed > link[rel="alternate"]')?.getAttribute("href") ?? "";
    expect(alt).toBe("https://issuescout.test/issues?project=a&project=b&status=likely_unclaimed");
  });
});
