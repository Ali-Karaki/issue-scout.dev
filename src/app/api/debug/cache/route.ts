import { NextResponse } from "next/server";
import { hasKv, kvGet, kvMGet, kvSet } from "@/lib/kv";
import { readPool } from "@/lib/issues-store";
import { PROJECTS } from "@/lib/projects.config";

const TEST_KEY = "issuescout:health";

export async function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }
  const configured = hasKv();

  if (!configured) {
    return NextResponse.json({
      redis: "not configured",
      message:
        "Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to enable caching",
    });
  }

  try {
    // Test write
    await kvSet(TEST_KEY, { ping: Date.now() }, 60);
    // Test read
    const value = await kvGet<{ ping: number }>(TEST_KEY);

    // Check issues cache keys (one MGET per chunk, values decoded only for counts)
    const pool = await readPool({ fresh: true });
    const issuesByProject: Record<string, boolean> = {};
    const ids = PROJECTS.map((p) => p.id);
    for (let k = 0; k < ids.length; k += 10) {
      const chunk = ids.slice(k, k + 10);
      const raws = await kvMGet<unknown>(chunk.map((id) => `issues:${id}`));
      chunk.forEach((id, j) => {
        issuesByProject[`issues:${id}`] = raws?.[j] != null;
      });
    }

    return NextResponse.json({
      redis: "ok",
      configured: true,
      write: "ok",
      read: value ? "ok" : "miss",
      sample: value,
      issuesCache: {
        "issues:pool": pool !== null,
        "issues:pool.projectCount": pool ? Object.keys(pool.projects).length : 0,
        ...issuesByProject,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        redis: "error",
        configured: true,
        error: "Redis operation failed",
        message: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
