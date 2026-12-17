import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

// Use the host machine from web/iOS and the Android-emulator bridge on Android.
const DEFAULT_API_BASE_URL = Platform.OS === "android"
  ? "http://10.0.2.2:3000/api/v1"
  : "http://localhost:3000/api/v1";
const configuredApiBaseUrl = process.env.EXPO_PUBLIC_API_URL;
// The Android emulator host is not reachable from a desktop browser.
const API_BASE_URL = Platform.OS === "web" && configuredApiBaseUrl?.includes("10.0.2.2")
  ? "http://localhost:3000/api/v1"
  : configuredApiBaseUrl ?? DEFAULT_API_BASE_URL;

export function liveWebSocketUrl(path: string): string {
  const base = API_BASE_URL.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  return `${base}${path}`;
}
export type ApiConnectionIssue = { kind: "offline" | "unreachable" };

type ApiConnectionListener = (issue: ApiConnectionIssue | null) => void;
const apiConnectionListeners = new Set<ApiConnectionListener>();
let currentApiConnectionIssue: ApiConnectionIssue | null = null;

function publishApiConnectionIssue(issue: ApiConnectionIssue | null): void {
  currentApiConnectionIssue = issue;
  for (const listener of apiConnectionListeners) listener(issue);
}

export function subscribeApiConnection(listener: ApiConnectionListener): () => void {
  apiConnectionListeners.add(listener);
  listener(currentApiConnectionIssue);
  return () => apiConnectionListeners.delete(listener);
}

export type ApiErrorKind =
  | "connection"
  | "timeout"
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "rate-limit"
  | "server"
  | "unknown";

export class ApiError extends Error {
  readonly name = "ApiError";

  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(message);
  }
}

const ACCESS_TOKEN_KEY = "anyskill.access-token";
const ACCESS_TOKEN_EXPIRES_AT_KEY = "anyskill.access-token-expires-at";
const REFRESH_TOKEN_KEY = "anyskill.refresh-token";
const AUTH_SESSION_KEY = "anyskill.auth-session";

function getStoredItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") return Promise.resolve(typeof window === "undefined" ? null : window.localStorage.getItem(key));
  return SecureStore.getItemAsync(key);
}
function setStoredItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
    return Promise.resolve();
  }
  return SecureStore.setItemAsync(key, value);
}
function removeStoredItem(key: string): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.localStorage.removeItem(key);
    return Promise.resolve();
  }
  return SecureStore.deleteItemAsync(key);
}
type StoredAuthSession = { accessToken: string; refreshToken: string; expiresAt: number };

async function getStoredSession(): Promise<StoredAuthSession | null> {
  const serialized = await getStoredItem(AUTH_SESSION_KEY);
  if (serialized) {
    try {
      const value = JSON.parse(serialized) as Partial<StoredAuthSession>;
      if (typeof value.accessToken === "string" && typeof value.refreshToken === "string"
        && typeof value.expiresAt === "number") return value as StoredAuthSession;
    } catch { /* Fall back to the legacy keys below. */ }
  }
  const [accessToken, refreshToken, storedExpiry] = await Promise.all([
    getStoredItem(ACCESS_TOKEN_KEY), getStoredItem(REFRESH_TOKEN_KEY), getStoredItem(ACCESS_TOKEN_EXPIRES_AT_KEY),
  ]);
  if (!accessToken || !refreshToken) return null;
  const parsedExpiry = Number(storedExpiry);
  const session = { accessToken, refreshToken, expiresAt: Number.isFinite(parsedExpiry) ? parsedExpiry : 0 };
  await setStoredItem(AUTH_SESSION_KEY, JSON.stringify(session));
  await Promise.all([removeStoredItem(ACCESS_TOKEN_KEY), removeStoredItem(ACCESS_TOKEN_EXPIRES_AT_KEY), removeStoredItem(REFRESH_TOKEN_KEY)]);
  return session;
}

type TokenResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: number;
};

let authSessionGeneration = 0;
let refreshInFlight: { generation: number; promise: Promise<TokenResponse | null> } | null = null;

let tokenStorageQueue: Promise<void> = Promise.resolve();
async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = options.signal;
  let callerAborted = callerSignal?.aborted ?? false;
  const abortFromCaller = () => {
    callerAborted = true;
    controller.abort();
  };
  if (callerSignal) {
    if (callerSignal.aborted) abortFromCaller();
    else callerSignal.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    publishApiConnectionIssue(null);
    return response;
  } catch (error) {
    if (controller.signal.aborted && !callerAborted) {
      throw new ApiError("timeout", "The request took too long. Please try again.");
    }
    if (!callerAborted && error instanceof TypeError) {
      const isBrowserOffline = Platform.OS === "web"
        && typeof navigator !== "undefined"
        && navigator.onLine === false;
      publishApiConnectionIssue({ kind: isBrowserOffline ? "offline" : "unreachable" });
      throw new ApiError(
        "connection",
        isBrowserOffline
          ? "Your internet connection is unavailable."
          : "We couldn't connect to AnySkill. Check your connection and try again.",
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}


async function persistTokens(tokens: TokenResponse, generation: number): Promise<void> {
  const operation = tokenStorageQueue.then(async () => {
    if (generation !== authSessionGeneration) return;
    const expiresInMs = Number.isFinite(tokens.expiresIn) && tokens.expiresIn > 0 ? tokens.expiresIn * 1000 : 15 * 60 * 1000;
    const session: StoredAuthSession = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: Date.now() + expiresInMs };
    await setStoredItem(AUTH_SESSION_KEY, JSON.stringify(session));
    await Promise.all([removeStoredItem(ACCESS_TOKEN_KEY), removeStoredItem(ACCESS_TOKEN_EXPIRES_AT_KEY), removeStoredItem(REFRESH_TOKEN_KEY)]);
  });
  tokenStorageQueue = operation.catch(() => undefined);
  await operation;
}
async function removePersistedTokens(generation: number): Promise<void> {
  const operation = tokenStorageQueue.then(async () => {
    if (generation !== authSessionGeneration) return;
    await Promise.all([removeStoredItem(AUTH_SESSION_KEY), removeStoredItem(ACCESS_TOKEN_KEY), removeStoredItem(ACCESS_TOKEN_EXPIRES_AT_KEY), removeStoredItem(REFRESH_TOKEN_KEY)]);
  });
  tokenStorageQueue = operation.catch(() => undefined);
  await operation;
}

async function refreshSessionOnce(): Promise<TokenResponse | null> {
  const generation = authSessionGeneration;
  if (refreshInFlight?.generation === generation) return refreshInFlight.promise;

  const flight = {
    generation,
    promise: (async () => {
      const session = await getStoredSession();
      if (generation !== authSessionGeneration) return null;
      const refreshToken = session?.refreshToken ?? null;
      if (!refreshToken) {
        await clearTokens();
        return null;
      }
      const response = await fetchWithTimeout(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      }, 30_000);
      if (generation !== authSessionGeneration) return null;
      if (response.status === 401 || response.status === 403) {
        await clearTokens();
        return null;
      }
      if (!response.ok) {
        throw new Error("Your session could not be refreshed because the service is temporarily unavailable.");
      }
      const tokens = (await response.json()) as TokenResponse;
      if (generation !== authSessionGeneration) return null;
      await persistTokens(tokens, generation);
      return generation === authSessionGeneration ? tokens : null;
    })(),
  };
  refreshInFlight = flight;
  try {
    return await flight.promise;
  } finally {
    if (refreshInFlight === flight) refreshInFlight = null;
  }
}

async function readJson(response: Response, path: string) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const requestId = response.headers.get("x-request-id") ?? undefined;
    const serverMessage = typeof payload.message === "string"
      ? payload.message
      : Array.isArray(payload.message)
        ? payload.message.filter((item: unknown) => typeof item === "string").join(", ")
        : "";
    let kind: ApiErrorKind;
    let message: string;

    if (response.status === 400 || response.status === 422) {
      kind = "validation";
      message = serverMessage || "Please check the information and try again.";
    } else if (response.status === 401) {
      kind = "unauthorized";
      message = path === "/auth/login"
        ? serverMessage || "Email or password is incorrect."
        : path.startsWith("/auth/")
          ? serverMessage || "Your sign-in could not be completed. Please try again."
          : "Your session has expired. Please sign in again.";
    } else if (response.status === 403) {
      kind = "forbidden";
      message = "You don't have permission to complete this action.";
    } else if (response.status === 404) {
      kind = "not-found";
      message = "This information is no longer available. Refresh and try again.";
    } else if (response.status === 409) {
      kind = "conflict";
      message = serverMessage || "This information has changed. Refresh and try again.";
    } else if (response.status === 429) {
      kind = "rate-limit";
      message = "Too many attempts. Please wait a moment and try again.";
    } else if (response.status >= 500) {
      kind = "server";
      message = "AnySkill is temporarily unavailable. Please try again shortly.";
    } else {
      kind = "unknown";
      message = "We couldn't complete that action. Please try again.";
    }

    console.error("[AnySkill API error]", {
      path,
      status: response.status,
      requestId: requestId ?? null,
      kind,
    });
    throw new ApiError(kind, message, response.status, requestId);
  }
  return payload;
}

export async function saveTokens(tokens: TokenResponse): Promise<void> {
  const generation = ++authSessionGeneration;
  refreshInFlight = null;
  await persistTokens(tokens, generation);
}

export async function clearTokens(): Promise<void> {
  const generation = ++authSessionGeneration;
  refreshInFlight = null;
  await removePersistedTokens(generation);
}

export async function hasStoredAuthSession(): Promise<boolean> {
  return Boolean(await getStoredSession());
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  authenticated = false,
): Promise<T> {
  const headers = new Headers(options.headers);
  const isMultipart = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (!isMultipart) headers.set("Content-Type", "application/json");
  else headers.delete("Content-Type");

  if (authenticated) {
    const session = await getStoredSession();
    if (session?.accessToken) headers.set("Authorization", `Bearer ${session.accessToken}`);
  }

  const requestTimeoutMs = isMultipart ? 120_000 : 30_000;
  let response = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  }, requestTimeoutMs);

  if (authenticated && response.status === 401) {
    const tokens = await refreshSessionOnce();
    if (tokens) {
      headers.set("Authorization", `Bearer ${tokens.accessToken}`);
      response = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
      }, requestTimeoutMs);
    }
  }

  return (await readJson(response, path)) as T;
}

export type AuthenticatedImageSource = {
  uri: string;
  headers: { Authorization: string };
};

export async function authenticatedImageSource(path: string): Promise<AuthenticatedImageSource> {
  const session = await getStoredSession();
  const storedAccessToken = session?.accessToken ?? null;
  const expiresAt = session?.expiresAt ?? 0;
  // Native Image requests cannot run the API client's 401 refresh/retry flow.
  // Refresh before handing Image an access token that is expired, nearly
  // expired, or from an installation that predates persisted expiry metadata.
  const needsRefresh = !storedAccessToken
    || !Number.isFinite(expiresAt)
    || expiresAt <= Date.now() + 60_000;
  const accessToken = needsRefresh
    ? (await refreshSessionOnce())?.accessToken ?? null
    : storedAccessToken;
  if (!accessToken) throw new Error("Your session has expired. Sign in again to view this image.");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return {
    uri: `${API_BASE_URL}${normalizedPath}`,
    headers: { Authorization: `Bearer ${accessToken}` },
  };
}

export async function signOut(): Promise<void> {
  const refreshToken = (await getStoredSession())?.refreshToken ?? null;
  if (refreshToken) {
    try {
      await apiRequest("/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Local credentials must still be cleared when the device is offline.
    } finally {
      await clearTokens();
    }
  } else {
    await clearTokens();
  }
}

export type AccountSummary = {
  id: string;
  email: string;
  emailVerified: boolean;
  identityVerification: string;
  onboardingApprovedAt?: string | null;
  googleLinked: boolean;
  seekerRoleStatus: string;
  providerRoleStatus: string;
  activeMarketplaceMode: "SEEKER" | "PROVIDER" | null;
  initialMode: "SEEKER" | "PROVIDER";
};

export type IdentitySummary = {
  status: string;
  verifiedAt: string | null;
  latestCase: {
    id: string;
    status: string;
    submittedAt: string;
    reviewedAt: string | null;
    decisionReason: string | null;
  } | null;
  previewAssetIds?: {
    ID_DOCUMENT_FRONT?: string | null;
    ID_DOCUMENT_BACK?: string | null;
    ID_BOOK_PAGE_1?: string | null;
    ID_BOOK_PAGE_2?: string | null;
    ID_SELFIE?: string | null;
  };
};


export type AppNotification = {
  id: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
};

export async function fetchNotifications(): Promise<AppNotification[]> {
  return apiRequest<AppNotification[]>("/notifications", {}, true);
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await apiRequest(`/notifications/${notificationId}/read`, { method: "PATCH" }, true);
}
