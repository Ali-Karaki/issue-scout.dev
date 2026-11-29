import { vi, describe, it, expect, beforeEach } from "vitest";
import {
  __resetIssuesStoreForTesting,
  combinePool,
  decodeValue,
  encodeValue,
  POOL_BEGINNER_EXTRA,
  POOL_TOP_PER_PROJECT,
  readProjects,
  selectPoolIssues,
  summarize,
  updatePool,
  poolEntryFor,
  type IssuePool,
} from "../issues-store";
import { PROJECTS } from "../projects.config";
import { applyFiltersAndSort, INITIAL_FILTERS } from "../filters";
import type { NormalizedIssue } from "../types";

const store = new Map<string, unknown>();
const mockKvSet = vi.fn(async (key: string, value: unknown) => {
  store.set(key, value);
  return true;
});
const mockKvDel = vi.fn(async (key: string) => {
  store.delete(key);
  return true;
});
const mockKvMGet = vi.fn(async (keys: string[]) => keys.map((k) => store.get(k) ?? null));

vi.mock("../kv", () => ({
  kvGet: async (key: string) => store.get(key) ?? null,
  kvSet: (key: string, value: unknown) => mockKvSet(key, value),
  kvDel: (key: string) => mockKvDel(key),
  kvMGet: (keys: string[]) => mockKvMGet(keys),
}));

// Seeded PRNG so failures reproduce.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function makeIssue(project: string, n: number, r: () => number = Math.random): NormalizedIssue {
  const statuses = ["likely_unclaimed", "possible_wip", "stale"] as const;
  const readiness = ["high", "medium", "low"] as const;
  const status = statuses[Math.floor(r() * 3)]!;
  return {
    id: `${project}/repo#${n}`,
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/${project}/repo/issues/${n}`,
    repo: `${project}/repo`,
    project,
    labels: [],
    languages: ["TypeScript"],
    state: "open",
    comments: Math.floor(r() * 20),
    updatedAt: new Date(Date.UTC(2026, 0, 1) + Math.floor(r() * 3e10)).toISOString(),
    createdAt: "2025-01-01T00:00:00.000Z",
    isBeginnerFriendly: r() < 0.1,
    matchedOpenPrs: status === "possible_wip" ? 1 : 0,
    status,
    readiness: readiness[Math.floor(r() * 3)]!,
    isStale: status === "stale",
    explanation: "",
  };
}

function project(id: string, count: number, seed = 1) {
  const r = rng(seed);
  const issues = Array.from({ length: count }, (_, i) => makeIssue(id, i + 1, r));
  return { issues, summary: summarize(issues) };
}

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  __resetIssuesStoreForTesting();
});

describe("encodeValue / decodeValue", () => {
  it("round-trips and compresses", () => {
    const data = project("p", 500);
    const blob = encodeValue(data);
    expect(decodeValue(blob)).toEqual(data);
    expect(blob.gz.length).toBeLessThan(JSON.stringify(data).length / 3);
  });

  it("reads legacy plain objects and rejects junk", () => {
    const legacy = project("p", 3);
    expect(decodeValue(legacy)).toEqual(legacy);
    expect(decodeValue({ v: 2, gz: "not-gzip" })).toBeNull();
    expect(decodeValue("a string")).toBeNull();
    expect(decodeValue(null)).toBeNull();
  });
});

describe("selectPoolIssues (randomized)", () => {
  it("keeps the best-ranked slice plus extra beginners, no duplicates", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      const size = Math.floor(r() * 600);
      const { issues } = project("p", size, seed);
      const pool = selectPoolIssues(issues);
      const ranked = applyFiltersAndSort(issues, INITIAL_FILTERS);

      // Top slice is exactly the ranking's head.
      const top = pool.slice(0, Math.min(POOL_TOP_PER_PROJECT, size));
      expect(top.map((i) => i.id)).toEqual(
        ranked.slice(0, POOL_TOP_PER_PROJECT).map((i) => i.id)
      );
      // Extras are beginner-friendly, capped, and none are dropped unless the cap is hit.
      const extras = pool.slice(top.length);
      expect(extras.every((i) => i.isBeginnerFriendly)).toBe(true);
      expect(extras.length).toBeLessThanOrEqual(POOL_BEGINNER_EXTRA);
      const allBeginnersOutsideTop = ranked
        .slice(POOL_TOP_PER_PROJECT)
        .filter((i) => i.isBeginnerFriendly).length;
      expect(extras.length).toBe(Math.min(POOL_BEGINNER_EXTRA, allBeginnersOutsideTop));
      expect(new Set(pool.map((i) => i.id)).size).toBe(pool.length);
      expect(pool.length).toBeLessThanOrEqual(POOL_TOP_PER_PROJECT + POOL_BEGINNER_EXTRA);
    }
  });
});

describe("updatePool", () => {
  const [a, b, c] = PROJECTS.map((p) => p.id);

  it("builds the pool from storage on first run, compressing legacy values", async () => {
    store.set(`issues:${a}`, project(a!, 300, 2)); // legacy plain JSON
    store.set(`issues:${b}`, encodeValue(project(b!, 20, 3)));
    store.set("issues:all", { issues: [], summary: {} });

    await updatePool({ [c!]: poolEntryFor(project(c!, 5, 4)) });

    const pool = decodeValue<IssuePool>(store.get("issues:pool"))!;
    expect(Object.keys(pool.projects).sort()).toEqual([a, b, c].sort());
    expect(pool.projects[a!]!.issues.length).toBeLessThanOrEqual(
      POOL_TOP_PER_PROJECT + POOL_BEGINNER_EXTRA
    );
    expect(pool.projects[a!]!.summary.total).toBe(300);
    expect(store.get(`issues:${a}`)).toMatchObject({ v: 2 });
    expect(store.has("issues:all")).toBe(false);
    expect(store.get("issues:summary")).toMatchObject({ [a!]: { total: 300 } });
  });

  it("replaces only refreshed projects and drops unknown ones", async () => {
    const pool: IssuePool = {
      v: 1,
      updatedAt: "2026-01-01T00:00:00Z",
      projects: {
        [a!]: poolEntryFor(project(a!, 10, 5)),
        [b!]: poolEntryFor(project(b!, 10, 6)),
        "gone-project": poolEntryFor(project("gone", 10, 7)),
      },
    };
    store.set("issues:pool", encodeValue(pool));

    await updatePool({ [b!]: poolEntryFor(project(b!, 3, 8)) });

    const next = decodeValue<IssuePool>(store.get("issues:pool"))!;
    expect(next.projects[a!]).toEqual(pool.projects[a!]);
    expect(next.projects[b!]!.summary.total).toBe(3);
    expect(next.projects["gone-project"]).toBeUndefined();
    expect(mockKvMGet).not.toHaveBeenCalled(); // no full rebuild when a pool exists
  });

  it("combinePool sums summaries across projects", () => {
    const pa = project(a!, 250, 9);
    const pb = project(b!, 7, 10);
    const combined = combinePool({
      v: 1,
      updatedAt: "",
      projects: { [a!]: poolEntryFor(pa), [b!]: poolEntryFor(pb) },
    });
    expect(combined.summary.total).toBe(257);
    expect(combined.issues.length).toBe(
      selectPoolIssues(pa.issues).length + pb.issues.length
    );
  });
});

describe("10 MB request cap", () => {
  it("falls back to single GETs when an MGET batch fails", async () => {
    const ids = PROJECTS.slice(0, 7).map((p) => p.id);
    for (const id of ids) store.set(`issues:${id}`, encodeValue(project(id, 2)));
    mockKvMGet.mockResolvedValueOnce(null as never); // first chunk too large

    const got = await readProjects(ids);

    expect(got).toHaveLength(7);
  });

  it("refuses to write a value over the cap", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const big = project("p", 1);
    // Random titles don't compress, so this exceeds MAX_VALUE_BYTES after gzip+base64.
    big.issues[0]!.title = Array.from({ length: 11_000_000 }, () =>
      String.fromCharCode(33 + Math.floor(Math.random() * 90))
    ).join("");
    const { writeProject } = await import("../issues-store");

    expect(await writeProject("p", big)).toBe(false);
    expect(store.has("issues:p")).toBe(false);
    warn.mockRestore();
  });
});

describe("readProjects", () => {
  it("reads in small MGET chunks and caches", async () => {
    const ids = PROJECTS.slice(0, 25).map((p) => p.id);
    for (const id of ids) store.set(`issues:${id}`, encodeValue(project(id, 2)));

    const first = await readProjects(ids);
    const second = await readProjects(ids);

    expect(first).toHaveLength(25);
    expect(second).toHaveLength(25);
    expect(mockKvMGet.mock.calls.every(([keys]) => keys.length <= 5)).toBe(true);
    // Memory cache holds at most 12 entries, so the second read refetches only the evicted ones.
    const fetched = mockKvMGet.mock.calls.flatMap(([keys]) => keys).length;
    expect(fetched).toBeLessThan(50);
  });
});
