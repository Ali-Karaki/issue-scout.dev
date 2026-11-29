import { ImageResponse } from "next/og";
import { PROJECTS } from "@/lib/projects.config";
import { getIssuesPage, ISSUES_PAGE_LIMIT, projectPageFilters } from "@/lib/api/issues-page";
import { countsSentence } from "@/lib/seo";

export const alt = "Open issues for this project on IssueScout";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/** Counts come from the cached project data; regenerate at most daily. */
export const revalidate = 86400;

/** Rendered on first request per project, then cached (no build-time work for ~200 projects). */
export function generateStaticParams(): { id: string }[] {
  return [];
}

export default async function ProjectOpenGraphImage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = PROJECTS.find((p) => p.id === id);
  // Same cache entry as the unfiltered project page.
  const data = project
    ? await getIssuesPage({
        source: id,
        filters: projectPageFilters(id, new URLSearchParams()),
        page: 1,
        limit: ISSUES_PAGE_LIMIT,
        skipProjectFilter: true,
      }).catch(() => null)
    : null;
  const counts = countsSentence(
    data ? { total: data.summary.total, unclaimed: data.summary.likelyUnclaimed } : undefined
  );
  const description = project?.description ?? "";

  return new ImageResponse(
    (
      <div
        style={{
          background: "#0d0d0f",
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          color: "#e4e4e7",
        }}
      >
        <div style={{ display: "flex", fontSize: 36, fontWeight: 700 }}>
          Issue<span style={{ color: "#f59e0b" }}>Scout</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 80, fontWeight: 700, lineHeight: 1.1 }}>
            {project?.name ?? "Project"}
          </div>
          {description && (
            <div
              style={{
                display: "flex",
                fontSize: 32,
                color: "#a1a1aa",
                marginTop: 20,
                lineHeight: 1.3,
              }}
            >
              {description.length > 140 ? `${description.slice(0, 137)}...` : description}
            </div>
          )}
        </div>
        <div style={{ display: "flex", fontSize: 32, color: "#f59e0b" }}>
          {counts || "Open issues that likely aren't being worked on yet"}
        </div>
      </div>
    ),
    { ...size }
  );
}
