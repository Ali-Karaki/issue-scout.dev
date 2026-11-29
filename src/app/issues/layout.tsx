import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// Filtered and paginated URLs (/issues?status=...&page=3) canonicalize to
// /issues: they are client-state views of one page whose contents change daily.
export const metadata: Metadata = pageMetadata({
  title: "Open source issues without an open PR",
  description:
    "Browse open-source issues that likely aren't already being worked on. Filter by project, status, language, and beginner-friendly labels.",
  path: "/issues",
  feeds: [{ url: "/api/digest", title: "IssueScout weekly digest" }],
});

export default function IssuesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
