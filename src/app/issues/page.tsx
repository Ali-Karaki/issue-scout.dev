import { IssuesView } from "@/components/views/IssuesView";
import { JsonLd } from "@/components/JsonLd";
import {
  getIssuesPage,
  ISSUES_PAGE_LIMIT,
  issuesPageFilters,
  issuesSource,
  parsePage,
  toSearchParams,
} from "@/lib/api/issues-page";
import { upstashReadGuard } from "@/lib/api/page-guard";
import { filtersToParams } from "@/lib/url-filters";
import { breadcrumbJsonLd, issueListJsonLd } from "@/lib/seo";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Server-rendered issue list. Reading searchParams makes this route dynamic
 * (rendered per request), but the data comes from the shared data-cache entry
 * for this filter/page (see getIssuesPage), so a render reads Upstash only on a
 * cache miss and the client does not refetch on mount.
 */
export default async function IssuesPage({ searchParams }: Props) {
  const params = toSearchParams(await searchParams);
  const filters = issuesPageFilters(params);
  const page = parsePage(params.get("page"));
  const data = await getIssuesPage({
    source: issuesSource(filters),
    filters,
    page,
    limit: ISSUES_PAGE_LIMIT,
    beforeUpstashRead: await upstashReadGuard(),
  }).catch(() => null);

  return (
    <>
      {data && data.issues.length > 0 && (
        <JsonLd
          data={[
            issueListJsonLd(data.issues, {
              name: "Open source issues",
              path: "/issues",
              offset: (page - 1) * ISSUES_PAGE_LIMIT,
              total: data.pagination?.total,
            }),
            breadcrumbJsonLd([
              { name: "Home", path: "/" },
              { name: "Issues", path: "/issues" },
            ]),
          ]}
        />
      )}
      <IssuesView
        // Remount when a navigation brings different URL state from the server.
        key={`${filtersToParams(filters).toString()}|${page}`}
        initialFilters={filters}
        initialPage={page}
        initialData={data}
      />
    </>
  );
}
