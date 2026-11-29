import { getCodespacesUrl } from "@/lib/repo-links";
import { Tooltip } from "@/components/ui/Tooltip";

export function CodespacesIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <path d="M7 9l3 2.5L7 14M12 14h5M8 21h8" />
    </svg>
  );
}

interface CodespacesLinkProps {
  repo: string;
  className?: string;
}

/** Small icon link that opens the repo in a new GitHub Codespace. Renders nothing for invalid repos. */
export function CodespacesLink({ repo, className = "" }: CodespacesLinkProps) {
  const href = getCodespacesUrl(repo);
  if (!href) return null;
  return (
    <Tooltip content={`Open ${repo} in GitHub Codespaces`}>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${repo} in Codespaces`}
        className={`inline-flex items-center justify-center p-1.5 rounded-lg border border-zinc-600 text-zinc-300 hover:text-amber-400 hover:border-amber-600 no-underline shrink-0 transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg ${className}`}
      >
        <CodespacesIcon />
      </a>
    </Tooltip>
  );
}
