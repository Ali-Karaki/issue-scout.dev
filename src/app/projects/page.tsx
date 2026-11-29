import type { Metadata } from "next";
import { ProjectsBrowser } from "@/components/views/ProjectsBrowser";
import { JsonLd } from "@/components/JsonLd";
import { PROJECTS } from "@/lib/projects.config";
import { getCachedProjectSummary } from "@/lib/api/issues-page";
import { absoluteUrl, breadcrumbJsonLd, pageMetadata } from "@/lib/seo";

/**
 * Static (ISR): no searchParams, so the page is prerendered and served from the
 * CDN. Regenerated when the "issues:aggregate" tag is revalidated (refresh
 * cycle complete) or after a day (same as DATA_REVALIDATE_SECONDS; route
 * segment config must be a literal).
 */
export const revalidate = 86400;

export const metadata: Metadata = pageMetadata({
  title: "All tracked open source projects",
  description: `Browse ${PROJECTS.length} curated open-source projects and find issues that likely aren't already being worked on.`,
  path: "/projects",
});

export default async function ProjectsPage() {
  const summary = await getCachedProjectSummary().catch(() => null);
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <JsonLd
        data={[
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Projects", path: "/projects" },
          ]),
          {
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: "Tracked open source projects",
            numberOfItems: PROJECTS.length,
            itemListElement: PROJECTS.map((p, i) => ({
              "@type": "ListItem",
              position: i + 1,
              url: absoluteUrl(`/project/${p.id}`),
              name: p.name,
            })),
          },
        ]}
      />
      <h1 className="text-3xl font-semibold tracking-tight text-white mb-2">
        All projects
      </h1>
      <p className="text-zinc-400 mb-8">
        Browse {PROJECTS.length} open-source projects. Click to view issues.
      </p>
      <ProjectsBrowser summary={summary} />
    </div>
  );
}
