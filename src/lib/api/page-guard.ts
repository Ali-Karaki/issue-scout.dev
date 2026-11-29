import { headers } from "next/headers";
import { checkRateLimit, clientIpFromHeaders } from "../rate-limit";

/**
 * For server-rendered pages whose URL params pick the cache key: the same
 * per-IP limit as /api/issues, applied only when a render misses the data cache
 * and would read Upstash. Over the limit, the page renders without server data
 * and the client fetches through the (also rate-limited) API.
 */
export async function upstashReadGuard(): Promise<() => Promise<boolean>> {
  const ip = clientIpFromHeaders(await headers());
  return () => checkRateLimit(ip);
}
