import { NextRequest, NextResponse } from "next/server";
import { PROJECTS } from "@/lib/projects.config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv } from "@/lib/kv";
import { getProjectRepoMetrics } from "@/lib/metrics/store";
import { CDN_CACHE_SECONDS } from "@/lib/constants";

/** Shorter CDN TTL while nothing is collected yet, so data shows up soon after the first refresh. */
const EMPTY_CACHE_SECONDS = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ project: string }> }
) {
  const { project } = await params;
  if (!PROJECTS.some((e) => e.id === project)) {
    return NextResponse.json({ error: "Invalid project" }, { status: 400 });
  }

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

  try {
    const repos = (await getProjectRepoMetrics(project)) ?? [];
    const anyCollected = repos.some((r) => r.metrics !== null);
    const maxAge = anyCollected ? CDN_CACHE_SECONDS : EMPTY_CACHE_SECONDS;
    return NextResponse.json(
      { project, repos },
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
