export type IssueStatus = "likely_unclaimed" | "possible_wip" | "stale";

export type ReadinessTier = "high" | "medium" | "low";

export interface NormalizedIssue {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  project: string;
  labels: string[];
  languages: string[];
  state: string;
  comments: number;
  updatedAt: string;
  createdAt: string;
  isBeginnerFriendly: boolean;
  matchedOpenPrs: number;
  status: IssueStatus;
  readiness: ReadinessTier;
  isStale: boolean;
  explanation: string;
  /** Public "someone is on it" signals (absent in older cached data). */
  wipSignals?: WipSignals;
  /** Heuristic code areas from labels/body, max 3 (absent in older cached data). */
  codeAreas?: string[];
}

export interface WipSignals {
  /** Assignee logins, capped (see MAX_STORED_ASSIGNEES). */
  assignees: string[];
  /** Total assignees, only set when more than the stored cap. */
  assigneeCount?: number;
  /** Issue body says the author is working on it. */
  authorClaim?: boolean;
}
