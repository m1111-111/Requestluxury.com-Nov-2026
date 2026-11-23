import { createHash } from 'node:crypto';
import { getServiceClient } from './supabase/service';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Small in-memory limiter. It only throttles bursts within one server instance, so
 * it is the fallback for checkRateLimit when the shared database limiter cannot be
 * reached.
 */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [name, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(name);
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

/** Database bucket name for a limiter key. Hashed, so no IP or email address is stored. */
export function rateLimitBucket(key: string): string {
  return 'rl:' + createHash('sha256').update(key).digest('hex').slice(0, 40);
}

const warned = new Set<string>();

function warnOnce(reason: string, detail: string): void {
  if (warned.has(reason)) return;
  warned.add(reason);
  console.warn(`[rate-limit] ${detail} Falling back to the per-instance memory limiter.`);
}

/**
 * Shared limiter: one fixed window per key, counted in the database through
 * rate_limit_hit() with the service client, so it holds across every server
 * instance. True means the request may go ahead.
 */
export async function checkRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const bucket = rateLimitBucket(key);
  const fallback = () => rateLimit(bucket, max, windowSeconds * 1000);
  const db = getServiceClient();
  if (!db) {
    warnOnce('no-service-key', 'SUPABASE_SERVICE_ROLE_KEY is not set.');
    return fallback();
  }
  try {
    const { data, error } = await db.rpc('rate_limit_hit', { p_bucket: bucket, p_limit: max, p_window_seconds: windowSeconds });
    if (error || typeof data !== 'boolean') {
      warnOnce('rpc-failed', `rate_limit_hit failed (${error?.message ?? 'unexpected answer'}).`);
      return fallback();
    }
    return data;
  } catch (error) {
    warnOnce('rpc-threw', `rate_limit_hit could not be reached (${error instanceof Error ? error.message : 'unknown error'}).`);
    return fallback();
  }
}

function firstAddress(value: string | null): string {
  return (value ?? '').split(',')[0].trim().slice(0, 64);
}

/**
 * The visitor's address. Vercel sets x-vercel-forwarded-for and x-real-ip itself and
 * overwrites any x-forwarded-for a client sends, so those come first.
 */
export function clientIp(request: Request): string {
  const headers = request.headers;
  return (
    firstAddress(headers.get('x-vercel-forwarded-for')) ||
    firstAddress(headers.get('x-real-ip')) ||
    firstAddress(headers.get('x-forwarded-for')) ||
    'unknown'
  );
}

export function visitorCountry(request: Request): string {
  const code = (request.headers.get('x-vercel-ip-country') || '').toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : 'ZZ';
}
