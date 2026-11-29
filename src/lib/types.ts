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
  /** Other issues this one's body points to (capped). Absent in older cached data. */
  related?: RelatedIssue[];
  /** Set when this issue looks like a duplicate of another (never used to hide by default). */
  duplicateOf?: DuplicateOf;
  /** Public "someone is on it" signals (absent in older cached data). */
  wipSignals?: WipSignals;
  /** Heuristic code areas from labels/body, max 3 (absent in older cached data). */
  codeAreas?: string[];
}

export type RelatedIssueKind = "duplicate" | "reference";

export interface RelatedIssue {
  /** "owner/repo" of the referenced issue. */
  repo: string;
  number: number;
  kind: RelatedIssueKind;
  /** True when `repo` belongs to a different tracked project. */
  crossProject?: boolean;
  /** Tracked project id of `repo`, set only when crossProject. */
  project?: string;
}

export type DuplicateReason = "marker" | "label" | "title";

export interface DuplicateOf {
  repo: string;
  number: number;
  reason: DuplicateReason;
}

export interface WipSignals {
  /** Assignee logins, capped (see MAX_STORED_ASSIGNEES). */
  assignees: string[];
  /** Total assignees, only set when more than the stored cap. */
  assigneeCount?: number;
  /** Issue body says the author is working on it. */
  authorClaim?: boolean;
}
