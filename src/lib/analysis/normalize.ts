import type { NormalizedIssue } from "../types";
import type { RawIssueWithPrCount } from "../github";
import type { GitHubLabel } from "../github";
import { computeStatus } from "./status";
import {
  computeReadiness,
  isBeginnerFriendly,
} from "./readiness";
import type { WipSignals } from "../types";
import { computeWipSignals, describeWipSignals, hasWipSignal } from "./wip";
import { detectCodeAreas } from "./code-areas";

function getLabelNames(labels: GitHubLabel[]): string[] {
  return labels.map((l) => (typeof l === "string" ? l : l.name));
}

function buildExplanation(
  status: "likely_unclaimed" | "possible_wip" | "stale",
  matchedOpenPrs: number,
  isStale: boolean,
  labels: string[],
  wipSignals?: WipSignals
): string {
  const parts: string[] = [];

  if (status === "likely_unclaimed") {
    parts.push("No open PR references found");
  } else if (matchedOpenPrs > 0) {
    parts.push(`Referenced by ${matchedOpenPrs} open PR(s)`);
  }

  parts.push(...describeWipSignals(wipSignals));

  if (isStale) {
    parts.push("No recent activity");
  }

  if (isBeginnerFriendly(labels)) {
    parts.push("Good first issue label");
  }

  return parts.join(". ") || "Open issue";
}

export function normalizeIssue(raw: RawIssueWithPrCount): NormalizedIssue {
  const { issue, repo, project, matchedOpenPrs, languages } = raw;
  const labels = getLabelNames(issue.labels ?? []);
  const wipSignals = computeWipSignals(issue);
  const codeAreas = detectCodeAreas({ labels, body: issue.body, repo });

  const { status, isStale } = computeStatus(
    matchedOpenPrs,
    issue.updated_at ?? issue.created_at,
    hasWipSignal(wipSignals)
  );

  const readiness = computeReadiness(
    status,
    labels,
    issue.updated_at ?? issue.created_at,
    issue.comments ?? 0,
    isStale
  );

  const explanation = buildExplanation(
    status,
    matchedOpenPrs,
    isStale,
    labels,
    wipSignals
  );

  return {
    id: `${repo}#${issue.number}`,
    number: issue.number,
    title: issue.title ?? "Untitled",
    url: issue.html_url,
    repo,
    project,
    labels,
    languages: languages ?? [],
    state: issue.state,
    comments: issue.comments ?? 0,
    updatedAt: issue.updated_at ?? issue.created_at,
    createdAt: issue.created_at,
    isBeginnerFriendly: isBeginnerFriendly(labels),
    matchedOpenPrs,
    status,
    readiness,
    isStale,
    explanation,
    ...(wipSignals && { wipSignals }),
    ...(codeAreas && { codeAreas }),
  };
}
