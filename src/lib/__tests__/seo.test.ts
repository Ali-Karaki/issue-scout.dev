import { describe, it, expect } from "vitest";
import {
  absoluteUrl,
  breadcrumbJsonLd,
  countsSentence,
  issueListJsonLd,
  pageMetadata,
  projectDescription,
  projectSourceCodeJsonLd,
  serializeJsonLd,
  websiteJsonLd,
} from "../seo";
import { SITE_URL } from "../constants";
import type { NormalizedIssue } from "../types";

const base = SITE_URL.replace(/\/+$/, "");

describe("absoluteUrl", () => {
  it("joins paths onto the site URL", () => {
    expect(absoluteUrl("/")).toBe(base);
    expect(absoluteUrl("/issues")).toBe(`${base}/issues`);
    expect(absoluteUrl("projects")).toBe(`${base}/projects`);
  });
});

describe("pageMetadata", () => {
  it("sets a canonical URL, OpenGraph and Twitter cards with the default image", () => {
    const m = pageMetadata({ title: "Issues", description: "d", path: "/issues" });
    expect(m.alternates?.canonical).toBe(`${base}/issues`);
    expect(m.openGraph).toMatchObject({ url: `${base}/issues`, title: "Issues | IssueScout", siteName: "IssueScout" });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: "Issues | IssueScout" });
    expect(JSON.stringify(m.openGraph)).toContain("/opengraph-image");
  });

  it("leaves the image to the segment's own opengraph-image when asked", () => {
    const m = pageMetadata({ title: "x", description: "d", path: "/project/a", ownImage: true });
    expect(JSON.stringify(m.openGraph)).not.toContain("images");
    expect(JSON.stringify(m.twitter)).not.toContain("images");
  });

  it("adds feeds as atom alternates", () => {
    const m = pageMetadata({ title: "x", description: "d", path: "/", feeds: [{ url: "/api/digest", title: "t" }] });
    expect(m.alternates?.types).toEqual({ "application/atom+xml": [{ url: "/api/digest", title: "t" }] });
  });
});

describe("project descriptions", () => {
  it("formats counts", () => {
    expect(countsSentence({ total: 1234, unclaimed: 1 })).toBe("1,234 open issues, 1 likely unclaimed.");
    expect(countsSentence({ total: 1, unclaimed: 0 })).toBe("1 open issue, 0 likely unclaimed.");
    expect(countsSentence(undefined)).toBe("");
  });

  it("includes counts when known and ends the description with a period", () => {
    expect(projectDescription({ name: "React", description: "UI library" }, { total: 5, unclaimed: 2 })).toBe(
      "Open React issues that likely aren't being worked on yet. 5 open issues, 2 likely unclaimed. UI library."
    );
    expect(projectDescription({ name: "React", description: "" })).toBe(
      "Open React issues that likely aren't being worked on yet."
    );
  });
});

describe("JSON-LD", () => {
  it("escapes characters that could close the script tag", () => {
    const out = serializeJsonLd({ name: "</script><script>alert(1)</script> & co" });
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(JSON.parse(out)).toEqual({ name: "</script><script>alert(1)</script> & co" });
  });

  it("describes the site with a SearchAction into /issues?q=", () => {
    const graph = websiteJsonLd()["@graph"] as Record<string, unknown>[];
    const site = graph.find((n) => n["@type"] === "WebSite")!;
    expect(JSON.stringify(site)).toContain(`${base}/issues?q={search_term_string}`);
    expect(site["potentialAction"]).toMatchObject({ "query-input": "required name=search_term_string" });
    expect(graph.some((n) => n["@type"] === "Organization")).toBe(true);
  });

  it("numbers list items across pages", () => {
    const issues = [1, 2].map(
      (n) => ({ id: `o/r#${n}`, number: n, title: `T${n}`, url: `https://github.com/o/r/issues/${n}`, repo: "o/r" }) as NormalizedIssue
    );
    const list = issueListJsonLd(issues, { name: "Issues", path: "/issues", offset: 50, total: 120 });
    expect(list).toMatchObject({ "@type": "ItemList", numberOfItems: 120, url: `${base}/issues` });
    expect(list.itemListElement).toEqual([
      { "@type": "ListItem", position: 51, url: issues[0]!.url, name: "T1" },
      { "@type": "ListItem", position: 52, url: issues[1]!.url, name: "T2" },
    ]);
  });

  it("builds breadcrumbs with absolute item URLs", () => {
    expect(breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Projects", path: "/projects" }]).itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: base },
      { "@type": "ListItem", position: 2, name: "Projects", item: `${base}/projects` },
    ]);
  });

  it("emits SoftwareSourceCode per repository", () => {
    const out = projectSourceCodeJsonLd({ name: "X", description: "d", repos: ["a/b", "a/c"] });
    expect(out.map((o) => o.codeRepository)).toEqual(["https://github.com/a/b", "https://github.com/a/c"]);
    expect(out[0]).toMatchObject({ "@type": "SoftwareSourceCode", name: "a/b" });
  });
});
