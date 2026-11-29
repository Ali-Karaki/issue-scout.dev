import { NextRequest, NextResponse } from "next/server";
import { PROJECTS } from "@/lib/projects.config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv } from "@/lib/kv";
import { isLeaderboardSort } from "@/lib/metrics/leaderboard";
import {
  getLeaderboardPage,
  LEADERBOARD_DEFAULT_LIMIT as DEFAULT_LIMIT,
  LEADERBOARD_MAX_LIMIT as MAX_LIMIT,
} from "@/lib/metrics/leaderboard-page";
import { CDN_CACHE_SECONDS } from "@/lib/constants";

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
    // Same data-cache entry the server-rendered /leaderboard page uses.
    const body = await getLeaderboardPage(rawSort, project, limit);
    const maxAge = body.generatedAt ? LEADERBOARD_CACHE_SECONDS : EMPTY_CACHE_SECONDS;
    return NextResponse.json(
      body,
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
