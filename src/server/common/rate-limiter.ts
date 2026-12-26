import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Lightweight per-instance sliding-window rate limiter.
 * Note: For multi-instance / horizontally scaled deployments, back this with
 * a shared store (e.g., Redis / Upstash) so limits apply globally.
 */
interface Bucket {
  timestamps: number[];
}

const stores = new Map<string, Map<string, Bucket>>();

function getStore(namespace: string): Map<string, Bucket> {
  let store = stores.get(namespace);
  if (!store) {
    store = new Map<string, Bucket>();
    stores.set(namespace, store);
  }
  return store;
}

export interface RateLimitOptions {
  namespace: string;
  key: string;
  maxRequests: number;
  windowMs: number;
  maxTrackedKeys?: number;
  message?: string;
}

export function assertRateLimit(options: RateLimitOptions): void {
  const {
    namespace,
    key,
    maxRequests,
    windowMs,
    maxTrackedKeys = 5000,
    message = 'Too many requests. Please wait a minute and try again.',
  } = options;

  const store = getStore(namespace);
  const now = Date.now();
  const cutoff = now - windowMs;

  if (store.size > maxTrackedKeys) {
    for (const [k, bucket] of store.entries()) {
      const recent = bucket.timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) store.delete(k);
      else bucket.timestamps = recent;
    }
    if (store.size > maxTrackedKeys) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
  }

  const bucket = store.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }

  bucket.timestamps.push(now);
  store.set(key, bucket);
}

export function resetRateLimitStore(namespace?: string): void {
  if (namespace) stores.delete(namespace);
  else stores.clear();
}
