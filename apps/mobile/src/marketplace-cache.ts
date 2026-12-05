import type { ProviderIncomingRequest, ProviderJob, SeekerRequest } from "./ProviderJobScreen";

type CacheKey = "providerJobs" | "providerRequests" | "seekerRequests";
type CacheValues = {
  providerJobs: ProviderJob[];
  providerRequests: ProviderIncomingRequest[];
  seekerRequests: SeekerRequest[];
};

type Entry<T> = { value: T; updatedAt: number };

const entries = new Map<CacheKey, Entry<CacheValues[CacheKey]>>();
const inFlight = new Map<CacheKey, Promise<unknown>>();
type CachedChatMessage = { id: string; senderId: string; body: string; createdAt: string; isMine: boolean };
const chatEntries = new Map<string, Entry<CachedChatMessage[]>>();
let cacheGeneration = 0;

const DEFAULT_TTL_MS = 5_000;
const CHAT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_CHATS = 20;

function isEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

export function readMarketplaceCache<K extends CacheKey>(key: K): CacheValues[K] | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt >= DEFAULT_TTL_MS) {
    entries.delete(key);
    return null;
  }
  return entry.value as CacheValues[K];
}

export function writeMarketplaceCache<K extends CacheKey>(key: K, value: CacheValues[K]): CacheValues[K] {
  const current = entries.get(key);
  if (current && isEqual(current.value, value)) {
    current.updatedAt = Date.now();
    return current.value as CacheValues[K];
  }
  entries.set(key, { value, updatedAt: Date.now() });
  return value;
}

export function readServiceChatCache(requestId: string): CachedChatMessage[] | null {
  const entry = chatEntries.get(requestId);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > CHAT_CACHE_TTL_MS) {
    chatEntries.delete(requestId);
    return null;
  }
  // Refresh insertion order so the most recently used conversations survive pruning.
  chatEntries.delete(requestId);
  chatEntries.set(requestId, entry);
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
    const timeDifference = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    return Number.isFinite(timeDifference) && timeDifference !== 0
      ? timeDifference
      : left.id.localeCompare(right.id);
  });
  chatEntries.delete(requestId);
  chatEntries.set(requestId, { value: orderedMessages, updatedAt: Date.now() });
  while (chatEntries.size > MAX_CACHED_CHATS) {
    const oldest = chatEntries.keys().next().value;
    if (oldest === undefined) break;
    chatEntries.delete(oldest);
  }
}

export function clearMarketplaceCache(): void {
  cacheGeneration += 1;
  entries.clear();
  inFlight.clear();
  chatEntries.clear();
}

export async function fetchMarketplaceData<K extends CacheKey>(
  key: K,
  loader: () => Promise<CacheValues[K]>,
  maxAgeMs = DEFAULT_TTL_MS,
): Promise<CacheValues[K]> {
  const cached = entries.get(key);
  if (cached && Date.now() - cached.updatedAt < maxAgeMs) {
    return cached.value as CacheValues[K];
  }

  const pending = inFlight.get(key);
  if (pending) return pending as Promise<CacheValues[K]>;

  const generation = cacheGeneration;
  let request: Promise<CacheValues[K]>;
  request = loader()
    .then((value) => generation === cacheGeneration ? writeMarketplaceCache(key, value) : value)
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

export function invalidateMarketplaceCache(key?: CacheKey): void {
  cacheGeneration += 1;
  if (key) {
    entries.delete(key);
    inFlight.delete(key);
    return;
  }
  clearMarketplaceCache();
}
