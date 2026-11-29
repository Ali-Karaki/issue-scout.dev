import type { Metadata } from "next";
import { SITE_URL } from "@/lib/constants";

export const metadata: Metadata = {
  title: "Leaderboard",
  description:
    "Top contributors across tracked open-source projects by merged PRs, issues resolved, and merge speed, from a recent sample of closed PRs.",
  openGraph: {
    title: "Leaderboard | IssueScout",
    description:
      "Top contributors across tracked open-source projects by merged PRs and issues resolved.",
    url: `${SITE_URL}/leaderboard`,
  },
  alternates: {
    canonical: `${SITE_URL}/leaderboard`,
  },
};

export default function LeaderboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
