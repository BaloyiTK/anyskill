import type { ProviderIncomingRequest, ProviderJob, SeekerRequest } from "./ProviderJobScreen";

type CacheKey = "providerJobs" | "providerRequests" | "seekerRequests";
type CacheValues = {
  providerJobs: ProviderJob[];
  providerRequests: ProviderIncomingRequest[];
  seekerRequests: SeekerRequest[];
};

type Entry<T> = { value: T; updatedAt: number; expiresAt: number };
type MarketplaceCacheStats = {
  hits: number;
  misses: number;
  expired: number;
  writes: number;
  deduplicated: number;
  invalidations: number;
};
type ChatCacheStats = {
  hits: number;
  misses: number;
  expired: number;
  writes: number;
  evictions: number;
};
export type CacheStats = {
  marketplace: Readonly<MarketplaceCacheStats>;
  chat: Readonly<ChatCacheStats>;
};

const entries = new Map<CacheKey, Entry<CacheValues[CacheKey]>>();
const inFlight = new Map<CacheKey, Promise<unknown>>();
type CachedChatMessage = { id: string; senderId: string; body: string; createdAt: string; isMine: boolean };
const chatEntries = new Map<string, Entry<CachedChatMessage[]>>();
let cacheGeneration = 0;
const keyGenerations = new Map<CacheKey, number>();

const DEFAULT_TTL_MS = 5_000;
const CHAT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_CHATS = 20;

const marketplaceStats: MarketplaceCacheStats = {
  hits: 0, misses: 0, expired: 0, writes: 0, deduplicated: 0, invalidations: 0,
};
const chatStats: ChatCacheStats = {
  hits: 0, misses: 0, expired: 0, writes: 0, evictions: 0,
};

function isEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

function isFresh<T>(entry: Entry<T>, now: number): boolean {
  return now < entry.expiresAt;
}

export function getMarketplaceCacheStats(): CacheStats {
  return {
    marketplace: { ...marketplaceStats },
    chat: { ...chatStats },
  };
}

export function resetMarketplaceCacheStats(): void {
  Object.assign(marketplaceStats, { hits: 0, misses: 0, expired: 0, writes: 0, deduplicated: 0, invalidations: 0 });
  Object.assign(chatStats, { hits: 0, misses: 0, expired: 0, writes: 0, evictions: 0 });
}

export function readMarketplaceCache<K extends CacheKey>(key: K): CacheValues[K] | null {
  const entry = entries.get(key);
  if (!entry) {
    marketplaceStats.misses += 1;
    return null;
  }
  if (!isFresh(entry, Date.now())) {
    entries.delete(key);
    marketplaceStats.expired += 1;
    marketplaceStats.misses += 1;
    return null;
  }
  marketplaceStats.hits += 1;
  return entry.value as CacheValues[K];
}

export function writeMarketplaceCache<K extends CacheKey>(
  key: K,
  value: CacheValues[K],
  maxAgeMs = DEFAULT_TTL_MS,
): CacheValues[K] {
  const ttl = Number.isFinite(maxAgeMs) ? Math.max(0, maxAgeMs) : DEFAULT_TTL_MS;
  if (ttl === 0) {
    entries.delete(key);
    return value;
  }

  const now = Date.now();
  const current = entries.get(key);
  if (current && isEqual(current.value, value)) {
    current.updatedAt = now;
    current.expiresAt = now + ttl;
    marketplaceStats.writes += 1;
    return current.value as CacheValues[K];
  }
  entries.set(key, { value, updatedAt: now, expiresAt: now + ttl });
  marketplaceStats.writes += 1;
  return value;
}

export function readServiceChatCache(requestId: string): CachedChatMessage[] | null {
  const entry = chatEntries.get(requestId);
  if (!entry) {
    chatStats.misses += 1;
    return null;
  }
  if (!isFresh(entry, Date.now())) {
    chatEntries.delete(requestId);
    chatStats.expired += 1;
    chatStats.misses += 1;
    return null;
  }
  // Refresh insertion order so the most recently used conversations survive pruning.
  chatEntries.delete(requestId);
  chatEntries.set(requestId, entry);
  chatStats.hits += 1;
  return entry.value;
}

export function writeServiceChatCache(requestId: string, messages: CachedChatMessage[]): void {
  // A refresh can overlap a send or a reconnect. Keep one copy of each server
  // message and render the conversation in a deterministic oldest-to-newest order.
  const uniqueMessages = new Map<string, CachedChatMessage>();
  for (const message of messages) {
    if (message?.id) uniqueMessages.set(message.id, message);
  }
  const orderedMessages = [...uniqueMessages.values()].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt);
    const rightTime = Date.parse(right.createdAt);
    if (!Number.isFinite(leftTime)) return Number.isFinite(rightTime) ? 1 : 0;
    if (!Number.isFinite(rightTime)) return -1;
    return leftTime - rightTime;
  });
  chatEntries.delete(requestId);
  const now = Date.now();
  chatEntries.set(requestId, {
    value: orderedMessages,
    updatedAt: now,
    expiresAt: now + CHAT_CACHE_TTL_MS,
  });
  chatStats.writes += 1;
  while (chatEntries.size > MAX_CACHED_CHATS) {
    const oldest = chatEntries.keys().next().value;
    if (oldest === undefined) break;
    chatEntries.delete(oldest);
    chatStats.evictions += 1;
  }
}

export function clearMarketplaceCache(): void {
  cacheGeneration += 1;
  entries.clear();
  inFlight.clear();
  chatEntries.clear();
  keyGenerations.clear();
  marketplaceStats.invalidations += 1;
}

export async function fetchMarketplaceData<K extends CacheKey>(
  key: K,
  loader: () => Promise<CacheValues[K]>,
  maxAgeMs = DEFAULT_TTL_MS,
): Promise<CacheValues[K]> {
  const now = Date.now();
  const cached = entries.get(key);
  if (cached && maxAgeMs > 0 && isFresh(cached, now)) {
    marketplaceStats.hits += 1;
    return cached.value as CacheValues[K];
  }
  if (cached && !isFresh(cached, now)) {
    entries.delete(key);
    marketplaceStats.expired += 1;
  }

  const pending = inFlight.get(key);
  if (pending) {
    marketplaceStats.deduplicated += 1;
    return pending as Promise<CacheValues[K]>;
  }

  marketplaceStats.misses += 1;
  const generation = cacheGeneration;
  const keyGeneration = keyGenerations.get(key) ?? 0;
  let request: Promise<CacheValues[K]>;
  request = loader()
    .then((value) => {
      const stillCurrent = generation === cacheGeneration
        && keyGeneration === (keyGenerations.get(key) ?? 0);
      return stillCurrent ? writeMarketplaceCache(key, value, maxAgeMs) : value;
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

export function invalidateMarketplaceCache(key?: CacheKey): void {
  if (key) {
    marketplaceStats.invalidations += 1;
    keyGenerations.set(key, (keyGenerations.get(key) ?? 0) + 1);
    entries.delete(key);
    inFlight.delete(key);
    return;
  }
  clearMarketplaceCache();
}
