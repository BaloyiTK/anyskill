import test from "node:test";
import assert from "node:assert/strict";
import { RedisCacheService } from "../dist/cache/redis-cache.service.js";

const originalFetch = global.fetch;
const originalUrl = process.env.UPSTASH_REDIS_REST_URL;
const originalToken = process.env.UPSTASH_REDIS_REST_TOKEN;

function configure() {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
}

test("Redis cache stores a miss and serves the next request as a hit", async () => {
  configure();
  const store = new Map();
  const commands = [];
  global.fetch = async (_url, options) => {
    const command = JSON.parse(options.body);
    commands.push(command);
    if (command[0] === "GET") return new Response(JSON.stringify({ result: store.get(command[1]) ?? null }));
    if (command[0] === "SET") {
      store.set(command[1], command[2]);
      return new Response(JSON.stringify({ result: "OK" }));
    }
    if (command[0] === "DEL") {
      const existed = store.delete(command[1]);
      return new Response(JSON.stringify({ result: existed ? 1 : 0 }));
    }
    throw new Error("Unexpected Redis command");
  };

  try {
    const cache = new RedisCacheService();
    let loads = 0;
    const loader = async () => ({ items: [{ name: "Plumbing" }] });
    const first = await cache.getOrSet("catalogue:skills:all:8:0", 30, async () => { loads++; return loader(); });
    const second = await cache.getOrSet("catalogue:skills:all:8:0", 30, async () => { loads++; return loader(); });
    assert.deepEqual(first, { items: [{ name: "Plumbing" }] });
    assert.deepEqual(second, first);
    assert.equal(loads, 1);
    assert.deepEqual(commands[1].slice(0, 2), ["SET", "anyskill:v1:catalogue:skills:all:8:0"]);
    assert.deepEqual(commands[1].slice(3), ["EX", "30"]);
  } finally {
    global.fetch = originalFetch;
  }
});

test("Redis failure falls back to the loader without failing the API request", async () => {
  configure();
  global.fetch = async () => { throw new Error("network unavailable"); };
  try {
    const cache = new RedisCacheService();
    let loads = 0;
    const result = await cache.getOrSet("fallback:test", 30, async () => { loads++; return { ok: true }; });
    assert.deepEqual(result, { ok: true });
    assert.equal(loads, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("Redis cache is disabled safely when credentials are missing", async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  let calls = 0;
  global.fetch = async () => { calls++; throw new Error("must not connect"); };
  try {
    const cache = new RedisCacheService();
    const result = await cache.getOrSet("disabled:test", 30, async () => ({ database: true }));
    assert.deepEqual(result, { database: true });
    assert.equal(calls, 0);
  } finally {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = originalUrl;
    if (originalToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = originalToken;
  }
});

test("Redis cache invalidation deletes only the namespaced user key", async () => {
  configure();
  const commands = [];
  global.fetch = async (_url, options) => {
    const command = JSON.parse(options.body);
    commands.push(command);
    return new Response(JSON.stringify({ result: 1 }));
  };
  try {
    const cache = new RedisCacheService();
    await cache.delete("notifications:user:user-123");
    assert.deepEqual(commands, [["DEL", "anyskill:v1:notifications:user:user-123"]]);
  } finally {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = originalUrl;
    if (originalToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = originalToken;
  }
});
