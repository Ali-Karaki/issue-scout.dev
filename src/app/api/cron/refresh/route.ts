import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { refreshAllProjects } from "@/lib/api/fetch-issues";
import { verifyCronSecret } from "@/lib/cron-auth";
import { ISSUES_TAG } from "@/lib/cache-tags";

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const token = process.env.GITHUB_TOKEN ?? "";
  if (!token) {
    return NextResponse.json(
      { error: "GitHub token required for refresh" },
      { status: 503 }
    );
  }
  try {
    const result = await refreshAllProjects(token);
    // Any successful project means Redis changed (issues:pool/summary are rebuilt
    // from whatever succeeded), so cached reads must be revalidated.
    if (result.ok || result.projects.some((p) => p.ok)) {
      revalidateTag(ISSUES_TAG, "max");
    }
    return NextResponse.json(result, {
      status: result.ok ? 200 : 207,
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
