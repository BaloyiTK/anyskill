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

const DEFAULT_TTL_MS = 5_000;

function isEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

export function readMarketplaceCache<K extends CacheKey>(key: K): CacheValues[K] | null {
  return entries.get(key)?.value as CacheValues[K] | undefined ?? null;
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

export function clearMarketplaceCache(): void {
  entries.clear();
  inFlight.clear();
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

  const request = loader()
    .then((value) => writeMarketplaceCache(key, value))
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

export function invalidateMarketplaceCache(key?: CacheKey): void {
  if (key) {
    entries.delete(key);
    inFlight.delete(key);
    return;
  }
  clearMarketplaceCache();
}
