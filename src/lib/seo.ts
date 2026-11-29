import type { Metadata } from "next";
import { GITHUB_REPO, SITE_URL } from "./constants";
import type { NormalizedIssue } from "./types";
import type { ProjectConfig } from "./projects.config";

export const SITE_NAME = "IssueScout";
export const SITE_DESCRIPTION =
  "Find OSS issues that don't appear to have an open PR referencing them";

/** Absolute URL for a site path ("/issues" -> "https://.../issues"). */
export function absoluteUrl(path: string): string {
  const base = SITE_URL.replace(/\/+$/, "");
  if (path === "" || path === "/") return base;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export interface PageMetadataInput {
  /** Page title; the root layout template appends " | IssueScout". */
  title: string;
  description: string;
  /** Canonical path. Filtered/paginated variants of a page share this canonical. */
  path: string;
  /** Extra alternates.types entries (e.g. an Atom feed). */
  feeds?: { url: string; title: string }[];
  /** Set for pages whose OpenGraph title should differ from `title`. */
  socialTitle?: string;
  /** The segment has its own opengraph-image file; don't override it with the default. */
  ownImage?: boolean;
}

/**
 * The site-wide card (src/app/opengraph-image.tsx). Setting `openGraph` in a
 * page's metadata drops the inherited file-based image, so it is listed
 * explicitly. Pages with their own opengraph-image file pass ownImage, since
 * page metadata would otherwise override it.
 */
const DEFAULT_SOCIAL_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}: ${SITE_DESCRIPTION}`,
};

/**
 * Metadata for an indexable page: description, a canonical URL, and
 * OpenGraph/Twitter cards.
 */
export function pageMetadata({
  title,
  description,
  path,
  feeds,
  socialTitle,
  ownImage = false,
}: PageMetadataInput): Metadata {
  const url = absoluteUrl(path);
  const images = ownImage ? {} : { images: [DEFAULT_SOCIAL_IMAGE] };
  const fullTitle = socialTitle ?? `${title} | ${SITE_NAME}`;
  return {
    title,
    description,
    alternates: {
      canonical: url,
      ...(feeds?.length ? { types: { "application/atom+xml": feeds } } : {}),
    },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url,
      title: fullTitle,
      description,
      ...images,
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      ...images,
    },
  };
}

/** "1,234 open issues, 321 likely unclaimed." or "" when counts are unknown. */
export function countsSentence(counts: { total: number; unclaimed: number } | undefined): string {
  if (!counts) return "";
  const n = (v: number) => v.toLocaleString("en-US");
  return `${n(counts.total)} open issue${counts.total === 1 ? "" : "s"}, ${n(counts.unclaimed)} likely unclaimed.`;
}

/** Meta description for a project page, with live counts when available. */
export function projectDescription(
  project: Pick<ProjectConfig, "name" | "description">,
  counts?: { total: number; unclaimed: number }
): string {
  const about = (project.description ?? "").trim().replace(/\.?$/, ".");
  return [
    `Open ${project.name} issues that likely aren't being worked on yet.`,
    countsSentence(counts),
    about === "." ? "" : about,
  ]
    .filter(Boolean)
    .join(" ");
}

// ---------------------------------------------------------------------------
// JSON-LD (schema.org)
// ---------------------------------------------------------------------------

type JsonLdObject = Record<string, unknown>;

const ORGANIZATION_ID = `${absoluteUrl("/")}#organization`;
const WEBSITE_ID = `${absoluteUrl("/")}#website`;

/** WebSite (with a SearchAction into /issues?q=) and its publisher. */
export function websiteJsonLd(): JsonLdObject {
  const organization: JsonLdObject = {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: SITE_NAME,
    url: absoluteUrl("/"),
    ...(GITHUB_REPO ? { sameAs: [`https://github.com/${GITHUB_REPO}`] } : {}),
  };
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": WEBSITE_ID,
        name: SITE_NAME,
        url: absoluteUrl("/"),
        description: SITE_DESCRIPTION,
        inLanguage: "en",
        publisher: { "@id": ORGANIZATION_ID },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${absoluteUrl("/issues")}?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
      organization,
    ],
  };
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/**
 * ItemList of the issues shown on a page. Positions continue across pages
 * (page 2 of 50 starts at 51). Each item points at the GitHub issue.
 */
export function issueListJsonLd(
  issues: NormalizedIssue[],
  options: { name: string; path: string; offset?: number; total?: number }
): JsonLdObject {
  const offset = options.offset ?? 0;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: options.name,
    url: absoluteUrl(options.path),
    ...(typeof options.total === "number" ? { numberOfItems: options.total } : {}),
    itemListOrder: "https://schema.org/ItemListUnordered",
    itemListElement: issues.map((issue, i) => ({
      "@type": "ListItem",
      position: offset + i + 1,
      url: issue.url,
      name: issue.title ?? `${issue.repo}#${issue.number}`,
    })),
  };
}

/** SoftwareSourceCode for each repository of a tracked project. */
export function projectSourceCodeJsonLd(
  project: Pick<ProjectConfig, "name" | "description" | "repos">
): JsonLdObject[] {
  return project.repos.map((repo) => ({
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name: repo,
    codeRepository: `https://github.com/${repo}`,
    ...(project.repos.length === 1 && project.description
      ? { description: project.description }
      : {}),
    isPartOf: { "@type": "CreativeWork", name: project.name },
  }));
}

/**
 * Serialize JSON-LD for an inline <script>. Escapes "<", ">" and "&" so
 * user-controlled strings (issue titles) cannot close the script tag.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}
