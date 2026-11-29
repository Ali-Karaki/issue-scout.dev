/**
 * Extract references to other GitHub issues from an issue body.
 *
 * Recognised forms:
 *   - `#123`                                    (same repo)
 *   - `owner/repo#123`
 *   - `https://github.com/owner/repo/issues/123`
 *
 * Pull request URLs (`/pull/123`) are ignored on purpose: links from issues to
 * PRs are already covered by the open-PR matching in github.ts, and a PR is
 * never a duplicate target for an issue.
 *
 * A reference is marked `duplicate` when it directly follows an explicit marker
 * such as "duplicate of", "dupe of", "same as" or "duplicates", unless the
 * marker is negated ("not a duplicate of #1").
 *
 * Text inside fenced code blocks, inline code and HTML comments (issue template
 * boilerplate) is skipped, as are non-GitHub URLs, so anchors like
 * `https://example.com/#123` do not count.
 *
 * This is deliberately separate from `extractFromBody` in github.ts, which
 * answers a different question (which issues an open PR fixes/closes).
 */

export type ReferenceKind = "duplicate" | "reference";

export interface IssueReference {
  repo: string;
  number: number;
  kind: ReferenceKind;
}

export const MAX_REFERENCES = 5;
/** Bodies can be up to 65k chars; references nearly always sit near the top. */
export const MAX_SCAN_CHARS = 20_000;
const MAX_ISSUE_NUMBER = 9_999_999;

const URL_OR_SHORTHAND =
  /(https?:\/\/[^\s<>()[\]{}"'`]+)|(?<![\w/.&#@-])(?:([A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+))?#([1-9]\d{0,6})(?![\w-])/g;

const GITHUB_ISSUE_URL =
  /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+)\/(issues|pull)\/([1-9]\d{0,6})(?:[/?#].*)?$/i;

const DUPLICATE_MARKER =
  /\b(?:dup(?:e|licate)?s?(?:\s+of)?|same\s+(?:issue\s+|problem\s+|bug\s+)?as)\s*(?:[:\-–]\s*)?\[?$/i;
const NEGATION = /\b(?:not|isn'?t|aren'?t|no|never)\s+(?:an?\s+|the\s+)?$/i;
/** How far back from a reference to look for a marker. */
const MARKER_WINDOW = 48;

/** Remove code blocks, inline code and HTML comments; linear time. */
export function stripNonProse(text: string): string {
  const withoutComments = text.replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of withoutComments.split(/\r?\n/)) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (m) {
      fence = m[1]!;
      continue;
    }
    out.push(line.replace(/`[^`\n]*`/g, " "));
  }
  return out.join("\n");
}

function isDuplicateContext(prefix: string): boolean {
  const m = DUPLICATE_MARKER.exec(prefix);
  if (!m) return false;
  const beforeMarker = prefix.slice(0, m.index);
  return !NEGATION.test(beforeMarker);
}

function trimUrl(url: string): string {
  return url.replace(/[.,;:!?)\]]+$/, "");
}

export function extractReferences(
  body: string | null | undefined,
  currentRepo: string,
  selfNumber?: number,
  max = MAX_REFERENCES
): IssueReference[] {
  if (!body || typeof body !== "string" || !currentRepo) return [];
  const text = stripNonProse(body.slice(0, MAX_SCAN_CHARS));
  const current = currentRepo.toLowerCase();

  const byKey = new Map<string, IssueReference>();
  const re = new RegExp(URL_OR_SHORTHAND.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let repo: string;
    let num: number;
    if (m[1]) {
      const u = GITHUB_ISSUE_URL.exec(trimUrl(m[1]));
      if (!u || u[3]!.toLowerCase() !== "issues") continue;
      repo = `${u[1]}/${u[2]}`;
      num = parseInt(u[4]!, 10);
    } else {
      repo = m[2] ?? currentRepo;
      num = parseInt(m[3]!, 10);
    }
    if (!Number.isFinite(num) || num < 1 || num > MAX_ISSUE_NUMBER) continue;
    if (repo.toLowerCase() === current) repo = currentRepo;
    if (repo === currentRepo && num === selfNumber) continue;

    const prefix = text.slice(Math.max(0, m.index - MARKER_WINDOW), m.index);
    const kind: ReferenceKind = isDuplicateContext(prefix)
      ? "duplicate"
      : "reference";
    const key = `${repo.toLowerCase()}#${num}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { repo, number: num, kind });
    } else if (kind === "duplicate") {
      existing.kind = "duplicate";
    }
  }

  const all = [...byKey.values()];
  // Duplicates first (stable), then references in order of appearance.
  const sorted = [
    ...all.filter((r) => r.kind === "duplicate"),
    ...all.filter((r) => r.kind === "reference"),
  ];
  return sorted.slice(0, Math.max(0, max));
}
