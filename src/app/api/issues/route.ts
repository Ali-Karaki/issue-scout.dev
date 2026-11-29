import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv, kvSet } from "@/lib/kv";
import { fetchIssuesFromGitHub } from "@/lib/api/fetch-issues";
import {
  buildIssuesPage,
  getIssuesPage,
  issuesSource,
  parseLimit,
  parsePage,
} from "@/lib/api/issues-page";
import { CACHE_REVALIDATE_SECONDS, CDN_CACHE_SECONDS } from "@/lib/constants";
import { PROJECTS } from "@/lib/projects.config";
import { paramsToFilters } from "@/lib/url-filters";

export async function GET(request: NextRequest) {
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
  const projectParams = searchParams.getAll("project").filter(Boolean);
  const page = parsePage(searchParams.get("page"));
  const limit = parseLimit(searchParams.get("limit"));

  for (const p of projectParams) {
    if (!PROJECTS.some((e) => e.id === p)) {
      return NextResponse.json({ error: "Invalid project" }, { status: 400 });
    }
  }

  const filters = paramsToFilters(searchParams);
  const source = issuesSource(filters);

  try {
    // Same data-cache entry the server-rendered /issues page uses for this view.
    let body = hasKv()
      ? await getIssuesPage({ source, filters, page, limit })
      : null;
    if (!body && token) {
      const data = await fetchIssuesFromGitHub(source, token);
      if (data && hasKv()) {
        const kvKey = source === null ? "issues:all" : `issues:${source}`;
        await kvSet(kvKey, data, CACHE_REVALIDATE_SECONDS);
      }
      if (data) body = buildIssuesPage(data, filters, page, limit);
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
