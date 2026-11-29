import { unstable_cache } from "next/cache";

export interface CachedReadOptions<T> {
  tags: string[];
  revalidate: number;
  /** Return false to hand the result back without storing it (e.g. empty data). */
  shouldCache?: (value: T) => boolean;
}

class NotCacheable<T> extends Error {
  constructor(readonly value: T) {
    super("not cacheable");
  }
}

function isMissingCacheContext(err: unknown): boolean {
  return err instanceof Error && err.message.includes("incrementalCache missing");
}

/**
 * Read through the Next.js data cache (unstable_cache), so server components and
 * API routes share one entry per key and Upstash is only read on a miss.
 *
 * - null results are never cached (a cache miss upstream should be retried).
 * - Results rejected by shouldCache are returned but not stored.
 * - Outside a Next.js request (unit tests, scripts) it calls load directly.
 */
export async function cachedRead<T>(
  keyParts: string[],
  load: () => Promise<T | null>,
  options: CachedReadOptions<T>
): Promise<T | null> {
  const { shouldCache = () => true } = options;
  const cached = unstable_cache(
    async () => {
      const value = await load();
      if (value === null || !shouldCache(value)) throw new NotCacheable(value);
      return value;
    },
    keyParts,
    { tags: options.tags, revalidate: options.revalidate }
  );
  try {
    return await cached();
  } catch (err) {
    if (err instanceof NotCacheable) return err.value as T | null;
    if (isMissingCacheContext(err)) return load();
    throw err;
  }
}
