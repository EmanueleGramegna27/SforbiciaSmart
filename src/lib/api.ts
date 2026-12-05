import { auth, getAppCheckTokenIfEnabled } from "./firebase";
import { detectIsMobileApp } from "./platform";

const DEFAULT_PRODUCTION_API_ORIGIN = "https://sforbiciasmart.app";

/**
 * Resolves relative `/api/...` paths cleanly across:
 * - Web / Cloud Run / Dev server (uses same-origin relative path)
 * - Capacitor / Cordova native containers served from `capacitor://localhost` or `https://localhost`
 *   (automatically routes `/api/...` to the configured production backend origin).
 */
export function resolveApiUrl(input: RequestInfo | URL): RequestInfo | URL {
  if (typeof input !== "string" || !input.startsWith("/api/")) {
    return input;
  }
  if (typeof window === "undefined") return input;

  const proto = window.location.protocol;
  const host = window.location.hostname;
  const isCapacitorLocalOrigin =
    proto === "capacitor:" ||
    proto === "ionic:" ||
    proto === "file:" ||
    (detectIsMobileApp() && (host === "localhost" || host === "127.0.0.1"));

  if (!isCapacitorLocalOrigin) {
    return input;
  }

  const configuredBase = (
    (import.meta as any).env?.VITE_API_BASE_URL || DEFAULT_PRODUCTION_API_ORIGIN
  )
    .trim()
    .replace(/\/+$/, "");

  return `${configuredBase}${input}`;
}

/**
 * Wrapper around fetch() that automatically attaches the authenticated
 * user's Firebase ID Token in the Authorization Bearer header (plus
 * X-Firebase-AppCheck when App Check is active) and routes
 * relative `/api/*` calls properly inside native mobile containers.
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const token = await currentUser.getIdToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }
    const appCheckToken = await getAppCheckTokenIfEnabled();
    if (appCheckToken) {
      headers.set("X-Firebase-AppCheck", appCheckToken);
    }
  } catch (err) {
    console.warn("[authFetch] Could not retrieve Firebase ID token:", err);
  }

  return fetch(resolveApiUrl(input), {
    ...init,
    headers,
  });
}
