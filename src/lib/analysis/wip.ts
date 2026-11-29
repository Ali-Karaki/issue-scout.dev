import type { WipSignals } from "../types";

/**
 * Work-in-progress signals derived only from data the GitHub issues *list*
 * call already returns (assignees + issue body). Comments are not fetched, so
 * claims made in comments ("can I take this?") are invisible here.
 */

/** Max assignee logins stored per issue, to keep the Redis payload small. */
export const MAX_STORED_ASSIGNEES = 3;

/** Only the start of long bodies is scanned for claim phrases. */
const MAX_BODY_SCAN_CHARS = 20_000;

// GitHub logins: alphanumeric + single hyphens, max 39 chars; apps end in [bot].
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;

interface AssigneeLike {
  login?: unknown;
}

export interface WipInput {
  assignees?: unknown;
  assignee?: unknown;
  body?: unknown;
}

function loginOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const login = (value as AssigneeLike).login;
  if (typeof login !== "string") return null;
  const trimmed = login.trim();
  return LOGIN_RE.test(trimmed) ? trimmed : null;
}

/** Unique, valid assignee logins in API order (`assignees`, falling back to `assignee`). */
export function extractAssignees(input: WipInput): string[] {
  const candidates: unknown[] = Array.isArray(input.assignees)
    ? [...input.assignees]
    : [];
  if (input.assignee) candidates.push(input.assignee);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const c of candidates) {
    const login = loginOf(c);
    if (!login) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(login);
  }
  return result;
}

/**
 * First-person statements that the author is (about to be) working on it.
 * Deliberately narrow: "willing to"/"happy to"/"would like to" are offers,
 * not claims, and issue templates often contain them as checkboxes.
 */
const CLAIM_PATTERNS: RegExp[] = [
  /\bi(?:'m| am) (?:currently |already |actively )?working on (?:a |the )?(?:fix|pr|pull request|patch|implementation|this)\b/i,
  /\bi(?:'ll| will) (?:submit|open|send|create|raise|put up) (?:a |the )?(?:pr|pull request|fix|patch)\b/i,
  /\bi(?:'ve| have) (?:already )?(?:started|begun) working on (?:this|it|a fix)\b/i,
  /\bpr (?:is )?(?:incoming|coming soon|on (?:the|its) way)\b/i,
];

/** Remove text that is not the author's own prose: code, HTML comments, quotes. */
function stripNonProse(body: string): string {
  return body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ");
}

function isClaimLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  // Quoted text is someone else's words.
  if (trimmed.startsWith(">")) return false;
  // Unchecked task-list items are unanswered template options.
  if (/^[-*+]\s*\[\s\]/.test(trimmed)) return false;
  // Questions ("Will I submit a PR?") are not claims.
  if (trimmed.endsWith("?")) return false;
  return CLAIM_PATTERNS.some((re) => re.test(trimmed));
}

/** True when the issue body itself says the author is working on a fix. */
export function hasAuthorClaim(body: unknown): boolean {
  if (typeof body !== "string" || !body) return false;
  const prose = stripNonProse(body.slice(0, MAX_BODY_SCAN_CHARS));
  // Normalise curly apostrophes so "I’m" matches.
  return prose
    .replace(/[‘’]/g, "'")
    .split(/\r?\n/)
    .some(isClaimLine);
}

/**
 * Build the stored WIP signals, or undefined when there are none (keeps the
 * cached payload small for the common case).
 */
export function computeWipSignals(input: WipInput): WipSignals | undefined {
  const all = extractAssignees(input);
  const authorClaim = hasAuthorClaim(input.body);
  if (all.length === 0 && !authorClaim) return undefined;

  const signals: WipSignals = {
    assignees: all.slice(0, MAX_STORED_ASSIGNEES),
  };
  if (all.length > MAX_STORED_ASSIGNEES) signals.assigneeCount = all.length;
  if (authorClaim) signals.authorClaim = true;
  return signals;
}

/** True when the signals suggest someone is working on the issue. */
export function hasWipSignal(signals: WipSignals | undefined | null): boolean {
  if (!signals) return false;
  return (
    (Array.isArray(signals.assignees) && signals.assignees.length > 0) ||
    signals.authorClaim === true
  );
}

/** Total assignee count, tolerating missing / partial cached data. */
export function totalAssignees(signals: WipSignals | undefined | null): number {
  if (!signals || !Array.isArray(signals.assignees)) return 0;
  return Math.max(signals.assignees.length, signals.assigneeCount ?? 0);
}

/** "@a, @b and 2 more" style list for explanations and tooltips. */
export function formatAssignees(signals: WipSignals | undefined | null): string {
  if (!signals || !Array.isArray(signals.assignees)) return "";
  const shown = signals.assignees.map((l) => `@${l}`);
  if (shown.length === 0) return "";
  const extra = totalAssignees(signals) - shown.length;
  const list = shown.join(", ");
  return extra > 0 ? `${list} and ${extra} more` : list;
}

/** Explanation fragments describing the WIP signals, in display order. */
export function describeWipSignals(
  signals: WipSignals | undefined | null
): string[] {
  const parts: string[] = [];
  const who = formatAssignees(signals);
  if (who) parts.push(`Assigned to ${who}`);
  if (signals?.authorClaim) parts.push("Author says they are working on it");
  return parts;
}
