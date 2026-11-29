import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectView } from "@/components/views/ProjectView";
import { JsonLd } from "@/components/JsonLd";
import { PROJECTS } from "@/lib/projects.config";
import {
  getIssuesPage,
  ISSUES_PAGE_LIMIT,
  parsePage,
  projectPageFilters,
  toSearchParams,
} from "@/lib/api/issues-page";
import { getCachedRepoHealth } from "@/lib/metrics/leaderboard-page";
import { buildDigestPath } from "@/lib/digest";
import { upstashReadGuard } from "@/lib/api/page-guard";
import { filtersToParams } from "@/lib/url-filters";
import {
  breadcrumbJsonLd,
  issueListJsonLd,
  pageMetadata,
  projectDescription,
  projectSourceCodeJsonLd,
} from "@/lib/seo";

type SearchParams = Record<string, string | string[] | undefined>;
type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
};

/**
 * One data-cache read per request, shared by generateMetadata and the page
 * (React cache dedupes within a render). The key is the canonical query.
 */
const loadProjectPage = cache(async (id: string, query: string) => {
  const urlParams = new URLSearchParams(query);
  const filters = projectPageFilters(id, urlParams);
  const page = parsePage(urlParams.get("page"));
  const data = await getIssuesPage({
    source: id,
    filters,
    page,
    limit: ISSUES_PAGE_LIMIT,
    skipProjectFilter: true,
    beforeUpstashRead: await upstashReadGuard(),
  }).catch(() => null);
  return { filters, page, data };
});

function queryOf(sp: SearchParams): string {
  return toSearchParams(sp).toString();
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params;
  const project = PROJECTS.find((e) => e.id === id);
  if (!project) return { title: "Project not found" };
  const { data } = await loadProjectPage(id, queryOf(await searchParams));
  const counts = data
    ? { total: data.summary.total, unclaimed: data.summary.likelyUnclaimed }
    : undefined;
  // Every filtered/paginated view canonicalizes to the project page.
  return pageMetadata({
    title: `${project.name} issues`,
    description: projectDescription(project, counts),
    path: `/project/${id}`,
    ownImage: true, // ./opengraph-image.tsx
    feeds: [
      {
        url: buildDigestPath({ projects: [id] }),
        title: `${project.name} weekly digest | IssueScout`,
      },
    ],
  });
}

/**
 * Server-rendered project page. Dynamic because of searchParams; data comes
 * from the data cache shared with /api/issues/[project] (tagged per project,
 * revalidated when the cron batch refreshes this project). No
 * generateStaticParams: the route renders per request anyway, and prerendering
 * ~200 projects at build would only add build time and Upstash reads.
 */
export default async function ProjectPage({ params, searchParams }: Props) {
  const { id } = await params;
  const project = PROJECTS.find((p) => p.id === id);
  if (!project) notFound();

  const [{ filters, page, data }, repoHealth] = await Promise.all([
    loadProjectPage(id, queryOf(await searchParams)),
    getCachedRepoHealth(id).catch(() => null),
  ]);

  const path = `/project/${id}`;
  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Projects", path: "/projects" },
            { name: project.name, path },
          ]),
          ...(data && data.issues.length > 0
            ? [
                issueListJsonLd(data.issues, {
                  name: `${project.name} open issues`,
                  path,
                  offset: (page - 1) * ISSUES_PAGE_LIMIT,
                  total: data.pagination?.total,
                }),
              ]
            : []),
          ...projectSourceCodeJsonLd(project),
        ]}
      />
      <ProjectView
        // Remount when a navigation brings different URL state from the server.
        key={`${filtersToParams(filters).toString()}|${page}`}
        project={project}
        initialFilters={filters}
        initialPage={page}
        initialData={data}
        initialRepoHealth={repoHealth}
      />
    </>
  );
}
