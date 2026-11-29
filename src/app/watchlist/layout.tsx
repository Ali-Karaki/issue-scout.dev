import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Watchlist",
  description: "Issues you are watching, saved in this browser.",
  robots: { index: false, follow: true },
};

export default function WatchlistLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
