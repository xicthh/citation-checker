import type { RateLimiter, RateLimitResult } from "../types";

export interface InMemoryRateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  maxKeys?: number;
  nowFn?: () => number;
}

export function createInMemoryRateLimiter(
  options: InMemoryRateLimiterOptions = {}
): RateLimiter {
  const maxRequests = options.maxRequests ?? 20;
  const windowMs = options.windowMs ?? 60_000;
  const maxKeys = options.maxKeys ?? 10_000;
  const nowFn = options.nowFn ?? (() => Date.now());
  const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const hits = new Map<string, number[]>();

  function pruneExpiredKeys(cutoff: number): void {
    for (const [k, timestamps] of hits) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        hits.delete(k);
      } else if (fresh.length !== timestamps.length) {
        hits.set(k, fresh);
      }
    }
  }

  return {
    limit(key: string): RateLimitResult {
      const now = nowFn();
      const cutoff = now - windowMs;
      const existing = hits.get(key);
      const recent = existing ? existing.filter((ts) => ts > cutoff) : [];

      if (recent.length >= maxRequests) {
        hits.set(key, recent);
        return { success: false, retryAfterSeconds };
      }

      if (!hits.has(key) && hits.size >= maxKeys) {
        pruneExpiredKeys(cutoff);
        while (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey === undefined) break;
          hits.delete(oldestKey);
        }
      }

      recent.push(now);
      hits.set(key, recent);
      return { success: true };
    },
  };
}
