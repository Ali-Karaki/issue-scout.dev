import { describe, it, expect } from "vitest";
import { buildSitemap } from "../sitemap";
import { PROJECTS } from "../projects.config";
import robots from "@/app/robots";

describe("buildSitemap", () => {
  it("lists indexable pages only, with lastModified from data", () => {
    const p1 = PROJECTS[0]!.id;
    const p2 = PROJECTS[1]!.id;
    const map = buildSitemap(
      { [p1]: "2026-01-02T00:00:00.000Z", [p2]: "2026-03-04T00:00:00.000Z" },
      "2026-02-01T00:00:00.000Z"
    );
    const urls = map.map((e) => new URL(e.url).pathname);
    expect(urls).toContain("/issues");
    expect(urls).toContain("/projects");
    expect(urls).toContain("/leaderboard");
    expect(urls).not.toContain("/watchlist");
    expect(urls).not.toContain("/me");
    expect(map).toHaveLength(4 + PROJECTS.length);
    const byPath = Object.fromEntries(map.map((e) => [new URL(e.url).pathname, e]));
    expect(byPath[`/project/${p1}`]!.lastModified).toBe("2026-01-02T00:00:00.000Z");
    expect(byPath["/issues"]!.lastModified).toBe("2026-03-04T00:00:00.000Z");
    expect(byPath["/leaderboard"]!.lastModified).toBe("2026-02-01T00:00:00.000Z");
    expect(byPath[`/project/${PROJECTS[2]!.id}`]!.lastModified).toBeUndefined();
  });

  it("omits lastModified instead of inventing one when data is unavailable", () => {
    expect(buildSitemap(null, null).every((e) => e.lastModified === undefined)).toBe(true);
  });
});

describe("robots", () => {
  it("keeps API routes out except the digest feed", () => {
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules;
    expect(rule.disallow).toEqual(["/api/"]);
    expect(rule.allow).toEqual(["/", "/api/digest"]);
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/);
  });
});
