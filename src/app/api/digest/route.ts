import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { hasKv, kvSet } from "@/lib/kv";
import {
  getCachedIssues,
  fetchIssuesFromGitHub,
} from "@/lib/api/fetch-issues";
import {
  CACHE_REVALIDATE_SECONDS,
  CDN_CACHE_SECONDS,
  SITE_URL,
} from "@/lib/constants";
import { PROJECTS } from "@/lib/projects.config";
import {
  buildAtomFeed,
  parseDigestParams,
  selectDigestIssues,
} from "@/lib/digest";

const PROJECT_IDS = PROJECTS.map((p) => p.id);
const PROJECT_NAMES: Record<string, string> = Object.fromEntries(
  PROJECTS.map((p) => [p.id, p.name])
);

/**
 * Weekly digest Atom feed. Reads the same cache path as /api/issues (single
 * project key when exactly one project is requested, else the aggregate), with
 * the same rate limiting and CDN cache headers.
 */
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
  const parsed = parseDigestParams(searchParams, PROJECT_IDS);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { params } = parsed;
  const projectParam = params.projects.length === 1 ? params.projects[0]! : null;

  try {
    let data = hasKv() ? await getCachedIssues(projectParam) : null;
    if (!data && token) {
      data = await fetchIssuesFromGitHub(projectParam, token);
      if (data && hasKv()) {
        const kvKey =
          projectParam === null ? "issues:all" : `issues:${projectParam}`;
        await kvSet(kvKey, data, CACHE_REVALIDATE_SECONDS);
      }
    }
    if (!data) {
      return NextResponse.json(
        { error: "Data not yet available. Try again later." },
        { status: 503, headers: { "Retry-After": "300" } }
      );
    }

    const now = Date.now();
    const issues = selectDigestIssues(
      Array.isArray(data.issues) ? data.issues : [],
      params,
      now
    );
    const xml = buildAtomFeed({
      issues,
      params,
      now,
      siteUrl: SITE_URL,
      projectNames: PROJECT_NAMES,
    });
    return new NextResponse(xml, {
      headers: {
        "Content-Type": "application/atom+xml; charset=utf-8",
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
