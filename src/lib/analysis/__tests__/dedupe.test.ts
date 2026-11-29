import { describe, it, expect } from "vitest";
import {
  computeDuplicates,
  findTitleMatches,
  isDuplicateLabel,
  isPossibleDuplicate,
  jaccard,
  titleTokens,
  TITLE_SIMILARITY_THRESHOLD,
  type DedupeInput,
} from "../dedupe";

let seq = 0;
function item(overrides: Partial<DedupeInput> = {}): DedupeInput {
  seq += 1;
  return {
    repo: "owner/repo",
    number: seq,
    title: `Unique title number ${seq}`,
    createdAt: new Date(Date.UTC(2024, 0, 1) + seq * 60_000).toISOString(),
    labels: [],
    ...overrides,
  };
}

describe("titleTokens", () => {
  it("lowercases, removes stopwords/template words, stems plurals and dedupes", () => {
    expect(titleTokens("[Bug] The Buttons don't render in Safari buttons")).toEqual([
      "button",
      "render",
      "safari",
    ]);
  });

  it("handles empty or malformed titles", () => {
    expect(titleTokens("")).toEqual([]);
    expect(titleTokens(null)).toEqual([]);
    expect(titleTokens(undefined)).toEqual([]);
    expect(titleTokens(42 as unknown as string)).toEqual([]);
    expect(titleTokens("!!! ??? ...")).toEqual([]);
  });

  it("keeps non-latin words", () => {
    expect(titleTokens("Ошибка рендеринга таблицы")).toHaveLength(3);
  });
});

describe("jaccard", () => {
  it("computes set similarity", () => {
    expect(jaccard(["a", "b"], ["a", "b"])).toBe(1);
    expect(jaccard(["a", "b"], ["b", "c"])).toBeCloseTo(1 / 3);
    expect(jaccard([], ["a"])).toBe(0);
  });
});

describe("isDuplicateLabel", () => {
  it("matches duplicate-style labels only", () => {
    for (const l of ["duplicate", "Duplicate", "status: duplicate", "resolution/dupe", "dup", "duplicated"]) {
      expect(isDuplicateLabel(l)).toBe(true);
    }
    for (const l of ["deduplication", "duplex", "bug", "", "dupont"]) {
      expect(isDuplicateLabel(l)).toBe(false);
    }
  });

  it("isPossibleDuplicate handles missing fields", () => {
    expect(isPossibleDuplicate({ labels: [] })).toBe(false);
    expect(isPossibleDuplicate({ labels: ["duplicate"] })).toBe(true);
    expect(
      isPossibleDuplicate({ labels: [], duplicateOf: { repo: "a/b", number: 1, reason: "title" } })
    ).toBe(true);
    expect(isPossibleDuplicate({ labels: undefined as unknown as string[] })).toBe(false);
  });
});

describe("findTitleMatches threshold behavior", () => {
  it("matches near-identical titles to the OLDER issue", () => {
    const older = item({ title: "Crash when opening large markdown files in editor" });
    const newer = item({ title: "Crash opening large markdown files in the editor" });
    const m = findTitleMatches([newer, older]);
    expect(m.get(0)).toBe(1);
    expect(m.has(1)).toBe(false);
  });

  it("does not match titles below the threshold", () => {
    const a = item({ title: "Crash when opening large markdown files in editor" });
    const b = item({ title: "Slow scrolling with large markdown tables in preview" });
    expect(findTitleMatches([a, b]).size).toBe(0);
  });

  it("does not match short titles even if identical", () => {
    const a = item({ title: "Dark mode toggle" });
    const b = item({ title: "Dark mode toggle" });
    expect(findTitleMatches([a, b]).size).toBe(0);
  });

  it("matches exactly at the threshold and not just below it", () => {
    // 7 shared of 10 total distinct tokens = 0.7
    const base = "alpha bravo charlie delta echo foxtrot golf";
    const a = item({ title: `${base} hotel` });
    const b = item({ title: `${base} india juliet` });
    expect(jaccard(titleTokens(a.title), titleTokens(b.title))).toBeCloseTo(0.7);
    expect(findTitleMatches([a, b], 0.7).get(1)).toBe(0);
    expect(findTitleMatches([a, b], 0.71).size).toBe(0);
    expect(TITLE_SIMILARITY_THRESHOLD).toBeGreaterThanOrEqual(0.7);
  });

  it("picks the most similar older issue", () => {
    const a = item({ title: "Button hover color wrong dark theme sidebar panel" });
    const b = item({ title: "Button hover color wrong dark theme sidebar" });
    const c = item({ title: "Button hover color wrong dark theme sidebar" });
    const m = findTitleMatches([a, b, c]);
    expect(m.get(2)).toBe(1); // identical beats 6/7
  });

  it("never matches an issue listed twice to itself (pagination overlap)", () => {
    const a = item({ title: "Memory leak websocket reconnect handler loop" });
    const copy = { ...a };
    expect(findTitleMatches([a, copy]).size).toBe(0);
    expect(computeDuplicates([a, copy])).toEqual([undefined, undefined]);
  });

  it("handles invalid dates without throwing", () => {
    const a = item({ title: "Memory leak websocket reconnect handler loop", createdAt: "nope" });
    const b = item({ title: "Memory leak websocket reconnect handler loop" });
    const m = findTitleMatches([a, b]);
    expect(m.size).toBe(1);
    expect(m.get(0)).toBe(1); // b has a valid (older-than-unknown) date
  });

  it("is fast on 5000 synthetic issues", () => {
    const vocab = Array.from({ length: 800 }, (_, i) => `word${i.toString(36)}x`);
    let s = 12345;
    const rand = () => {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
    const items: DedupeInput[] = [];
    for (let i = 0; i < 5000; i++) {
      const n = 4 + Math.floor(rand() * 8);
      // Zipf-ish: common words much more frequent.
      const words = Array.from({ length: n }, () => vocab[Math.floor(rand() ** 3 * vocab.length)]);
      items.push(item({ title: words.join(" ") }));
    }
    // Plus a block of identical titles (worst case for candidate blowup).
    for (let i = 0; i < 1000; i++) {
      items.push(item({ title: "Same exact title repeated many many times" }));
    }
    const start = performance.now();
    const result = computeDuplicates(items);
    const ms = performance.now() - start;
    expect(ms).toBeLessThan(2000);
    expect(result.filter(Boolean).length).toBeGreaterThanOrEqual(999);
  });
});

describe("computeDuplicates", () => {
  it("prefers explicit body markers", () => {
    const a = item({ refs: [{ repo: "owner/repo", number: 99, kind: "duplicate" }] });
    expect(computeDuplicates([a])[0]).toEqual({ repo: "owner/repo", number: 99, reason: "marker" });
  });

  it("ignores self-referencing markers", () => {
    const a = item();
    a.refs = [{ repo: "owner/repo", number: a.number, kind: "duplicate" }];
    expect(computeDuplicates([a])[0]).toBeUndefined();
  });

  it("uses a duplicate label with a title match or a same-repo reference", () => {
    const older = item({ title: "Crash when opening large markdown files in editor" });
    const labelled = item({ title: "Crash opening large markdown files in editor", labels: ["duplicate"] });
    const labelledRef = item({
      labels: ["Status: Duplicate"],
      refs: [
        { repo: "other/repo", number: 1, kind: "reference" },
        { repo: "owner/repo", number: 5, kind: "reference" },
      ],
    });
    const labelledAlone = item({ labels: ["duplicate"] });
    const out = computeDuplicates([older, labelled, labelledRef, labelledAlone]);
    expect(out[0]).toBeUndefined();
    expect(out[1]).toEqual({ repo: "owner/repo", number: older.number, reason: "label" });
    expect(out[2]).toEqual({ repo: "owner/repo", number: 5, reason: "label" });
    expect(out[3]).toBeUndefined();
  });

  it("does not compare titles across repos", () => {
    const a = item({ repo: "a/one", title: "Crash when opening large markdown files in editor" });
    const b = item({ repo: "b/two", title: "Crash when opening large markdown files in editor" });
    expect(computeDuplicates([a, b])).toEqual([undefined, undefined]);
  });

  it("plain references alone never mark a duplicate", () => {
    const a = item({ refs: [{ repo: "owner/repo", number: 3, kind: "reference" }] });
    expect(computeDuplicates([a])[0]).toBeUndefined();
  });

  it("handles empty input", () => {
    expect(computeDuplicates([])).toEqual([]);
  });
});
