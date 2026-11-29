import { describe, it, expect } from "vitest";
import {
  durationStats,
  formatHours,
  hoursBetween,
  isBot,
  median,
  parseDate,
  percentile,
} from "../stats";

describe("median", () => {
  it("returns null for empty input", () => {
    expect(median([])).toBeNull();
  });

  it("returns the single value", () => {
    expect(median([7])).toBe(7);
  });

  it("returns middle value for odd count (unsorted input)", () => {
    expect(median([9, 1, 5])).toBe(5);
  });

  it("returns mean of two middle values for even count", () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("ignores non-finite values", () => {
    expect(median([NaN, 2, Infinity, 4])).toBe(3);
    expect(median([NaN])).toBeNull();
  });

  it("does not mutate the input", () => {
    const input = [3, 1, 2];
    median(input);
    expect(input).toEqual([3, 1, 2]);
  });
});

describe("percentile", () => {
  it("returns null for empty input", () => {
    expect(percentile([], 75)).toBeNull();
  });

  it("p75 interpolates linearly (odd count)", () => {
    // ranks 0..4, p75 -> rank 3 exactly
    expect(percentile([1, 2, 3, 4, 5], 75)).toBe(4);
  });

  it("p75 interpolates linearly (even count)", () => {
    // ranks 0..3, p75 -> rank 2.25 -> 3 + 0.25 * (4 - 3)
    expect(percentile([1, 2, 3, 4], 75)).toBe(3.25);
  });

  it("p0 and p100 are min and max; out-of-range p is clamped", () => {
    expect(percentile([5, 1, 9], 0)).toBe(1);
    expect(percentile([5, 1, 9], 100)).toBe(9);
    expect(percentile([5, 1, 9], 150)).toBe(9);
    expect(percentile([5, 1, 9], -10)).toBe(1);
  });

  it("is monotonic in p for a random sample", () => {
    const values = Array.from({ length: 37 }, (_, i) => (i * 7919) % 101);
    let prev = -Infinity;
    for (let p = 0; p <= 100; p += 5) {
      const v = percentile(values, p)!;
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeGreaterThanOrEqual(Math.min(...values));
      expect(v).toBeLessThanOrEqual(Math.max(...values));
      prev = v;
    }
  });
});

describe("durationStats", () => {
  it("handles empty input", () => {
    expect(durationStats([])).toEqual({ count: 0, medianHours: null, p75Hours: null });
  });

  it("rounds to one decimal and counts only finite values", () => {
    expect(durationStats([1.04, 2.06, NaN])).toEqual({
      count: 2,
      medianHours: 1.6,
      p75Hours: 1.8,
    });
  });
});

describe("parseDate / hoursBetween", () => {
  it("parses valid ISO and rejects junk", () => {
    expect(parseDate("2026-01-01T00:00:00Z")).toBe(Date.UTC(2026, 0, 1));
    expect(parseDate("not a date")).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate(null)).toBeNull();
    expect(parseDate(123)).toBeNull();
  });

  it("computes hours and rejects negative or invalid spans", () => {
    expect(hoursBetween("2026-01-01T00:00:00Z", "2026-01-02T12:00:00Z")).toBe(36);
    expect(hoursBetween("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z")).toBeNull();
    expect(hoursBetween(undefined, "2026-01-01T00:00:00Z")).toBeNull();
    expect(hoursBetween("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z")).toBe(0);
  });
});

describe("isBot", () => {
  it("detects type Bot", () => {
    expect(isBot({ login: "renovate", type: "Bot" })).toBe(true);
  });

  it("detects [bot] suffix regardless of type or case", () => {
    expect(isBot({ login: "dependabot[bot]", type: "User" })).toBe(true);
    expect(isBot({ login: "Some-App[BOT]" })).toBe(true);
  });

  it("treats humans and missing users as not bots", () => {
    expect(isBot({ login: "octocat", type: "User" })).toBe(false);
    expect(isBot({ login: "robot" })).toBe(false);
    expect(isBot(null)).toBe(false);
    expect(isBot(undefined)).toBe(false);
  });
});

describe("formatHours", () => {
  it("formats ranges", () => {
    expect(formatHours(null)).toBe("—");
    expect(formatHours(undefined)).toBe("—");
    expect(formatHours(NaN)).toBe("—");
    expect(formatHours(0)).toBe("<1m");
    expect(formatHours(0.5)).toBe("30m");
    expect(formatHours(5.4)).toBe("5h");
    expect(formatHours(47)).toBe("47h");
    expect(formatHours(48)).toBe("2d");
    expect(formatHours(60)).toBe("2.5d");
    expect(formatHours(24 * 30)).toBe("30d");
  });
});
