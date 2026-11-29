/**
 * Possible-duplicate detection within one repo's open issues.
 *
 * Signals, strongest first:
 *   1. explicit marker in the body ("duplicate of #12")       -> reason "marker"
 *   2. a "duplicate"-style label + a target from (3) or a same-repo body ref -> "label"
 *   3. title similarity with an OLDER open issue in the same repo -> "title"
 *
 * Title similarity is Jaccard over normalized title tokens with a conservative
 * threshold and a minimum token count. Candidate pairs come from a prefix-filtered
 * inverted index (rarest tokens first), so two titles with Jaccard >= t always share
 * an indexed token, and each issue checks at most MAX_CANDIDATES others: O(n·k).
 *
 * Each duplicate points directly at its best older match (no transitive chaining),
 * so "possible duplicate of #n" is always backed by a direct comparison.
 */

import type { DuplicateOf, NormalizedIssue } from "../types";

export const TITLE_SIMILARITY_THRESHOLD = 0.7;
export const MIN_TITLE_TOKENS = 4;
export const MAX_CANDIDATES = 200;
const EPS = 1e-9;

const DUPLICATE_LABEL = /(^|[^a-z])dup(e|licate|licated)?s?($|[^a-z])/i;

export function isDuplicateLabel(label: string): boolean {
  return typeof label === "string" && DUPLICATE_LABEL.test(label);
}

/** True when the issue is flagged as a possible duplicate (for the hideDuplicates filter). */
export function isPossibleDuplicate(
  issue: Pick<NormalizedIssue, "duplicateOf" | "labels">
): boolean {
  if (issue.duplicateOf) return true;
  return (issue.labels ?? []).some(isDuplicateLabel);
}

const STOPWORDS = new Set(
  (
    "a an the and or but if of in on at to for from by with without into onto over under " +
    "is are was were be been being am do does did done doing has have had having " +
    "it its this that these those there here i we you he she they me my our your their " +
    "not no can cant cannot could should would will wont may might must shall " +
    "when where while why how what which who whom whose after before during " +
    "as so than then too very just also only some any all each other more most such " +
    "up down out off again further once about against between through use using used " +
    "get gets getting got make makes making work works working doesnt dont isnt " +
    // Template/category words that appear across unrelated issue titles.
    "bug bugs feature request feat issue issues error errors problem question " +
    "enhancement proposal rfc help support docs doc documentation fix fixes " +
    "add adding new update improve improvement suggestion idea"
  ).split(/\s+/)
);

function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return token.slice(0, -3) + "y";
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss"))
    return token.slice(0, -1);
  return token;
}

/** Normalized, de-duplicated title tokens (stopwords and 1-char tokens removed). */
export function titleTokens(title: string | null | undefined): string[] {
  if (!title || typeof title !== "string") return [];
  const raw = title
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u);
  const seen = new Set<string>();
  for (const t of raw) {
    if (t.length < 2 || STOPWORDS.has(t)) continue;
    const s = stem(t);
    if (s.length < 2 || STOPWORDS.has(s)) continue;
    seen.add(s);
  }
  return [...seen];
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  const set = new Set(large);
  let inter = 0;
  for (const t of small) if (set.has(t)) inter++;
  return inter / (a.length + b.length - inter);
}

export interface DedupeInput {
  repo: string;
  number: number;
  title: string | null | undefined;
  createdAt: string;
  labels: string[];
  /** Body references, already extracted (duplicate-kind first). */
  refs?: { repo: string; number: number; kind: "duplicate" | "reference" }[];
}

function createdMs(s: string): number {
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
}

function issueKey(repo: string, num: number): string {
  return `${repo.toLowerCase()}#${num}`;
}

/**
 * Best older same-repo title match for every issue in `items` (which must all be
 * from one repo). Returns a map from index in `items` to index of the match.
 */
export function findTitleMatches(
  items: readonly Pick<DedupeInput, "number" | "title" | "createdAt">[],
  threshold = TITLE_SIMILARITY_THRESHOLD,
  minTokens = MIN_TITLE_TOKENS,
  maxCandidates = MAX_CANDIDATES
): Map<number, number> {
  const tokens = items.map((it) => titleTokens(it.title));
  const df = new Map<string, number>();
  for (const ts of tokens) {
    if (ts.length < minTokens) continue;
    for (const t of ts) df.set(t, (df.get(t) ?? 0) + 1);
  }

  const order = items
    .map((_, i) => i)
    .filter((i) => tokens[i]!.length >= minTokens)
    .sort(
      (a, b) =>
        createdMs(items[a]!.createdAt) - createdMs(items[b]!.createdAt) ||
        items[a]!.number - items[b]!.number
    );

  const index = new Map<string, number[]>();
  const matches = new Map<number, number>();
  const stamp = new Int32Array(items.length).fill(-1);

  for (const i of order) {
    // Rarest tokens first; ties broken alphabetically for determinism.
    const ts = [...tokens[i]!].sort(
      (x, y) => df.get(x)! - df.get(y)! || (x < y ? -1 : x > y ? 1 : 0)
    );
    const prefixLen = ts.length - Math.ceil(threshold * ts.length - EPS) + 1;
    let best = -1;
    let bestScore = 0;
    let checked = 0;

    probe: for (let p = 0; p < prefixLen; p++) {
      const postings = index.get(ts[p]!);
      if (!postings) continue;
      // Newest older issues first.
      for (let k = postings.length - 1; k >= 0; k--) {
        const j = postings[k]!;
        if (stamp[j] === i) continue;
        stamp[j] = i;
        // Same issue listed twice (pagination overlap) is not a duplicate of itself.
        if (items[j]!.number === items[i]!.number) continue;
        if (++checked > maxCandidates) break probe;
        const len = tokens[j]!.length;
        if (len < threshold * ts.length - EPS || ts.length < threshold * len - EPS)
          continue;
        const score = jaccard(ts, tokens[j]!);
        if (
          score >= threshold &&
          (score > bestScore ||
            (score === bestScore &&
              createdMs(items[j]!.createdAt) < createdMs(items[best]!.createdAt)))
        ) {
          best = j;
          bestScore = score;
        }
      }
    }
    if (best >= 0) matches.set(i, best);

    for (let p = 0; p < prefixLen; p++) {
      const t = ts[p]!;
      const list = index.get(t);
      if (list) list.push(i);
      else index.set(t, [i]);
    }
  }
  return matches;
}

/**
 * Compute `duplicateOf` for each item. Items may span several repos; title
 * similarity only compares issues within the same repo. Returns one entry per
 * input (undefined when not a possible duplicate).
 */
export function computeDuplicates(
  items: readonly DedupeInput[]
): (DuplicateOf | undefined)[] {
  const result: (DuplicateOf | undefined)[] = new Array(items.length).fill(
    undefined
  );

  const byRepo = new Map<string, number[]>();
  items.forEach((it, i) => {
    const k = (it.repo ?? "").toLowerCase();
    const list = byRepo.get(k);
    if (list) list.push(i);
    else byRepo.set(k, [i]);
  });

  const titleMatch = new Map<number, number>();
  for (const idxs of byRepo.values()) {
    const local = findTitleMatches(idxs.map((i) => items[i]!));
    for (const [a, b] of local) titleMatch.set(idxs[a]!, idxs[b]!);
  }

  items.forEach((it, i) => {
    const self = issueKey(it.repo, it.number);
    const refs = (it.refs ?? []).filter(
      (r) => issueKey(r.repo, r.number) !== self
    );

    const marker = refs.find((r) => r.kind === "duplicate");
    if (marker) {
      result[i] = { repo: marker.repo, number: marker.number, reason: "marker" };
      return;
    }

    const match = titleMatch.get(i);
    const target = match !== undefined ? items[match]! : undefined;
    const labelled = (it.labels ?? []).some(isDuplicateLabel);

    if (labelled) {
      if (target) {
        result[i] = { repo: target.repo, number: target.number, reason: "label" };
        return;
      }
      const sameRepo = refs.find(
        (r) => r.repo.toLowerCase() === it.repo.toLowerCase()
      );
      if (sameRepo) {
        result[i] = { repo: sameRepo.repo, number: sameRepo.number, reason: "label" };
        return;
      }
    }

    if (target) {
      result[i] = { repo: target.repo, number: target.number, reason: "title" };
    }
  });

  return result;
}
