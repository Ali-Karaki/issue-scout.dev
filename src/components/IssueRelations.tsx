import Link from "next/link";
import type { NormalizedIssue, RelatedIssue } from "@/lib/types";
import { PROJECTS } from "@/lib/projects.config";
import { Tooltip } from "@/components/ui/Tooltip";

const MAX_RELATED_SHOWN = 2;

const REASON_TEXT: Record<NonNullable<NormalizedIssue["duplicateOf"]>["reason"], string> = {
  marker: "The issue body says it duplicates this issue.",
  label: "Labelled as a duplicate on GitHub.",
  title: "Its title closely matches this older open issue.",
};

const PROJECT_NAMES = new Map(PROJECTS.map((p) => [p.id, p.name]));

const SAFE_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/;

function issueHref(repo: string, number: number): string | null {
  if (!SAFE_REPO.test(repo) || !Number.isInteger(number) || number < 1) return null;
  return `https://github.com/${repo}/issues/${number}`;
}

function refLabel(ref: { repo: string; number: number }, currentRepo: string): string {
  return ref.repo.toLowerCase() === currentRepo.toLowerCase()
    ? `#${ref.number}`
    : `${ref.repo}#${ref.number}`;
}

const chipClass =
  "text-xs px-1.5 py-0.5 rounded border no-underline focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 focus:ring-offset-bg";

interface IssueRelationsProps {
  issue: Pick<NormalizedIssue, "repo" | "related" | "duplicateOf">;
  /** Only show the duplicate notice. */
  compact?: boolean;
  className?: string;
}

/** "Possible duplicate of #n" and "Related: owner/repo#n" chips. Renders nothing for older cached data. */
export function IssueRelations({ issue, compact = false, className = "" }: IssueRelationsProps) {
  const dup = issue.duplicateOf;
  const dupHref = dup ? issueHref(dup.repo, dup.number) : null;
  const related: RelatedIssue[] = compact
    ? []
    : (Array.isArray(issue.related) ? issue.related : []).filter(
        (r) =>
          issueHref(r.repo, r.number) &&
          !(dup && r.repo.toLowerCase() === dup.repo.toLowerCase() && r.number === dup.number)
      );

  if (!dupHref && related.length === 0) return null;

  const shown = related.slice(0, MAX_RELATED_SHOWN);
  const hidden = related.slice(MAX_RELATED_SHOWN);

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {dup && dupHref && (
        <Tooltip content={`${REASON_TEXT[dup.reason] ?? "Possible duplicate."} It is still listed.`}>
          <a
            href={dupHref}
            target="_blank"
            rel="noopener noreferrer"
            className={`${chipClass} bg-zinc-700/50 text-zinc-300 border-zinc-600 hover:text-amber-400`}
          >
            Possible duplicate of {refLabel(dup, issue.repo)}
          </a>
        </Tooltip>
      )}
      {shown.map((r) => {
        const projectName = r.crossProject && r.project ? PROJECT_NAMES.get(r.project) : undefined;
        return (
          <span key={`${r.repo}#${r.number}`} className="inline-flex items-center gap-1">
            <Tooltip
              content={
                projectName
                  ? `Cross-project link: ${r.repo} is tracked here as ${projectName}.`
                  : r.kind === "duplicate"
                    ? "Marked as a duplicate in the issue body."
                    : "Referenced in the issue body."
              }
            >
              <a
                href={issueHref(r.repo, r.number)!}
                target="_blank"
                rel="noopener noreferrer"
                className={`${chipClass} ${r.crossProject ? "bg-amber-900/30 text-amber-400 border-amber-800" : "bg-zinc-800 text-zinc-400 border-zinc-700"} hover:text-amber-300`}
              >
                Related: {refLabel(r, issue.repo)}
              </a>
            </Tooltip>
            {projectName && r.project && (
              <Link
                href={`/project/${encodeURIComponent(r.project)}`}
                className="text-xs text-amber-500 hover:text-amber-400 underline-offset-2 hover:underline"
              >
                {projectName}
              </Link>
            )}
          </span>
        );
      })}
      {hidden.length > 0 && (
        <Tooltip content={hidden.map((r) => refLabel(r, issue.repo)).join(", ")}>
          <span className="text-xs text-zinc-500">+{hidden.length} more</span>
        </Tooltip>
      )}
    </div>
  );
}
