import "server-only";

/**
 * In-memory fixed-window rate limiter.
 * Note: on serverless each warm instance has its own memory, so limits are
 * per instance – good enough to stop casual bots from draining the free
 * Gemini quota; Gemini's own quota is the hard backstop.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 10_000;

function sweep(now: number) {
  for (const [key, b] of buckets) if (b.resetAt <= now) buckets.delete(key);
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  if (buckets.size > MAX_KEYS) sweep(now);
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  const retryAfterSec = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
  return { ok: b.count <= limit, remaining: Math.max(0, limit - b.count), retryAfterSec };
}

/** Test helper. */
export function resetRateLimits() {
  buckets.clear();
}
