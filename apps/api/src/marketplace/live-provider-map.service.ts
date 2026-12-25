import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { Duplex } from "node:stream";

type Discovery = (latitude: number, longitude: number, radiusKm: number) => Promise<unknown>;
type MapClient = {
  socket: Duplex;
  latitude: number;
  longitude: number;
  radiusKm: number;
  sending: boolean;
  dirty: boolean;
  blocked: boolean;
};

type CachedDiscovery = { expiresAt: number; promise: Promise<unknown> };
const MAX_LIVE_MAP_CLIENTS = 100;
const MAX_LIVE_MAP_PAYLOAD_BYTES = 1_000_000;
const DISCOVERY_CACHE_TTL_MS = 1_000;

@Injectable()
export class LiveProviderMapService {
  private readonly logger = new Logger(LiveProviderMapService.name);
  private readonly clients = new Set<MapClient>();
  private readonly discoveryCache = new Map<string, CachedDiscovery>();
  private discover: Discovery | null = null;
  private expirySweep: ReturnType<typeof setInterval> | undefined;

  attach(server: Server, discover: Discovery): void {
    this.discover = discover;
    // Expire stale provider pins even when no new location event arrives.
    // Discovery itself filters out locations older than the live-location TTL.
    if (!this.expirySweep) {
      this.expirySweep = setInterval(() => this.notifyChanged(), 10_000);
      this.expirySweep.unref?.();
    }
    server.on("upgrade", (request, socket) => {
      let requestUrl: URL;
      try {
        requestUrl = new URL(request.url ?? "/", "http://localhost");
      } catch {
        socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        return;
      }
      if (requestUrl.pathname !== "/api/v1/marketplace/discover/providers/live") return;

      const latitude = Number(requestUrl.searchParams.get("latitude"));
      const longitude = Number(requestUrl.searchParams.get("longitude"));
      const radiusKm = Number(requestUrl.searchParams.get("radiusKm"));
      const key = request.headers["sec-websocket-key"];
      if (
        request.method !== "GET" ||
        request.headers["sec-websocket-version"] !== "13" ||
        typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
        !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
        ![5, 10, 20, 50].includes(radiusKm)
      ) {
        socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        return;
      }

      if (this.clients.size >= MAX_LIVE_MAP_CLIENTS) {
        socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 10\r\n\r\n");
        return;
      }

      const accept = createHash("sha1")
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write([
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n",
      ].join("\r\n"));

      const client: MapClient = { socket, latitude, longitude, radiusKm, sending: false, dirty: false, blocked: false };
      this.clients.add(client);
      socket.on("close", () => this.clients.delete(client));
      socket.on("end", () => this.clients.delete(client));
      socket.on("error", () => this.clients.delete(client));
      socket.on("drain", () => {
        client.blocked = false;
        if (client.dirty) void this.sendSnapshot(client);
      });
      socket.on("data", (data: Buffer) => {
        // The map stream is server-to-client. Honour a browser close frame.
        const firstByte = data[0];
        if (firstByte !== undefined && (firstByte & 0x0f) === 0x08) socket.end();
      });
      void this.sendSnapshot(client);
    });
  }

  notifyChanged(): void {
    for (const client of this.clients) {
      client.dirty = true;
      if (!client.sending && !client.blocked) void this.sendSnapshot(client);
    }
  }

  private async sendSnapshot(client: MapClient): Promise<void> {
    if (client.sending || client.blocked || client.socket.destroyed || !this.discover) return;
    client.sending = true;
    try {
      // Preserve updates that arrive while a database snapshot is in flight.
      do {
        client.dirty = false;
        const providers = await this.getDiscoverySnapshot(client.latitude, client.longitude, client.radiusKm);
        if (!client.socket.destroyed) {
          const writable = this.sendFrame(client.socket, JSON.stringify(providers));
          if (!writable) {
            client.blocked = true;
            break;
          }
        }
      } while (client.dirty && !client.blocked && !client.socket.destroyed);
    } catch (error) {
      this.logger.warn(`Could not publish a live Provider map update: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      client.sending = false;
      if (client.dirty && !client.blocked && !client.socket.destroyed) void this.sendSnapshot(client);
    }
  }

  private async getDiscoverySnapshot(latitude: number, longitude: number, radiusKm: number): Promise<unknown> {
    if (!this.discover) return [];
    const key = `${latitude}:${longitude}:${radiusKm}`;
    const now = Date.now();
    for (const [cacheKey, entry] of this.discoveryCache) {
      if (entry.expiresAt <= now) this.discoveryCache.delete(cacheKey);
    }
    const cached = this.discoveryCache.get(key);
    if (cached && cached.expiresAt > now) return cached.promise;

    const promise = this.discover(latitude, longitude, radiusKm);
    const entry: CachedDiscovery = { expiresAt: now + DISCOVERY_CACHE_TTL_MS, promise };
    this.discoveryCache.set(key, entry);
    try {
      return await promise;
    } catch (error) {
      if (this.discoveryCache.get(key) === entry) this.discoveryCache.delete(key);
      throw error;
    }
  }

  private sendFrame(socket: Duplex, message: string): boolean {
    const payload = Buffer.from(message);
    if (payload.length > MAX_LIVE_MAP_PAYLOAD_BYTES) {
      socket.destroy();
      return false;
    }
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x81, payload.length]);
    } else if (payload.length <= 0xffff) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    return socket.write(Buffer.concat([header, payload]));
  }
}
