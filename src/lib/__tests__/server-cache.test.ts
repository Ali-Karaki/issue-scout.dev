import { describe, it, expect, vi, beforeEach } from "vitest";

const entries = new Map<string, { value: unknown; tags: string[]; revalidate: number }>();
let missingContext = false;

vi.mock("next/cache", () => ({
  unstable_cache:
    (cb: () => Promise<unknown>, keyParts: string[], opts: { tags: string[]; revalidate: number }) =>
    async () => {
      if (missingContext) throw new Error("Invariant: incrementalCache missing in unstable_cache");
      const key = keyParts.join(",");
      const hit = entries.get(key);
      if (hit) return hit.value;
      const value = await cb();
      entries.set(key, { value, tags: opts.tags, revalidate: opts.revalidate });
      return value;
    },
}));

import { cachedRead } from "../server-cache";

const opts = { tags: ["issues", "issues:aggregate"], revalidate: 86400 };

describe("cachedRead", () => {
  beforeEach(() => {
    entries.clear();
    missingContext = false;
  });

  it("caches a value with the given tags and serves it without reloading", async () => {
    const load = vi.fn().mockResolvedValue({ n: 1 });
    expect(await cachedRead(["k"], load, opts)).toEqual({ n: 1 });
    expect(await cachedRead(["k"], load, opts)).toEqual({ n: 1 });
    expect(load).toHaveBeenCalledTimes(1);
    expect(entries.get("k")).toMatchObject({ tags: opts.tags, revalidate: 86400 });
  });

  it("never caches null, so a later read retries", async () => {
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ n: 2 });
    expect(await cachedRead(["k"], load, opts)).toBeNull();
    expect(entries.has("k")).toBe(false);
    expect(await cachedRead(["k"], load, opts)).toEqual({ n: 2 });
  });

  it("returns but does not store values rejected by shouldCache", async () => {
    const load = vi.fn().mockResolvedValue({ empty: true });
    const shouldCache = (v: { empty: boolean }) => !v.empty;
    expect(await cachedRead(["k"], load, { ...opts, shouldCache })).toEqual({ empty: true });
    expect(entries.has("k")).toBe(false);
    await cachedRead(["k"], load, { ...opts, shouldCache });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("falls back to a direct load outside a Next.js request", async () => {
    missingContext = true;
    const load = vi.fn().mockResolvedValue("direct");
    expect(await cachedRead(["k"], load, opts)).toBe("direct");
  });

  it("propagates load errors", async () => {
    await expect(
      cachedRead(["k"], () => Promise.reject(new Error("boom")), opts)
    ).rejects.toThrow("boom");
  });
});
