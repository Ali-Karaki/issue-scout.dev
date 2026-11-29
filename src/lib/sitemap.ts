import type { MetadataRoute } from "next";
import { PROJECTS } from "./projects.config";
import { absoluteUrl } from "./seo";
import type { ProjectLastModified } from "./api/issues-page";

function latest(values: (string | null | undefined)[]): string | undefined {
  let best: string | undefined;
  for (const v of values) {
    if (v && Number.isFinite(Date.parse(v)) && (!best || Date.parse(v) > Date.parse(best))) {
      best = v;
    }
  }
  return best;
}

/**
 * Indexable pages only (/watchlist and /me are personal, noindex pages).
 * lastModified comes from the data (latest issue update per project, the
 * leaderboard's generatedAt) and is omitted when unknown rather than faked.
 */
export function buildSitemap(
  lastModified: ProjectLastModified | null,
  leaderboardGeneratedAt: string | null
): MetadataRoute.Sitemap {
  const siteLatest = latest(Object.values(lastModified ?? {}));
  const entry = (
    path: string,
    priority: number,
    modified: string | null | undefined
  ): MetadataRoute.Sitemap[number] => ({
    url: absoluteUrl(path),
    ...(modified ? { lastModified: modified } : {}),
    changeFrequency: "daily",
    priority,
  });
  return [
    entry("/", 1, siteLatest),
    entry("/issues", 0.9, siteLatest),
    entry("/projects", 0.85, siteLatest),
    entry("/leaderboard", 0.6, leaderboardGeneratedAt),
    ...PROJECTS.map((proj) => entry(`/project/${proj.id}`, 0.8, lastModified?.[proj.id])),
  ];
}
