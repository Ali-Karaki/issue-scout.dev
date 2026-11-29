import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// ?sort= and ?project= views canonicalize to /leaderboard.
export const metadata: Metadata = pageMetadata({
  title: "Open source contributor leaderboard",
  description:
    "Top contributors across tracked open-source projects by merged PRs, issues resolved, and merge speed, from a recent sample of closed PRs.",
  path: "/leaderboard",
});

export default function LeaderboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
