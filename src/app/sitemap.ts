import type { MetadataRoute } from "next";
import { getProjectLastModified } from "@/lib/api/issues-page";
import { getLeaderboardPage } from "@/lib/metrics/leaderboard-page";
import { LEADERBOARD_DEFAULT_LIMIT } from "@/lib/metrics/leaderboard";
import { buildSitemap } from "@/lib/sitemap";

/** Regenerated daily, or sooner when its tagged reads are revalidated after a refresh. */
export const revalidate = 86400;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [lastModified, leaderboard] = await Promise.all([
    getProjectLastModified().catch(() => null),
    // Same cache entry as the default /leaderboard view.
    getLeaderboardPage("merged", null, LEADERBOARD_DEFAULT_LIMIT).catch(() => null),
  ]);
  return buildSitemap(lastModified, leaderboard?.generatedAt ?? null);
}
