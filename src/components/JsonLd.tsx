import { serializeJsonLd, websiteJsonLd } from "@/lib/seo";

/**
 * Inline JSON-LD. Defaults to the site-wide WebSite/Organization graph.
 * Pass an array to emit several blocks.
 */
export function JsonLd({ data = websiteJsonLd() }: { data?: unknown }) {
  const blocks = Array.isArray(data) ? data : [data];
  return (
    <>
      {blocks.map((block, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(block) }}
        />
      ))}
    </>
  );
}
