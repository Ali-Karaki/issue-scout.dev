import { NextRequest, NextResponse } from "next/server";
import { PROJECTS } from "@/lib/projects.config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv, kvSet } from "@/lib/kv";
import { fetchIssuesFromGitHub } from "@/lib/api/fetch-issues";
import {
  buildIssuesPage,
  getIssuesPage,
  parseLimit,
  parsePage,
} from "@/lib/api/issues-page";
import { CACHE_REVALIDATE_SECONDS, CDN_CACHE_SECONDS } from "@/lib/constants";
import { paramsToFilters } from "@/lib/url-filters";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ project: string }> }
) {
  const { project } = await params;
  if (!PROJECTS.some((e) => e.id === project)) {
    return NextResponse.json(
      { error: "Invalid project" },
      { status: 400 }
    );
  }

  const ip = getClientIp(request);
  if (!(await checkRateLimit(ip))) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }
  const token = process.env.GITHUB_TOKEN ?? "";
  if (!hasKv() && !token) {
    return NextResponse.json(
      {
        error:
          "Redis cache required. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.",
      },
      { status: 503 }
    );
  }
  const { searchParams } = new URL(request.url);
  const page = parsePage(searchParams.get("page"));
  const limit = parseLimit(searchParams.get("limit"));
  const filters = paramsToFilters(searchParams);
  filters.project = [project];

  try {
    // Same data-cache entry the server-rendered /project/[id] page uses for this view.
    let body = hasKv()
      ? await getIssuesPage({
          source: project,
          filters,
          page,
          limit,
          skipProjectFilter: true,
        })
      : null;
    if (!body && token) {
      const data = await fetchIssuesFromGitHub(project, token);
      if (data && hasKv()) {
        await kvSet(`issues:${project}`, data, CACHE_REVALIDATE_SECONDS);
      }
      if (data) {
        body = buildIssuesPage(data, filters, page, limit, {
          skipProjectFilter: true,
        });
      }
    }
    if (!body) {
      return NextResponse.json(
        { error: "Data not yet available. Try again later." },
        { status: 503, headers: { "Retry-After": "300" } }
      );
    }
    return NextResponse.json(body, {
      headers: {
        "Cache-Control": `public, s-maxage=${CDN_CACHE_SECONDS}, stale-while-revalidate=${CDN_CACHE_SECONDS}`,
      },
    });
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
