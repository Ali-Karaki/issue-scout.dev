import { NextRequest, NextResponse } from "next/server";
import { PROJECTS } from "@/lib/projects.config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv } from "@/lib/kv";
import { getLeaderboard, getProjectLeaderboard } from "@/lib/metrics/store";
import { isLeaderboardSort, MIN_PRS_FOR_SPEED, sortEntries } from "@/lib/metrics/leaderboard";
import { CDN_CACHE_SECONDS } from "@/lib/constants";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const EMPTY_CACHE_SECONDS = 300;
/** The leaderboard changes when a cron cycle completes (~every few hours), so cache for 1h. */
const LEADERBOARD_CACHE_SECONDS = Math.min(3600, CDN_CACHE_SECONDS);

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  if (!(await checkRateLimit(ip))) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }
  if (!hasKv()) {
    return NextResponse.json(
      {
        error:
          "Redis cache required. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.",
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const project = searchParams.get("project") || null;
  if (project && !PROJECTS.some((e) => e.id === project)) {
    return NextResponse.json({ error: "Invalid project" }, { status: 400 });
  }
  const rawSort = searchParams.get("sort") ?? "merged";
  if (!isLeaderboardSort(rawSort)) {
    return NextResponse.json({ error: "Invalid sort" }, { status: 400 });
  }
  const rawLimit = parseInt(searchParams.get("limit") ?? String(DEFAULT_LIMIT), 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_LIMIT, Math.max(1, rawLimit))
    : DEFAULT_LIMIT;

  try {
    const data = project ? await getProjectLeaderboard(project) : await getLeaderboard();
    const entries = data
      ? sortEntries(data.entries, rawSort)
          .slice(0, limit)
          .map((e, i) => ({ rank: i + 1, ...e }))
      : [];
    const maxAge = data ? LEADERBOARD_CACHE_SECONDS : EMPTY_CACHE_SECONDS;
    return NextResponse.json(
      {
        entries,
        sort: rawSort,
        project,
        limit,
        generatedAt: data?.generatedAt ?? null,
        reposCovered: data?.reposCovered ?? 0,
        totalContributors: data?.totalContributors ?? 0,
        window: data?.window ?? null,
        minPrsForSpeed: MIN_PRS_FOR_SPEED,
      },
      {
        headers: {
          "Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge}`,
        },
      }
    );
  } catch (err) {
    const message =
      process.env.NODE_ENV === "production"
        ? "Internal server error"
        : err instanceof Error
          ? err.message
          : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
