/**
 * Storage layer for issue data in Upstash.
 *
 * Keys:
 *   issues:{projectId}  full normalized issue list for one project (gzip-compressed)
 *   issues:pool         bounded per-project subset used for the cross-project view (compressed)
 *   issues:summary      per-project counts for the home page (small, plain JSON)
 *
 * Why: the full dataset is ~270k issues (~200 MB as JSON). A single combined key
 * cannot be written or read per request, so the cross-project view reads the pool
 * (top issues per project, refreshed with every batch) and project pages read their
 * own key. Values are gzip+base64 so storage and bandwidth shrink ~6x. Legacy
 * uncompressed values are still readable and get rewritten compressed.
 */
import { gzipSync, gunzipSync } from "node:zlib";
import { CACHE_REVALIDATE_SECONDS } from "./constants";
import { PROJECTS } from "./projects.config";
import { kvDel, kvGet, kvMGet, kvSet } from "./kv";
import { applyFiltersAndSort, INITIAL_FILTERS } from "./filters";
import type { NormalizedIssue } from "./types";

export interface IssuesSummary {
  total: number;
  likelyUnclaimed: number;
  beginnerFriendly: number;
  stale: number;
  reposCovered: number;
  failedRepos: string[];
}

export interface ProjectIssues {
  issues: NormalizedIssue[];
  summary: IssuesSummary;
}

export interface ProjectSummary {
  [projectId: string]: { total: number; unclaimed: number };
}

export interface PoolEntry {
  issues: NormalizedIssue[];
  summary: IssuesSummary;
}

export interface IssuePool {
  v: 1;
  updatedAt: string;
  projects: Record<string, PoolEntry>;
}

interface CompressedBlob {
  v: 2;
  gz: string;
}

export const POOL_KEY = "issues:pool";
export const SUMMARY_KEY = "issues:summary";
export const LEGACY_ALL_KEY = "issues:all";
/** Best-ranked issues kept per project in the cross-project pool. */
export const POOL_TOP_PER_PROJECT = 100;
/** Extra beginner-friendly issues per project beyond the top slice. */
export const POOL_BEGINNER_EXTRA = 50;
/**
 * Max keys per MGET. Upstash's free plan caps a request at 10 MB, so batches
 * stay small and fall back to single GETs if a batch is still too big.
 */
const MGET_CHUNK = 5;
/** Refuse to write a value that would exceed the 10 MB request cap. */
export const MAX_VALUE_BYTES = 9_500_000;

export const projectKey = (id: string) => `issues:${id}`;

// ---------- encoding ----------

export function encodeValue(value: unknown): CompressedBlob {
  return { v: 2, gz: gzipSync(Buffer.from(JSON.stringify(value), "utf8")).toString("base64") };
}

function isCompressed(raw: unknown): raw is CompressedBlob {
  return (
    typeof raw === "object" &&
    raw !== null &&
    (raw as CompressedBlob).v === 2 &&
    typeof (raw as CompressedBlob).gz === "string"
  );
}

/** Decode a stored value: compressed blob, or legacy plain JSON object. */
export function decodeValue<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (isCompressed(raw)) {
    try {
      return JSON.parse(gunzipSync(Buffer.from(raw.gz, "base64")).toString("utf8")) as T;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" ? (raw as T) : null;
}

function isProjectIssues(v: unknown): v is ProjectIssues {
  return (
    typeof v === "object" &&
    v !== null &&
    Array.isArray((v as ProjectIssues).issues) &&
    typeof (v as ProjectIssues).summary === "object" &&
    (v as ProjectIssues).summary !== null
  );
}

// ---------- per-instance memory cache ----------
// Serverless instances are reused between requests; caching decoded values for a
// few minutes avoids re-downloading multi-MB values on every CDN miss.

const MEM_TTL_MS = 5 * 60 * 1000;
const MEM_MAX_ENTRIES = 12;
const mem = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

function memGet<T>(key: string): T | undefined {
  const hit = mem.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > MEM_TTL_MS) {
    mem.delete(key);
    return undefined;
  }
  mem.delete(key);
  mem.set(key, hit); // LRU bump
  return hit.value as T;
}

function memSet(key: string, value: unknown): void {
  mem.delete(key);
  mem.set(key, { at: Date.now(), value });
  while (mem.size > MEM_MAX_ENTRIES) {
    const oldest = mem.keys().next().value;
    if (oldest === undefined) break;
    mem.delete(oldest);
  }
}

/** Read through the memory cache, collapsing concurrent loads of the same key. */
async function cached<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
  const hit = memGet<T>(key);
  if (hit !== undefined) return hit;
  const pending = inflight.get(key) as Promise<T | null> | undefined;
  if (pending) return pending;
  const p = load()
    .then((value) => {
      if (value !== null) memSet(key, value);
      return value;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** For tests only. */
export function __resetIssuesStoreForTesting(): void {
  mem.clear();
  inflight.clear();
}

// ---------- summaries ----------

export function summarize(issues: NormalizedIssue[], failedRepos: string[] = []): IssuesSummary {
  let likelyUnclaimed = 0;
  let beginnerFriendly = 0;
  let stale = 0;
  const repos = new Set<string>();
  for (const i of issues) {
    if (i.status === "likely_unclaimed") likelyUnclaimed++;
    if (i.isBeginnerFriendly) beginnerFriendly++;
    if (i.isStale) stale++;
    repos.add(i.repo);
  }
  return {
    total: issues.length,
    likelyUnclaimed,
    beginnerFriendly,
    stale,
    reposCovered: repos.size,
    failedRepos: [...new Set(failedRepos)],
  };
}

function addSummaries(parts: IssuesSummary[]): IssuesSummary {
  const out: IssuesSummary = {
    total: 0,
    likelyUnclaimed: 0,
    beginnerFriendly: 0,
    stale: 0,
    reposCovered: 0,
    failedRepos: [],
  };
  const failed = new Set<string>();
  for (const s of parts) {
    out.total += s.total ?? 0;
    out.likelyUnclaimed += s.likelyUnclaimed ?? 0;
    out.beginnerFriendly += s.beginnerFriendly ?? 0;
    out.stale += s.stale ?? 0;
    out.reposCovered += s.reposCovered ?? 0;
    for (const r of s.failedRepos ?? []) failed.add(r);
  }
  out.failedRepos = [...failed];
  return out;
}

// ---------- pool ----------

/** Pick the issues a project contributes to the cross-project view. */
export function selectPoolIssues(issues: NormalizedIssue[]): NormalizedIssue[] {
  const ranked = applyFiltersAndSort(issues, INITIAL_FILTERS);
  const top = ranked.slice(0, POOL_TOP_PER_PROJECT);
  const taken = new Set(top.map((i) => i.id));
  const beginners: NormalizedIssue[] = [];
  for (let k = POOL_TOP_PER_PROJECT; k < ranked.length && beginners.length < POOL_BEGINNER_EXTRA; k++) {
    const i = ranked[k]!;
    if (i.isBeginnerFriendly && !taken.has(i.id)) beginners.push(i);
  }
  return top.concat(beginners);
}

export function poolEntryFor(data: ProjectIssues): PoolEntry {
  return { issues: selectPoolIssues(data.issues), summary: data.summary };
}

const knownProjectIds = () => new Set(PROJECTS.map((p) => p.id));

/** Flatten the pool into one response; drops projects no longer configured. */
export function combinePool(pool: IssuePool): ProjectIssues {
  const known = knownProjectIds();
  const issues: NormalizedIssue[] = [];
  const summaries: IssuesSummary[] = [];
  for (const proj of PROJECTS) {
    const entry = pool.projects[proj.id];
    if (!entry || !known.has(proj.id)) continue;
    for (const i of entry.issues) issues.push(i);
    summaries.push(entry.summary);
  }
  return { issues, summary: addSummaries(summaries) };
}

export function projectSummaryFromPool(pool: IssuePool): ProjectSummary {
  const out: ProjectSummary = {};
  const known = knownProjectIds();
  for (const [id, entry] of Object.entries(pool.projects)) {
    if (!known.has(id)) continue;
    out[id] = { total: entry.summary.total, unclaimed: entry.summary.likelyUnclaimed };
  }
  return out;
}

// ---------- reads ----------

async function readRaw<T>(key: string): Promise<T | null> {
  return decodeValue<T>(await kvGet<unknown>(key));
}

/** MGET in small chunks; a chunk that fails (e.g. too large) is retried key by key. */
async function mgetRaw(keys: string[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let k = 0; k < keys.length; k += MGET_CHUNK) {
    const chunk = keys.slice(k, k + MGET_CHUNK);
    const raws = await kvMGet<unknown>(chunk);
    if (raws) {
      out.push(...raws);
    } else {
      for (const key of chunk) out.push(await kvGet<unknown>(key));
    }
  }
  return out;
}

/** Full issue list for one project (memory-cached). */
export async function readProject(id: string, opts?: { fresh?: boolean }): Promise<ProjectIssues | null> {
  const load = async () => {
    const v = await readRaw<unknown>(projectKey(id));
    return isProjectIssues(v) ? v : null;
  };
  return opts?.fresh ? load() : cached(projectKey(id), load);
}

/** Full issue lists for several projects via chunked MGET. Missing ones are omitted. */
export async function readProjects(ids: string[]): Promise<ProjectIssues[]> {
  const out: ProjectIssues[] = [];
  const toFetch: string[] = [];
  for (const id of ids) {
    const hit = memGet<ProjectIssues>(projectKey(id));
    if (hit) out.push(hit);
    else toFetch.push(id);
  }
  const raws = await mgetRaw(toFetch.map(projectKey));
  raws.forEach((raw, j) => {
    const v = decodeValue<unknown>(raw);
    if (isProjectIssues(v)) {
      memSet(projectKey(toFetch[j]!), v);
      out.push(v);
    }
  });
  return out;
}

export async function readPool(opts?: { fresh?: boolean }): Promise<IssuePool | null> {
  const load = async () => {
    const v = await readRaw<IssuePool>(POOL_KEY);
    return v && v.v === 1 && typeof v.projects === "object" && v.projects !== null ? v : null;
  };
  return opts?.fresh ? load() : cached(POOL_KEY, load);
}

/** Cross-project view: pool if present, else the legacy combined key (transition only). */
export async function readCombined(): Promise<ProjectIssues | null> {
  return cached("combined", async () => {
    const pool = await readPool();
    if (pool && Object.keys(pool.projects).length > 0) return combinePool(pool);
    const legacy = await readRaw<unknown>(LEGACY_ALL_KEY);
    return isProjectIssues(legacy) && legacy.issues.length > 0 ? legacy : null;
  });
}

export async function readProjectSummary(): Promise<ProjectSummary | null> {
  const summary = await kvGet<ProjectSummary>(SUMMARY_KEY);
  if (summary && typeof summary === "object" && Object.keys(summary).length > 0) return summary;
  const pool = await readPool();
  if (!pool) return summary ?? null;
  const rebuilt = projectSummaryFromPool(pool);
  if (Object.keys(rebuilt).length === 0) return null;
  await kvSet(SUMMARY_KEY, rebuilt, CACHE_REVALIDATE_SECONDS);
  return rebuilt;
}

// ---------- writes (cron only) ----------

export async function writeProject(id: string, data: ProjectIssues): Promise<boolean> {
  const blob = encodeValue(data);
  if (blob.gz.length > MAX_VALUE_BYTES) {
    console.warn(`[issues-store] ${id}: ${blob.gz.length} bytes compressed exceeds the request cap; not written`);
    return false;
  }
  const ok = await kvSet(projectKey(id), blob, CACHE_REVALIDATE_SECONDS);
  if (ok) memSet(projectKey(id), data);
  return ok;
}

async function writePool(pool: IssuePool): Promise<boolean> {
  const blob = encodeValue(pool);
  if (blob.gz.length > MAX_VALUE_BYTES) {
    console.warn(`[issues-store] pool: ${blob.gz.length} bytes compressed exceeds the request cap; not written`);
    return false;
  }
  const ok = await kvSet(POOL_KEY, blob, CACHE_REVALIDATE_SECONDS);
  if (!ok) return false;
  memSet(POOL_KEY, pool);
  mem.delete("combined");
  await kvSet(SUMMARY_KEY, projectSummaryFromPool(pool), CACHE_REVALIDATE_SECONDS);
  return true;
}

/**
 * Build the pool from every per-project key, streaming in MGET chunks so memory
 * stays bounded. Legacy uncompressed values are rewritten compressed on the way.
 * Cron-only: reads every project once.
 */
export async function buildPoolFromStore(): Promise<IssuePool> {
  const pool: IssuePool = { v: 1, updatedAt: new Date().toISOString(), projects: {} };
  const ids = PROJECTS.map((p) => p.id);
  for (let k = 0; k < ids.length; k += MGET_CHUNK) {
    const chunk = ids.slice(k, k + MGET_CHUNK);
    const raws = await mgetRaw(chunk.map(projectKey));
    for (let j = 0; j < chunk.length; j++) {
      const raw = raws[j];
      const v = decodeValue<unknown>(raw);
      if (!isProjectIssues(v)) continue;
      pool.projects[chunk[j]!] = poolEntryFor(v);
      if (!isCompressed(raw)) await writeProject(chunk[j]!, v);
    }
  }
  return pool;
}

/**
 * Put freshly refreshed projects into the pool and persist it (plus the summary).
 * Builds the pool from storage first if it does not exist yet.
 */
export async function updatePool(entries: Record<string, PoolEntry>): Promise<boolean> {
  let pool = await readPool({ fresh: true });
  const built = !pool;
  if (!pool) pool = await buildPoolFromStore();
  const known = knownProjectIds();
  for (const id of Object.keys(pool.projects)) {
    if (!known.has(id)) delete pool.projects[id];
  }
  for (const [id, entry] of Object.entries(entries)) {
    if (known.has(id)) pool.projects[id] = entry;
  }
  pool.updatedAt = new Date().toISOString();
  const ok = await writePool(pool);
  if (ok && built) await kvDel(LEGACY_ALL_KEY);
  return ok;
}
