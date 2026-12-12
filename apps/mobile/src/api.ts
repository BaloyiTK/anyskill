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
const ACCESS_TOKEN_KEY = "anyskill.access-token";
const REFRESH_TOKEN_KEY = "anyskill.refresh-token";

function getStoredItem(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    return Promise.resolve(typeof window === "undefined" ? null : window.localStorage.getItem(key));
  }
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
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !callerAborted) {
      throw new Error("The request timed out. Check your connection and try again.");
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
    await Promise.all([
      setStoredItem(ACCESS_TOKEN_KEY, tokens.accessToken),
      setStoredItem(REFRESH_TOKEN_KEY, tokens.refreshToken),
    ]);
  });
  tokenStorageQueue = operation.catch(() => undefined);
  await operation;
}

async function removePersistedTokens(generation: number): Promise<void> {
  const operation = tokenStorageQueue.then(async () => {
    if (generation !== authSessionGeneration) return;
    await Promise.all([
      removeStoredItem(ACCESS_TOKEN_KEY),
      removeStoredItem(REFRESH_TOKEN_KEY),
    ]);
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
      const refreshToken = await getStoredItem(REFRESH_TOKEN_KEY);
      if (generation !== authSessionGeneration) return null;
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

async function readJson(response: Response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload.message === "string"
        ? payload.message
        : Array.isArray(payload.message)
          ? payload.message.join(", ")
          : "Something went wrong. Please try again.";
    throw new Error(message);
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
  const [accessToken, refreshToken] = await Promise.all([
    getStoredItem(ACCESS_TOKEN_KEY),
    getStoredItem(REFRESH_TOKEN_KEY),
  ]);
  return Boolean(accessToken || refreshToken);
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
    const accessToken = await getStoredItem(ACCESS_TOKEN_KEY);
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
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

  return (await readJson(response)) as T;
}

export type AuthenticatedImageSource = {
  uri: string;
  headers: { Authorization: string };
};

export async function authenticatedImageSource(path: string): Promise<AuthenticatedImageSource> {
  let accessToken = await getStoredItem(ACCESS_TOKEN_KEY);
  if (!accessToken) {
    const refreshed = await refreshSessionOnce();
    accessToken = refreshed?.accessToken ?? null;
  }
  if (!accessToken) throw new Error("Your session has expired. Sign in again to view this image.");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return {
    uri: `${API_BASE_URL}${normalizedPath}`,
    headers: { Authorization: `Bearer ${accessToken}` },
  };
}

export async function signOut(): Promise<void> {
  const refreshToken = await getStoredItem(REFRESH_TOKEN_KEY);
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
