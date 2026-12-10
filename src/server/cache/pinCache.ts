import type { ExtractSuccessResponse } from '../../shared/types';

export const PIN_CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours

interface CacheRecord {
  value: ExtractSuccessResponse;
  expiresAtMs: number;
}

/**
 * KV-compatible 6-hour TTL cache interface so viral pins trigger
 * 0 upstream Pinterest requests while cached.
 */
export class PinCacheStore {
  private readonly store = new Map<string, CacheRecord>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 500, ttlSeconds = PIN_CACHE_TTL_SEC) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlSeconds * 1000;
  }

  get(key: string, nowMs = Date.now()): { hit: ExtractSuccessResponse; ttlRemainingSec: number } | null {
    const rec = this.store.get(key);
    if (!rec) return null;
    if (nowMs >= rec.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, rec);
    return {
      hit: rec.value,
      ttlRemainingSec: Math.max(1, Math.floor((rec.expiresAtMs - nowMs) / 1000)),
    };
  }

  set(key: string, value: ExtractSuccessResponse, nowMs = Date.now()): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAtMs: nowMs + this.ttlMs,
    });
  }

  size(): number {
    return this.store.size;
  }
}

export const sharedPinCache = new PinCacheStore();
