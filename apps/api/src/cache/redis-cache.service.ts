import { Injectable, Logger } from "@nestjs/common";

@Injectable()
export class RedisCacheService {
  private readonly logger = new Logger(RedisCacheService.name);
  private lastWarningAt = 0;
  private unavailableUntil = 0;

  private get configuration(): { url: string; token: string } | null {
    const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
    const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!url || !token) return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") return null;
      return { url: parsed.toString().replace(/\/$/, ""), token };
    } catch {
      return null;
    }
  }

  private async execute(command: string[]): Promise<unknown | null> {
    if (Date.now() < this.unavailableUntil) return null;
    const config = this.configuration;
    if (!config) return null;
    try {
      const response = await fetch(config.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(1_500),
      });
      if (!response.ok) throw new Error(`Upstash REST returned HTTP ${response.status}`);
      const payload = await response.json() as { result?: unknown; error?: string };
      if (payload.error) throw new Error(payload.error);
      return payload.result ?? null;
    } catch (error) {
      const now = Date.now();
      this.unavailableUntil = now + 30_000;
      if (now - this.lastWarningAt > 60_000) {
        this.lastWarningAt = now;
        this.logger.warn(`Redis cache unavailable; continuing without cache: ${error instanceof Error ? error.message : "unknown error"}`);
      }
      return null;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const result = await this.execute(["GET", `anyskill:v1:${key}`]);
    if (typeof result !== "string") return null;
    try { return JSON.parse(result) as T; } catch { return null; }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    await this.execute(["SET", `anyskill:v1:${key}`, JSON.stringify(value), "EX", String(ttl)]);
  }

  async delete(key: string): Promise<void> {
    await this.execute(["DEL", `anyskill:v1:${key}`]);
  }

  async getOrSet<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key);
    const namespace = key.split(":", 1)[0] || "unknown";
    if (cached !== null) {
      this.logger.debug(`Redis cache HIT [${namespace}]`);
      return cached;
    }
    const redisAvailable = Boolean(this.configuration) && Date.now() >= this.unavailableUntil;
    this.logger.debug(`Redis cache ${redisAvailable ? "MISS" : "BYPASS"} [${namespace}]`);
    const value = await loader();
    await this.set(key, value, ttlSeconds);
    return value;
  }
}
