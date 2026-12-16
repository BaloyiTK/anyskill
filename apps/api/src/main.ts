import "dotenv/config";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  ArgumentsHost,
  ExceptionFilter,
  Catch,
  HttpException,
  Logger,
  ValidationPipe,
} from "@nestjs/common";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { MarketplaceService } from "./marketplace/marketplace.service";
import { LiveProviderMapService } from "./marketplace/live-provider-map.service";

const MAX_ERROR_LOG_BYTES = 5 * 1024 * 1024;
const LOG_DIRECTORY = join(__dirname, "..", "logs");
const ERROR_LOG_FILE = join(LOG_DIRECTORY, "error.log");

function redactLogText(value: string): string {
  return value
    .replace(/(api[_-]?(?:key|secret)|client[_-]?secret|merchant[_-]?(?:key|secret)|payfast[_-]?passphrase|authorization|password|passwd|access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|signature|otp|verification[_-]?code|email|phone|id[_-]?number|identity[_-]?number|account[_-]?number|card[_-]?number|cvv)(["']?\s*[:=]\s*["']?)[^"'&\s,;}\]]+/gi, "$1$2[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[REDACTED_URL]")
    .slice(0, 12_000);
}

function writeErrorLog(entry: Record<string, unknown>): void {
  const logDirectory = LOG_DIRECTORY;
  const logFile = ERROR_LOG_FILE;
  try {
    mkdirSync(logDirectory, { recursive: true });
    if (existsSync(logFile) && statSync(logFile).size >= MAX_ERROR_LOG_BYTES) {
      const backupFile = `${logFile}.1`;
      if (existsSync(backupFile)) unlinkSync(backupFile);
      renameSync(logFile, backupFile);
    }
    appendFileSync(logFile, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown log file error";
    process.stderr.write(`[ERROR-LOGGER] Could not write ${logFile}: ${redactLogText(message)}\\n`);
  }
}

@Catch()
class ApiExceptionFilter implements ExceptionFilter {
  private readonly errorLogger = new Logger("API-ERROR");

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<{
      method?: string;
      originalUrl?: string;
      url?: string;
      requestId?: string;
    }>();
    const statusCode = exception instanceof HttpException ? exception.getStatus() : 500;
    const errorName = exception instanceof Error ? exception.name : "UnknownError";
    const rawMessage = exception instanceof Error ? exception.message : String(exception);
    const message = redactLogText(rawMessage);
    const stack = exception instanceof Error && exception.stack
      ? redactLogText(exception.stack)
      : undefined;
    const path = (request.originalUrl ?? request.url ?? "").split("?")[0];
    const requestId = request.requestId ?? "unavailable";
    const level = statusCode >= 500 ? "error" : "warn";
    const summary = `${request.method ?? "UNKNOWN"} ${path} ${statusCode} ${errorName}: ${message} requestId=${requestId}`;

    if (statusCode >= 500) {
      this.errorLogger.error(summary, stack);
    } else {
      this.errorLogger.warn(summary);
    }

    writeErrorLog({
      timestamp: new Date().toISOString(),
      level,
      statusCode,
      method: request.method ?? "UNKNOWN",
      path,
      requestId,
      errorName,
      message,
      ...(stack ? { stack } : {}),
    });

    const httpAdapter = this.httpAdapterHost.httpAdapter;
    const httpContext = host.switchToHttp();
    const response = exception instanceof HttpException
      ? exception.getResponse()
      : { statusCode: 500, message: "Internal server error" };
    const responseBody = typeof response === "object" && response !== null
      ? response
      : { statusCode, message: response };

    httpAdapter.reply(httpContext.getResponse(), responseBody, statusCode);
  }
}

async function bootstrap(): Promise<void> {
  const logger = new Logger("HTTP");
  mkdirSync(LOG_DIRECTORY, { recursive: true });
  appendFileSync(ERROR_LOG_FILE, "", { encoding: "utf8", mode: 0o600 });
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const expressApp = app.getHttpAdapter().getInstance();
  // Express does not need to disclose its implementation to API clients.
  expressApp.disable("x-powered-by");
  // Configure Express proxy trust explicitly so request.ip resolves the original
  // PayFast ITN sender when the API is behind a known reverse-proxy/tunnel hop.
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (Number.isInteger(trustProxyHops) && trustProxyHops >= 0) {
    app.getHttpAdapter().getInstance().set("trust proxy", trustProxyHops);
  }

  app.use((
    request: { method: string; originalUrl?: string; url: string; requestId?: string },
    response: {
      setHeader(name: string, value: string): void;
      once(event: "finish", listener: () => void): void;
      statusCode: number;
    },
    next: () => void,
  ) => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const method = request.method;
    const path = (request.originalUrl ?? request.url).split("?")[0];
    request.requestId = requestId;

    response.setHeader("x-request-id", requestId);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-DNS-Prefetch-Control", "off");
    response.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    if (process.env.NODE_ENV === "production") {
      response.setHeader("Strict-Transport-Security", "max-age=15552000");
    }
    response.once("finish", () => {
      const durationMs = Date.now() - startedAt;
      const message = `${method} ${path} ${response.statusCode} ${durationMs}ms requestId=${requestId}`;

      if (response.statusCode >= 500) {
        logger.error(message);
        writeErrorLog({
          timestamp: new Date().toISOString(),
          level: "error",
          statusCode: response.statusCode,
          method,
          path,
          requestId,
          message: "HTTP request returned a server error.",
        });
      } else if (response.statusCode >= 400) {
        logger.warn(message);
        writeErrorLog({
          timestamp: new Date().toISOString(),
          level: "warn",
          statusCode: response.statusCode,
          method,
          path,
          requestId,
          message: "HTTP request returned a client error.",
        });
      } else {
        logger.log(message);
      }
    });

    next();
  });

  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter(app.get(HttpAdapterHost)));
  app.enableShutdownHooks();

  const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  // Local Admin Portal development is served from port 4173. Production must
  // always provide an explicit allow-list of deployed frontend origins.
  const allowedOrigins = process.env.NODE_ENV !== "production"
    ? [...new Set([...configuredOrigins, "http://localhost:4173", "http://127.0.0.1:4173"])]
    : configuredOrigins;

  if (allowedOrigins.length > 0) {
    app.enableCors({ origin: allowedOrigins, credentials: true });
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
  app.get(LiveProviderMapService).attach(
    app.getHttpServer(),
    (latitude, longitude, radiusKm) =>
      app.get(MarketplaceService).discoverNearbyProviders(latitude, longitude, radiusKm),
  );
  // Expire pins promptly when a Provider disconnects without explicitly going offline.
  const staleLocationSweep = setInterval(() => app.get(LiveProviderMapService).notifyChanged(), 10_000);
  staleLocationSweep.unref();
  logger.log(`API listening on http://0.0.0.0:${port}/api/v1`);
  logger.log(`API error log file: ${ERROR_LOG_FILE}`);
  logger.log(
    allowedOrigins.length > 0
      ? `CORS allowed origins: ${allowedOrigins.join(", ")}`
      : "CORS_ALLOWED_ORIGINS is empty; browser cross-origin requests are not enabled.",
  );
}

void bootstrap();
