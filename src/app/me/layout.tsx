import type { Metadata } from "next";
import { SITE_URL } from "@/lib/constants";

export const metadata: Metadata = {
  title: "For you",
  description:
    "Issue recommendations and a contribution dashboard from your public GitHub activity. No sign-in needed.",
  alternates: {
    canonical: `${SITE_URL}/me`,
  },
  robots: { index: false },
};

export default function MeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
