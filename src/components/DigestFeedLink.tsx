import { buildDigestPath } from "@/lib/digest";
import { Tooltip } from "@/components/ui/Tooltip";

interface DigestFeedLinkProps {
  projects?: readonly string[];
  tech?: readonly string[];
  beginner?: boolean;
}

/** Unobtrusive link to the weekly digest Atom feed for the current filters. */
export function DigestFeedLink({ projects, tech, beginner }: DigestFeedLinkProps) {
  const href = buildDigestPath({ projects, tech, beginner });
  return (
    <Tooltip content="Weekly digest of new likely-unclaimed issues matching these filters. Add it to a feed reader or an RSS-to-email service.">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        type="application/atom+xml"
        className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-amber-400 no-underline transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg rounded"
      >
        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="19" r="2" />
          <path d="M3 10.5v3a7.5 7.5 0 0 1 7.5 7.5h3A10.5 10.5 0 0 0 3 10.5z" />
          <path d="M3 3v3a15 15 0 0 1 15 15h3A18 18 0 0 0 3 3z" />
        </svg>
        Digest feed
      </a>
    </Tooltip>
  );
}
