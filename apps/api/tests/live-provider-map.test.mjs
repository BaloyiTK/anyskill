import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { LiveProviderMapService } from "../dist/marketplace/live-provider-map.service.js";

class FakeSocket extends EventEmitter {
  writes = [];
  destroyed = false;
  ended = false;
  writable = true;
  write(value) {
    this.writes.push(Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(String(value)));
    return this.writable;
  }
  end(value) {
    if (value) this.write(value);
    this.ended = true;
    this.emit("close");
  }
  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
}

function upgradeRequest(overrides = {}) {
  return {
    method: "GET",
    url: "/api/v1/marketplace/discover/providers/live?latitude=-26.2&longitude=28.0&radiusKm=10",
    headers: {
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    },
    ...overrides,
  };
}

test("live map rejects malformed WebSocket handshakes and out-of-range coordinates", () => {
  const server = new EventEmitter();
  const service = new LiveProviderMapService();
  service.attach(server, async () => []);
  const badMethod = new FakeSocket();
  server.emit("upgrade", upgradeRequest({ method: "POST" }), badMethod);
  assert.match(badMethod.writes[0].toString(), /^HTTP\/1\.1 400/);

  const badCoordinates = new FakeSocket();
  server.emit("upgrade", upgradeRequest({
    url: "/api/v1/marketplace/discover/providers/live?latitude=91&longitude=28&radiusKm=10",
  }), badCoordinates);
  assert.match(badCoordinates.writes[0].toString(), /^HTTP\/1\.1 400/);

  const badKey = new FakeSocket();
  server.emit("upgrade", upgradeRequest({ headers: { "sec-websocket-version": "13", "sec-websocket-key": "invalid" } }), badKey);
  assert.match(badKey.writes[0].toString(), /^HTTP\/1\.1 400/);
});

test("live map enforces the 100-client connection limit", () => {
  const server = new EventEmitter();
  const service = new LiveProviderMapService();
  service.attach(server, async () => []);
  const accepted = [];
  for (let index = 0; index < 100; index++) {
    const socket = new FakeSocket();
    accepted.push(socket);
    server.emit("upgrade", upgradeRequest(), socket);
  }
  assert.equal(service.clients.size, 100);

  const overflow = new FakeSocket();
  server.emit("upgrade", upgradeRequest(), overflow);
  assert.match(overflow.writes[0].toString(), /^HTTP\/1\.1 503/);
  assert.equal(service.clients.size, 100);

  for (const socket of accepted) socket.emit("close");
  assert.equal(service.clients.size, 0);
});

test("concurrent live-map clients share one short-lived discovery query", async () => {
  const server = new EventEmitter();
  let calls = 0;
  let resolveDiscovery;
  const expected = [{ id: "provider-1" }];
  const service = new LiveProviderMapService();
  service.attach(server, async () => {
    calls++;
    return new Promise((resolve) => { resolveDiscovery = resolve; });
  });

  const first = service.getDiscoverySnapshot(-26.2, 28.0, 10);
  const second = service.getDiscoverySnapshot(-26.2, 28.0, 10);
  assert.equal(calls, 1);
  resolveDiscovery(expected);
  assert.deepEqual(await first, expected);
  assert.deepEqual(await second, expected);
});

test("live-map frames stop oversized payloads and report socket backpressure", () => {
  const service = new LiveProviderMapService();
  const blockedSocket = new FakeSocket();
  blockedSocket.writable = false;
  assert.equal(service.sendFrame(blockedSocket, "snapshot"), false);

  const oversizedSocket = new FakeSocket();
  assert.equal(service.sendFrame(oversizedSocket, "x".repeat(1_000_001)), false);
  assert.equal(oversizedSocket.destroyed, true);
});
