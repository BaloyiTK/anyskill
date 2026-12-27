import assert from "node:assert/strict";
import test from "node:test";
import {
  clearMarketplaceCache,
  fetchMarketplaceData,
  getMarketplaceCacheStats,
  invalidateMarketplaceCache,
  readMarketplaceCache,
  readServiceChatCache,
  resetMarketplaceCacheStats,
  writeMarketplaceCache,
  writeServiceChatCache,
} from "./marketplace-cache.ts";

function reset() {
  clearMarketplaceCache();
  resetMarketplaceCacheStats();
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("custom marketplace TTL is respected by both fetch and direct reads", () => {
  reset();
  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  try {
    writeMarketplaceCache("providerJobs", [], 50);
    assert.deepEqual(readMarketplaceCache("providerJobs"), []);
    now += 51;
    assert.equal(readMarketplaceCache("providerJobs"), null);
    assert.equal(getMarketplaceCacheStats().marketplace.expired, 1);
  } finally {
    Date.now = originalNow;
  }
});

test("zero TTL bypasses storage while still returning the loaded value", async () => {
  reset();
  let calls = 0;
  const result = await fetchMarketplaceData("providerRequests", async () => {
    calls += 1;
    return [];
  }, 0);
  assert.deepEqual(result, []);
  assert.equal(readMarketplaceCache("providerRequests"), null);
  assert.equal(calls, 1);
});

test("concurrent requests for the same key share one loader", async () => {
  reset();
  const pending = deferred();
  let calls = 0;
  const loader = () => {
    calls += 1;
    return pending.promise;
  };
  const first = fetchMarketplaceData("providerRequests", loader, 1_000);
  const second = fetchMarketplaceData("providerRequests", loader, 1_000);
  pending.resolve([]);
  assert.deepEqual(await first, []);
  assert.deepEqual(await second, []);
  assert.equal(calls, 1);
  assert.equal(getMarketplaceCacheStats().marketplace.deduplicated, 1);
});

test("invalidating one key does not block unrelated in-flight cache writes", async () => {
  reset();
  const providerPending = deferred();
  const seekerPending = deferred();
  const providerLoad = fetchMarketplaceData("providerRequests", () => providerPending.promise, 1_000);
  const seekerLoad = fetchMarketplaceData("seekerRequests", () => seekerPending.promise, 1_000);

  invalidateMarketplaceCache("providerRequests");
  providerPending.resolve([]);
  seekerPending.resolve([]);
  await Promise.all([providerLoad, seekerLoad]);

  let seekerCalls = 0;
  await fetchMarketplaceData("seekerRequests", async () => {
    seekerCalls += 1;
    return [];
  }, 1_000);
  assert.equal(seekerCalls, 0);

  let providerCalls = 0;
  await fetchMarketplaceData("providerRequests", async () => {
    providerCalls += 1;
    return [];
  }, 1_000);
  assert.equal(providerCalls, 1);
});

test("clearing the cache prevents an older in-flight result from repopulating it", async () => {
  reset();
  const pending = deferred();
  const request = fetchMarketplaceData("providerRequests", () => pending.promise, 1_000);
  clearMarketplaceCache();
  pending.resolve([]);
  await request;
  assert.equal(readMarketplaceCache("providerRequests"), null);
});

test("chat cache deduplicates messages, sorts them, and evicts least recently used chats", () => {
  reset();
  writeServiceChatCache("chat-1", [
    { id: "later", senderId: "a", body: "later", createdAt: "2026-01-02T00:00:00Z", isMine: false },
    { id: "earlier", senderId: "a", body: "earlier", createdAt: "2026-01-01T00:00:00Z", isMine: false },
    { id: "later", senderId: "a", body: "updated", createdAt: "2026-01-02T00:00:00Z", isMine: false },
  ]);
  assert.deepEqual(readServiceChatCache("chat-1")?.map((message) => message.id), ["earlier", "later"]);
  assert.equal(readServiceChatCache("chat-1")?.[1].body, "updated");

  for (let index = 2; index <= 21; index += 1) {
    writeServiceChatCache(`chat-${index}`, []);
  }
  assert.equal(readServiceChatCache("chat-1"), null);
  assert.equal(getMarketplaceCacheStats().chat.evictions, 1);
});
