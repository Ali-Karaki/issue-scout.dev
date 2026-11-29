import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/seo";

/**
 * API routes are not pages, except the Atom digest feed. /watchlist and /me
 * stay crawlable on purpose: they carry a noindex meta tag, which crawlers can
 * only see if they may fetch the page.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api/digest"],
      disallow: ["/api/"],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
