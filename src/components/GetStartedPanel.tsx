import type { ProjectConfig } from "@/lib/projects.config";
import { getOnboardingView } from "@/lib/onboarding";
import { Tooltip } from "@/components/ui/Tooltip";
import { CodespacesIcon } from "@/components/CodespacesLink";

interface GetStartedPanelProps {
  project: Pick<ProjectConfig, "repos" | "onboarding">;
}

const LINK_CLASS =
  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-700 bg-zinc-800/50 text-xs text-zinc-300 hover:text-amber-400 hover:border-amber-600 no-underline transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg";

/**
 * Compact, collapsible onboarding panel for a project page: per-repo
 * contributing guide, Codespaces and github.dev links, plus the optional
 * configured workflow/notes/guide.
 */
export function GetStartedPanel({ project }: GetStartedPanelProps) {
  const view = getOnboardingView(project);
  if (view.repos.length === 0 && !view.guideUrl && !view.notes) return null;

  return (
    <details className="group mb-4 rounded-xl border border-zinc-700 bg-zinc-800/30">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm text-zinc-300 hover:text-zinc-100 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">Get started</span>
          <span className="text-xs text-zinc-500">
            Contributing guide, Codespaces, github.dev
          </span>
          {view.workflow && (
            <span className="text-xs px-2 py-0.5 rounded bg-amber-900/50 text-amber-400 border border-amber-700">
              {view.workflow.label}
            </span>
          )}
        </span>
        <svg
          className="w-4 h-4 shrink-0 text-zinc-500 transition-transform group-open:rotate-180"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className="border-t border-zinc-700/50 px-4 py-3 space-y-3">
        {(view.workflow || view.notes || view.guideUrl) && (
          <div className="space-y-1.5 text-xs text-zinc-400">
            {view.workflow && (
              <p>
                <span className="text-zinc-300">{view.workflow.label}:</span>{" "}
                {view.workflow.description}
              </p>
            )}
            {view.notes && <p className="whitespace-pre-line">{view.notes}</p>}
            {view.guideUrl && (
              <a
                href={view.guideUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK_CLASS}
              >
                Project onboarding guide
              </a>
            )}
          </div>
        )}
        <ul className="space-y-2">
          {view.repos.map(({ repo, links }) => (
            <li
              key={repo}
              className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3"
            >
              {view.repos.length > 1 && (
                <span className="font-mono text-xs text-zinc-400 sm:w-56 truncate">
                  {repo}
                </span>
              )}
              <div className="flex flex-wrap gap-2">
                <Tooltip content="GitHub's contribute page: the repo's contributing guidelines and good first issues">
                  <a
                    href={links.contribute}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Contributing guide for ${repo}`}
                    className={LINK_CLASS}
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z" />
                      <path d="M6.5 17A2.5 2.5 0 0 0 4 19.5 2.5 2.5 0 0 0 6.5 22H20v-5" />
                    </svg>
                    Contributing guide
                  </a>
                </Tooltip>
                <Tooltip content="Start a cloud dev environment for this repo (requires a GitHub account)">
                  <a
                    href={links.codespaces}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${repo} in Codespaces`}
                    className={LINK_CLASS}
                  >
                    <CodespacesIcon className="w-3.5 h-3.5" />
                    Open in Codespaces
                  </a>
                </Tooltip>
                <Tooltip content="Browse and edit the code in the browser-based github.dev editor">
                  <a
                    href={links.githubDev}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Edit ${repo} in github.dev`}
                    className={LINK_CLASS}
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M16 18l6-6-6-6M8 6l-6 6 6 6" />
                    </svg>
                    Edit in github.dev
                  </a>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
