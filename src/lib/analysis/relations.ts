/**
 * Post-processing step run once per project after normalization:
 * adds `related` (body references, with cross-project flags) and `duplicateOf`.
 * Issue bodies are read here and dropped; they are never stored.
 */

import type { RawIssueWithPrCount } from "../github";
import { PROJECTS, type ProjectConfig } from "../projects.config";
import type { NormalizedIssue, RelatedIssue } from "../types";
import { extractReferences } from "./references";
import { computeDuplicates } from "./dedupe";

export type RepoProjectIndex = Map<string, { repo: string; project: string }>;

export function buildRepoProjectIndex(
  projects: readonly Pick<ProjectConfig, "id" | "repos">[] = PROJECTS
): RepoProjectIndex {
  const map: RepoProjectIndex = new Map();
  for (const p of projects) {
    for (const repo of p.repos ?? []) {
      const key = repo.toLowerCase();
      if (!map.has(key)) map.set(key, { repo, project: p.id });
    }
  }
  return map;
}

let defaultIndex: RepoProjectIndex | null = null;
function getDefaultIndex(): RepoProjectIndex {
  defaultIndex ??= buildRepoProjectIndex();
  return defaultIndex;
}

/** Attach project info to raw body references. */
export function resolveRelated(
  refs: readonly { repo: string; number: number; kind: RelatedIssue["kind"] }[],
  currentProject: string,
  index: RepoProjectIndex = getDefaultIndex()
): RelatedIssue[] {
  return refs.map((r) => {
    const tracked = index.get(r.repo.toLowerCase());
    const repo = tracked?.repo ?? r.repo;
    if (tracked && tracked.project !== currentProject) {
      return {
        repo,
        number: r.number,
        kind: r.kind,
        crossProject: true,
        project: tracked.project,
      };
    }
    return { repo, number: r.number, kind: r.kind };
  });
}

/**
 * `raw` and `issues` must be parallel arrays (issues = raw.map(normalizeIssue)).
 * Returns new issue objects; fields are only added when non-empty so payloads
 * for issues without relations are unchanged.
 */
export function annotateRelations(
  raw: readonly RawIssueWithPrCount[],
  issues: readonly NormalizedIssue[],
  index: RepoProjectIndex = getDefaultIndex()
): NormalizedIssue[] {
  if (raw.length !== issues.length) return [...issues];

  const related = issues.map((issue, i) =>
    resolveRelated(
      extractReferences(raw[i]?.issue?.body, issue.repo, issue.number),
      issue.project,
      index
    )
  );

  const dups = computeDuplicates(
    issues.map((issue, i) => ({
      repo: issue.repo,
      number: issue.number,
      title: issue.title,
      createdAt: issue.createdAt,
      labels: issue.labels,
      refs: related[i],
    }))
  );

  return issues.map((issue, i) => {
    const rel = related[i]!;
    const dup = dups[i];
    if (rel.length === 0 && !dup) return issue;
    const next: NormalizedIssue = { ...issue };
    if (rel.length > 0) next.related = rel;
    if (dup) next.duplicateOf = dup;
    return next;
  });
}
