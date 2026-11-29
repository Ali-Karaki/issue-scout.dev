import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { kvGet, kvSet } from "@/lib/kv";
import { fetchUserProfile } from "@/lib/api/fetch-profile";
import { isValidGitHubUsername, type UserProfile } from "@/lib/profile";

/** Full profile cache: 24h. Partial (e.g. search rate-limited): 1h. Unknown user: 1h. */
const PROFILE_TTL_SECONDS = 24 * 60 * 60;
const PARTIAL_PROFILE_TTL_SECONDS = 60 * 60;
const NOT_FOUND_TTL_SECONDS = 60 * 60;

/** Set while GitHub quota is low so uncached lookups skip GitHub entirely. */
const QUOTA_LOW_KEY = "profile-quota-low";

type CachedProfile = { profile: UserProfile } | { notFound: true };

function profileKey(username: string): string {
  return `profile:${username.toLowerCase()}`;
}

function isCachedProfile(value: unknown): value is CachedProfile {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (v.notFound === true) return true;
  const p = v.profile as Record<string, unknown> | undefined;
  return (
    !!p &&
    typeof p.login === "string" &&
    Array.isArray(p.topLanguages) &&
    Array.isArray(p.contributions) &&
    Array.isArray(p.partialReasons)
  );
}

function cacheHeaders(profile: UserProfile): Record<string, string> {
  return {
    "Cache-Control": profile.partial
      ? "public, s-maxage=300, stale-while-revalidate=300"
      : "public, s-maxage=3600, stale-while-revalidate=86400",
  };
}

function notFound() {
  return NextResponse.json(
    { error: "GitHub user not found" },
    { status: 404, headers: { "Cache-Control": "public, s-maxage=3600" } }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  if (!isValidGitHubUsername(username)) {
    return NextResponse.json(
      { error: "Invalid GitHub username" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const ip = getClientIp(request);
  if (!(await checkRateLimit(`profile:${ip}`))) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } }
    );
  }

  const key = profileKey(username);
  try {
    const cached = await kvGet<unknown>(key);
    if (isCachedProfile(cached)) {
      if ("notFound" in cached) return notFound();
      return NextResponse.json(
        { profile: cached.profile, cached: true },
        { headers: cacheHeaders(cached.profile) }
      );
    }

    const quotaLowUntil = await kvGet<number>(QUOTA_LOW_KEY);
    const quotaLow = typeof quotaLowUntil === "number" && quotaLowUntil > Date.now();
    const result = quotaLow
      ? ({
          kind: "rate_limited",
          retryAfterSeconds: Math.max(1, Math.ceil((quotaLowUntil - Date.now()) / 1000)),
        } as const)
      : await fetchUserProfile(username, process.env.GITHUB_TOKEN ?? "");

    switch (result.kind) {
      case "not_found":
        await kvSet(key, { notFound: true }, NOT_FOUND_TTL_SECONDS);
        return notFound();
      case "rate_limited":
        if (!quotaLow) {
          await kvSet(
            QUOTA_LOW_KEY,
            Date.now() + result.retryAfterSeconds * 1000,
            result.retryAfterSeconds
          );
        }
        return NextResponse.json(
          {
            error: "GitHub API rate limit reached. Try again later.",
            rateLimited: true,
          },
          {
            status: 503,
            headers: {
              "Retry-After": String(result.retryAfterSeconds),
              "Cache-Control": "no-store",
            },
          }
        );
      case "error":
        return NextResponse.json(
          { error: "Could not load GitHub profile. Try again later." },
          { status: 502, headers: { "Cache-Control": "no-store" } }
        );
      case "ok": {
        const { profile } = result;
        await kvSet(
          key,
          { profile },
          profile.partial ? PARTIAL_PROFILE_TTL_SECONDS : PROFILE_TTL_SECONDS
        );
        return NextResponse.json(
          { profile, cached: false },
          { headers: cacheHeaders(profile) }
        );
      }
    }
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
