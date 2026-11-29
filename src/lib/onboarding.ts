import type {
  OnboardingWorkflow,
  ProjectConfig,
} from "./projects.config";
import { getRepoLinks, safeExternalUrl, type RepoLinks } from "./repo-links";

export const WORKFLOW_INFO: Record<
  OnboardingWorkflow,
  { label: string; description: string }
> = {
  "docs-first": {
    label: "Docs-first",
    description:
      "Start with the project's contributor docs before opening the code.",
  },
  "code-first": {
    label: "Code-first",
    description:
      "Open the code and run it locally first; the docs fill in details.",
  },
};

const MAX_NOTES_LENGTH = 500;

export interface OnboardingView {
  repos: { repo: string; links: RepoLinks }[];
  workflow: { id: OnboardingWorkflow; label: string; description: string } | null;
  guideUrl: string | null;
  notes: string | null;
}

/**
 * Resolve what the Get started panel shows for a project: generic links for
 * every valid repo, plus the optional onboarding override when configured and
 * well-formed. Malformed override fields are dropped, not rendered.
 */
export function getOnboardingView(
  project: Pick<ProjectConfig, "repos" | "onboarding">
): OnboardingView {
  const seen = new Set<string>();
  const repos: OnboardingView["repos"] = [];
  for (const repo of Array.isArray(project.repos) ? project.repos : []) {
    const links = getRepoLinks(repo);
    if (!links || seen.has(repo.toLowerCase())) continue;
    seen.add(repo.toLowerCase());
    repos.push({ repo, links });
  }

  const ob = project.onboarding;
  const wf = ob?.workflow;
  const workflow =
    wf && Object.prototype.hasOwnProperty.call(WORKFLOW_INFO, wf)
      ? { id: wf, ...WORKFLOW_INFO[wf] }
      : null;
  const guideUrl = safeExternalUrl(ob?.guideUrl);
  const rawNotes = typeof ob?.notes === "string" ? ob.notes.trim() : "";
  const notes = rawNotes
    ? rawNotes.length > MAX_NOTES_LENGTH
      ? `${rawNotes.slice(0, MAX_NOTES_LENGTH - 1)}…`
      : rawNotes
    : null;

  return { repos, workflow, guideUrl, notes };
}
