import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatAbsoluteDate, formatDate } from "../utils";

describe("formatDate for server-rendered HTML", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-02T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns a fixed-locale UTC date when now is null, whatever the clock", () => {
    // 23:30 UTC on Jan 1 is Jan 2 in UTC+1: the output must not depend on the
    // runtime's time zone, locale or clock.
    const s = "2024-01-01T23:30:00Z";
    expect(formatDate(s, null)).toBe("Jan 1, 2024");
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    expect(formatDate(s, null)).toBe("Jan 1, 2024");
    expect(formatAbsoluteDate(s)).toBe("Jan 1, 2024");
  });

  it("uses the same absolute format for old dates in relative mode", () => {
    expect(formatDate("2023-06-01T12:00:00Z")).toBe("Jun 1, 2023");
  });

  it("returns empty string for missing or invalid dates", () => {
    expect(formatAbsoluteDate("nope")).toBe("");
    expect(formatDate(null, null)).toBe("");
  });
});

describe("formatDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-06-15T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty string for null", () => {
    expect(formatDate(null)).toBe("");
  });

  it("returns empty string for undefined", () => {
    expect(formatDate(undefined)).toBe("");
  });

  it("returns 'today' for date within last 24 hours", () => {
    const d = new Date("2024-06-15T06:00:00Z"); // 6 hours ago
    expect(formatDate(d.toISOString())).toBe("today");
  });

  it("returns 'today' for date earlier today", () => {
    const d = new Date("2024-06-15T00:00:00Z"); // 12 hours ago
    expect(formatDate(d.toISOString())).toBe("today");
  });

  it("returns 'Xd ago' for date within last week", () => {
    const d = new Date("2024-06-13T12:00:00Z"); // 2 days ago
    expect(formatDate(d.toISOString())).toBe("2d ago");
  });

  it("returns locale date string for older dates", () => {
    const d = new Date("2024-01-01T12:00:00Z");
    const result = formatDate(d.toISOString());
    expect(result).toMatch(/\d/);
    expect(typeof result).toBe("string");
  });
});
