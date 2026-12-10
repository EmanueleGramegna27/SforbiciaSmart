import {
  GoogleAuthProvider,
  OAuthCredential,
  OAuthProvider,
  UserCredential,
  browserPopupRedirectResolver,
  getAdditionalUserInfo,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import { auth } from "./firebase";
import { authFetch, resolveApiUrl } from "./api";
import { detectIsMobileApp } from "./platform";

// Reactive gate preventing BusinessContext/AuthenticatedApp from mounting the Dashboard
// during the milliseconds while Web social login is verified against the backend.
let socialLoginVerificationPending = false;
const socialGateListeners = new Set<(pending: boolean) => void>();

export function isSocialLoginVerificationPending(): boolean {
  return socialLoginVerificationPending;
}

export function subscribeSocialLoginVerification(
  listener: (pending: boolean) => void
): () => void {
  socialGateListeners.add(listener);
  return () => {
    socialGateListeners.delete(listener);
  };
}

export function setSocialLoginVerificationPending(pending: boolean): void {
  if (socialLoginVerificationPending === pending) return;
  socialLoginVerificationPending = pending;
  socialGateListeners.forEach((fn) => {
    try {
      fn(pending);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export interface SocialSignInResult {
  credential: UserCredential;
  provider: "apple" | "google";
  displayNameHint: string;
  emailHint: string;
  isNewUser: boolean;
}

export interface AppleReauthResult {
  authorizationCode?: string;
  redirectUri?: string;
  clientType: "ios" | "web";
}

const DEFAULT_PRODUCTION_API_ORIGIN = "https://sforbiciasmart.app";

const APPLE_WEB_ALLOWED_HOSTS = new Set([
  "sforbiciasmart.app",
  "www.sforbiciasmart.app",
]);

let appleJsSdkPromise: Promise<any> | null = null;

function isCapacitorLocalOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === "capacitor:" ||
    proto === "ionic:" ||
    proto === "file:" ||
    (detectIsMobileApp() && (host === "localhost" || host === "127.0.0.1"))
  );
}

function getPublicOAuthOrigin(): string {
  const configuredBase = (
    (import.meta as any).env?.VITE_API_BASE_URL || DEFAULT_PRODUCTION_API_ORIGIN
  )
    .trim()
    .replace(/\/+$/, "");
  return configuredBase || DEFAULT_PRODUCTION_API_ORIGIN;
}

function generateCryptoRandomString(length = 32): string {
  const charset = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

function decodeBase64UrlJson(encoded: string): Record<string, any> | null {
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonStr = new TextDecoder().decode(bytes);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function loadAppleJsSdk(): Promise<any> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser environment required"));
  }
  const existing = (window as any).AppleID;
  if (existing?.auth) {
    return Promise.resolve(existing);
  }
  if (appleJsSdkPromise) {
    return appleJsSdkPromise;
  }

  appleJsSdkPromise = new Promise((resolve, reject) => {
    const existingScript = document.querySelector(
      'script[src*="appleid.auth.js"]'
    ) as HTMLScriptElement | null;

    if (existingScript) {
      const checkInterval = window.setInterval(() => {
        if ((window as any).AppleID?.auth) {
          window.clearInterval(checkInterval);
          resolve((window as any).AppleID);
        }
      }, 100);
      window.setTimeout(() => {
        window.clearInterval(checkInterval);
        if ((window as any).AppleID?.auth) {
          resolve((window as any).AppleID);
        } else {
          appleJsSdkPromise = null;
          reject(new Error("Timeout caricamento Apple Sign-In JS SDK"));
        }
      }, 5000);
      return;
    }

    const script = document.createElement("script");
    script.src =
      "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
    script.async = true;
    script.onload = () => {
      if ((window as any).AppleID?.auth) {
        resolve((window as any).AppleID);
      } else {
        appleJsSdkPromise = null;
        reject(new Error("AppleID SDK non inizializzato"));
      }
    };
    script.onerror = () => {
      appleJsSdkPromise = null;
      reject(new Error("Impossibile caricare Apple Sign-In JS SDK"));
    };
    document.head.appendChild(script);
  });

  return appleJsSdkPromise;
}

interface NativeFirebaseAuthPlugin {
  signInWithApple?: (options?: { scopes?: string[] }) => Promise<{
    credential?: {
      idToken?: string;
      rawNonce?: string;
      nonce?: string;
      authorizationCode?: string;
      accessToken?: string;
    };
    user?: {
      displayName?: string | null;
      email?: string | null;
    };
    additionalUserInfo?: {
      isNewUser?: boolean;
      profile?: Record<string, any>;
    };
  }>;
  signInWithGoogle?: (options?: { scopes?: string[] }) => Promise<{
    credential?: {
      idToken?: string;
      accessToken?: string;
    };
    user?: {
      displayName?: string | null;
      email?: string | null;
    };
    additionalUserInfo?: {
      isNewUser?: boolean;
      profile?: Record<string, any>;
    };
  }>;
}

function getNativeFirebaseAuthPlugin(): NativeFirebaseAuthPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as any).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap?.Plugins?.FirebaseAuthentication;
  return plugin && typeof plugin === "object" ? (plugin as NativeFirebaseAuthPlugin) : null;
}

function extractNameFromProfile(profile?: Record<string, any> | null): string {
  if (!profile || typeof profile !== "object") return "";
  if (typeof profile.name === "string" && profile.name.trim()) {
    return profile.name.trim();
  }
  const given =
    (typeof profile.given_name === "string" && profile.given_name.trim()) ||
    (typeof profile.firstName === "string" && profile.firstName.trim()) ||
    (typeof profile.name?.firstName === "string" && profile.name.firstName.trim()) ||
    "";
  const family =
    (typeof profile.family_name === "string" && profile.family_name.trim()) ||
    (typeof profile.lastName === "string" && profile.lastName.trim()) ||
    (typeof profile.name?.lastName === "string" && profile.name.lastName.trim()) ||
    "";
  return `${given} ${family}`.trim();
}

function deriveFriendlyName(
  displayName?: string | null,
  profile?: Record<string, any> | null,
  email?: string | null
): string {
  const fromDisplay = (displayName || "").trim();
  if (fromDisplay) return fromDisplay;

  const fromProfile = extractNameFromProfile(profile);
  if (fromProfile) return fromProfile;

  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail && !cleanEmail.endsWith("@privaterelay.appleid.com")) {
    const localPart = cleanEmail.split("@")[0]?.replace(/[._-]+/g, " ").trim();
    if (localPart && localPart.length >= 2) {
      return localPart
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
        .slice(0, 60);
    }
  }

  return "Titolare";
}

function isUserCancelledAuthError(err: any): boolean {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "auth/popup-closed-by-user" ||
    code === "auth/cancelled-popup-request" ||
    code === "auth/user-cancelled" ||
    msg.includes("cancel") ||
    msg.includes("annullat") ||
    msg.includes("1001") // ASAuthorizationErrorCanceled on iOS
  );
}

export { isUserCancelledAuthError };

interface NativeOAuthBridgePayload {
  provider: "apple" | "google";
  userJson?: Record<string, any> | null;
  credentialJson?: Record<string, any> | null;
  displayNameHint?: string;
  emailHint?: string;
  isNewUser?: boolean;
  authorizationCode?: string;
}

function closeNativeOAuthSheet(): void {
  try {
    const handler = (window as any).webkit?.messageHandlers?.sforbiciaOAuth;
    if (handler && typeof handler.postMessage === "function") {
      handler.postMessage({ action: "close" });
    }
    const customTabBridge = (window as any).SforbiciaNativeOAuth;
    if (customTabBridge && typeof customTabBridge.closeOAuthSheet === "function") {
      customTabBridge.closeOAuthSheet();
    }
  } catch {
    // Ignore
  }
}

function openNativeOAuthSheet(url: string): void {
  try {
    const handler = (window as any).webkit?.messageHandlers?.sforbiciaOAuth;
    if (handler && typeof handler.postMessage === "function") {
      handler.postMessage({ action: "open", url });
      return;
    }
    const customTabBridge = (window as any).SforbiciaNativeOAuth;
    if (customTabBridge && typeof customTabBridge.openOAuthSheet === "function") {
      customTabBridge.openOAuthSheet(url);
      return;
    }
  } catch {
    // Fallback to window.open below
  }
  window.open(url, "_blank");
}

async function hydrateFirebaseAuthFromBridgePayload(
  payload: NativeOAuthBridgePayload,
  provider: "apple" | "google"
): Promise<SocialSignInResult & { authorizationCode?: string }> {
  // 1. Always write the authenticated Firebase User JSON directly into localStorage first
  // so that even if signInWithCredential cannot replay a single-use Apple nonce,
  // Firebase Auth immediately sees the persisted session on capacitor://localhost.
  if (payload.userJson && typeof payload.userJson === "object" && payload.userJson.uid) {
    const apiKey = auth.config.apiKey;
    const appName = auth.name || "[DEFAULT]";
    const storageKey = `firebase:authUser:${apiKey}:${appName}`;
    const normalizedUserJson = {
      ...payload.userJson,
      apiKey,
      appName,
    };
    const serialized = JSON.stringify(normalizedUserJson);
    window.localStorage.setItem(storageKey, serialized);
    window.localStorage.setItem("sm_has_session", "1");

    const authAny = auth as any;
    try {
      const persistenceObj =
        authAny.persistenceManager?.persistence || authAny.assertedPersistence;
      if (persistenceObj?.localCache && typeof persistenceObj.localCache === "object") {
        persistenceObj.localCache[storageKey] = normalizedUserJson;
      }
    } catch {
      // Ignore internal cache sync
    }

    try {
      if (typeof authAny._onStorageEvent === "function") {
        await authAny._onStorageEvent();
      }
    } catch (storageErr) {
      console.warn("[NativeOAuthBridge] _onStorageEvent warning:", storageErr);
    }

    if (auth.currentUser) {
      const activeUser = auth.currentUser;
      const syntheticCred: UserCredential = {
        user: activeUser,
        providerId: provider === "apple" ? "apple.com" : "google.com",
        operationType: "signIn",
      };
      return {
        credential: syntheticCred,
        provider,
        displayNameHint:
          payload.displayNameHint ||
          deriveFriendlyName(activeUser.displayName, null, activeUser.email),
        emailHint: (payload.emailHint || activeUser.email || "").toLowerCase(),
        isNewUser: Boolean(payload.isNewUser),
        authorizationCode: payload.authorizationCode,
      };
    }
  }

  // 2. Fallback: try signInWithCredential if an OAuthCredential JSON can be replayed (e.g. Google idToken)
  if (payload.credentialJson && typeof payload.credentialJson === "object") {
    try {
      const restoredCred = OAuthCredential.fromJSON(payload.credentialJson);
      if (restoredCred) {
        const cred = await signInWithCredential(auth, restoredCred);
        window.localStorage.setItem("sm_has_session", "1");
        const addInfo = getAdditionalUserInfo(cred);
        const displayNameHint =
          payload.displayNameHint ||
          deriveFriendlyName(
            cred.user.displayName,
            addInfo?.profile as Record<string, any> | undefined,
            cred.user.email
          );
        return {
          credential: cred,
          provider,
          displayNameHint,
          emailHint: (payload.emailHint || cred.user.email || "").toLowerCase(),
          isNewUser: Boolean(payload.isNewUser ?? addInfo?.isNewUser),
          authorizationCode: payload.authorizationCode,
        };
      }
    } catch (credErr) {
      console.info(
        "[NativeOAuthBridge] signInWithCredential fallback skipped:",
        (credErr as any)?.code || (credErr as any)?.message || credErr
      );
    }
  }

  // 3. If localStorage now holds the authenticated user JSON (`firebase:authUser:...`),
  // reload the local Capacitor webview (`capacitor://localhost` loads from local bundle in <100ms)
  // so `initializeAuth` boots cleanly with the persisted user from `browserLocalPersistence`.
  if (payload.userJson && typeof payload.userJson === "object" && payload.userJson.uid) {
    window.location.reload();
    return new Promise(() => {});
  }

  throw new Error("Impossibile attivare la sessione sul dispositivo. Riprova.");
}

/**
 * Executes Apple or Google OAuth inside Capacitor iOS / Android native containers
 * by opening an in-app SFSafariViewController sheet on https://sforbiciasmart.app/?native_oauth=...
 * and synchronizing the resulting Firebase session via both deep-link callback and server polling.
 */
async function signInViaNativeOAuthBridge(
  provider: "apple" | "google"
): Promise<SocialSignInResult & { authorizationCode?: string }> {
  const sessionId = generateCryptoRandomString(32);
  const origin = getPublicOAuthOrigin();
  const bridgeUrl = `${origin}/?native_oauth=${encodeURIComponent(
    provider
  )}&session_id=${encodeURIComponent(sessionId)}`;

  openNativeOAuthSheet(bridgeUrl);

  const rawPayload = await new Promise<NativeOAuthBridgePayload>((resolve, reject) => {
    let settled = false;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;
    let resumeTimer: number | null = null;
    const openedAt = Date.now();

    const cleanup = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (resumeTimer !== null) {
        window.clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      window.removeEventListener("sforbicia-native-oauth-callback", onDeepLinkCallback as EventListener);
      window.removeEventListener("sforbicia-native-oauth-cancelled", onSheetCancelled as EventListener);
      window.removeEventListener("focus", onAppResumed);
      document.removeEventListener("visibilitychange", onVisibilityChanged);
    };

    const failCancelled = () => {
      if (settled) return;
      settled = true;
      cleanup();
      closeNativeOAuthSheet();
      const cancelErr: any = new Error("Accesso annullato dall'utente.");
      cancelErr.code = "auth/user-cancelled";
      reject(cancelErr);
    };

    const failUnregistered = (message?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      closeNativeOAuthSheet();
      const blockedErr: any = new Error(
        message ||
          "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati."
      );
      blockedErr.code = "auth/native-registration-disabled";
      reject(blockedErr);
    };

    const completeWithPayload = (data: NativeOAuthBridgePayload) => {
      if (settled) return;
      settled = true;
      cleanup();
      closeNativeOAuthSheet();
      resolve(data);
    };

    const onSheetCancelled = () => {
      // Wait 450ms in case a deep-link completion event arrives right as the sheet closes
      if (resumeTimer !== null) window.clearTimeout(resumeTimer);
      resumeTimer = window.setTimeout(async () => {
        if (settled) return;
        await pollOnce();
        if (!settled) {
          failCancelled();
        }
      }, 450);
    };

    const parseAndHandleCallbackUrl = (rawUrl: string) => {
      if (!rawUrl || settled) return;
      try {
        const sessionMatch = /[?#&]session_id=([^&#]+)/.exec(rawUrl);
        if (sessionMatch?.[1]) {
          const cbSessionId = decodeURIComponent(sessionMatch[1]);
          if (cbSessionId && cbSessionId !== sessionId) return;
        }
        const statusMatch = /[?#&]status=([^&#]+)/.exec(rawUrl);
        if (statusMatch?.[1] === "cancelled") {
          failCancelled();
          return;
        }
        if (statusMatch?.[1] === "unregistered") {
          failUnregistered();
          return;
        }
        const payloadMatch = /[?#&]payload=([^&#]+)/.exec(rawUrl);
        if (payloadMatch?.[1]) {
          const decoded = decodeBase64UrlJson(decodeURIComponent(payloadMatch[1]));
          if (decoded && decoded.status === "completed" && decoded.userJson) {
            completeWithPayload({
              provider,
              userJson: decoded.userJson,
              credentialJson: decoded.credentialJson || null,
              displayNameHint: decoded.displayNameHint || "",
              emailHint: decoded.emailHint || "",
              isNewUser: Boolean(decoded.isNewUser),
              authorizationCode: decoded.authorizationCode,
            });
          }
        }
      } catch {
        // Fallback to HTTP poll if URL parsing fails
      }
    };

    const onDeepLinkCallback = (event: Event) => {
      const customEv = event as CustomEvent<{ url?: string }>;
      const rawUrl = customEv?.detail?.url || (window as any).__sforbiciaLastOAuthCallbackUrl || "";
      parseAndHandleCallbackUrl(rawUrl);
    };

    const pollOnce = async () => {
      if (settled) return;
      const pendingGlobalUrl = (window as any).__sforbiciaLastOAuthCallbackUrl;
      if (typeof pendingGlobalUrl === "string" && pendingGlobalUrl.includes(sessionId)) {
        (window as any).__sforbiciaLastOAuthCallbackUrl = "";
        parseAndHandleCallbackUrl(pendingGlobalUrl);
        if (settled) return;
      }
      try {
        const pollUrl = resolveApiUrl(
          `/api/auth/native-oauth/poll?session_id=${encodeURIComponent(sessionId)}`
        );
        const res = await fetch(pollUrl, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data?.status === "cancelled") {
          failCancelled();
          return;
        }
        if (data?.status === "unregistered") {
          failUnregistered(typeof data?.error === "string" ? data.error : undefined);
          return;
        }
        if (data?.status === "completed" && data?.userJson) {
          completeWithPayload({
            provider,
            userJson: data.userJson,
            credentialJson: data.credentialJson || null,
            displayNameHint: data.displayNameHint || "",
            emailHint: data.emailHint || "",
            isNewUser: Boolean(data.isNewUser),
            authorizationCode: data.authorizationCode,
          });
        }
      } catch {
        // Ignore transient network errors while polling
      }
    };

    const onAppResumed = () => {
      if (settled || Date.now() - openedAt < 1200) return;
      pollOnce();
    };

    const onVisibilityChanged = () => {
      if (document.visibilityState === "visible") {
        onAppResumed();
      }
    };

    window.addEventListener("sforbicia-native-oauth-callback", onDeepLinkCallback as EventListener);
    window.addEventListener("sforbicia-native-oauth-cancelled", onSheetCancelled as EventListener);
    window.addEventListener("focus", onAppResumed);
    document.addEventListener("visibilitychange", onVisibilityChanged);

    pollTimer = window.setInterval(pollOnce, 1000);

    // Safety timeout (2 minutes) so the button never stays permanently in Elaborazione...
    timeoutTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      closeNativeOAuthSheet();
      const timeoutErr: any = new Error("Tempo per l'accesso scaduto. Riprova.");
      timeoutErr.code = "auth/user-cancelled";
      reject(timeoutErr);
    }, 120000);
  });

  return hydrateFirebaseAuthFromBridgePayload(rawPayload, provider);
}

async function verifyRegisteredSocialLoginOrReject(isNative: boolean): Promise<void> {
  const res = await authFetch("/api/auth/verify-social-login", {
    method: "POST",
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.allowed) {
    await signOut(auth).catch(() => {});
    const err: any = new Error(
      data?.error ||
        (isNative
          ? "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati."
          : 'Nessun account registrato trovato per questo indirizzo email. Per creare un nuovo account usa la sezione "Crea un account gestore".')
    );
    err.code = isNative ? "auth/native-registration-disabled" : data?.code || "auth/account-not-registered";
    throw err;
  }
}

/**
 * Signs in with Apple using the native Capacitor FirebaseAuthentication plugin when installed,
 * the in-app OAuth sheet bridge inside Capacitor iOS/Android (`capacitor://localhost`),
 * or Apple JS SDK / Firebase Web OAuthProvider('apple.com') on standard web browsers.
 * When `allowRegistration` is false (default, and always enforced on native apps),
 * unregistered accounts are rejected on the server before any session is activated.
 */
export async function signInWithAppleAccount(
  options?: { allowRegistration?: boolean }
): Promise<SocialSignInResult> {
  const isNative = detectIsMobileApp();
  const allowRegistration = Boolean(options?.allowRegistration) && !isNative;

  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithApple) {
    setSocialLoginVerificationPending(true);
    try {
      const nativeRes = await nativePlugin.signInWithApple({ scopes: ["email", "name"] });
      const idToken = nativeRes?.credential?.idToken;
      const rawNonce = nativeRes?.credential?.rawNonce || nativeRes?.credential?.nonce;
      if (!idToken) {
        throw new Error("Token Apple non ricevuto dal dispositivo. Riprova.");
      }

      // Zero-UID-creation server pre-check before touching Firebase Auth
      const preRes = await fetch(resolveApiUrl("/api/auth/apple-precheck"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken, rawNonce }),
      });
      const preData = await preRes.json().catch(() => ({}));
      if (preRes.ok && preData?.allowed === false) {
        const err: any = new Error(
          preData?.error ||
            "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati."
        );
        err.code = "auth/native-registration-disabled";
        throw err;
      }

      const provider = new OAuthProvider("apple.com");
      const oauthCred = provider.credential({
        idToken,
        ...(rawNonce ? { rawNonce } : {}),
      });
      const cred = await signInWithCredential(auth, oauthCred);
      await verifyRegisteredSocialLoginOrReject(true);
      const addInfo = getAdditionalUserInfo(cred);
      const displayNameHint = deriveFriendlyName(
        nativeRes?.user?.displayName || cred.user.displayName,
        nativeRes?.additionalUserInfo?.profile || (addInfo?.profile as Record<string, any> | undefined),
        nativeRes?.user?.email || cred.user.email
      );
      return {
        credential: cred,
        provider: "apple",
        displayNameHint,
        emailHint: (nativeRes?.user?.email || cred.user.email || "").toLowerCase(),
        isNewUser: Boolean(nativeRes?.additionalUserInfo?.isNewUser ?? addInfo?.isNewUser),
      };
    } finally {
      setSocialLoginVerificationPending(false);
    }
  }

  if (isCapacitorLocalOrigin()) {
    return signInViaNativeOAuthBridge("apple");
  }

  // Web Login mode (allowRegistration === false): use zero-UID Apple JS SDK pre-check on production host
  if (!allowRegistration) {
    setSocialLoginVerificationPending(true);
    try {
      const currentHost = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
      if (
        typeof window !== "undefined" &&
        typeof crypto !== "undefined" &&
        Boolean(crypto.subtle) &&
        APPLE_WEB_ALLOWED_HOSTS.has(currentHost)
      ) {
        let appleSdkHandled = false;
        let appleCredResult: SocialSignInResult | null = null;
        try {
          const AppleID = await loadAppleJsSdk();
          const clientId = (
            (import.meta as any).env?.VITE_APPLE_SERVICES_ID || "app.sforbiciasmart.web"
          ).trim();
          const redirectUri = `${window.location.origin}/auth/apple/callback`;
          const rawNonce = generateCryptoRandomString(32);
          const hashedNonce = await sha256Hex(rawNonce);
          const state = generateCryptoRandomString(24);

          AppleID.auth.init({
            clientId,
            scope: "name email",
            redirectURI: redirectUri,
            state,
            nonce: hashedNonce,
            usePopup: true,
          });

          const appleResponse = await AppleID.auth.signIn();
          const idToken = appleResponse?.authorization?.id_token;
          const authorizationCode = appleResponse?.authorization?.code;
          if (idToken) {
            const preRes = await fetch(resolveApiUrl("/api/auth/apple-precheck"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                idToken,
                rawNonce,
                authorizationCode: typeof authorizationCode === "string" ? authorizationCode : undefined,
                redirectUri,
              }),
            });
            const preData = await preRes.json().catch(() => ({}));
            if (preRes.ok && preData?.allowed === false) {
              const err: any = new Error(
                'Nessun account registrato trovato per questo indirizzo email. Per creare un nuovo account usa la sezione "Crea un account gestore".'
              );
              err.code = "auth/account-not-registered";
              throw err;
            }
            if (!preRes.ok || !preData?.allowed) {
              throw new Error(preData?.error || "Impossibile verificare l'identità Apple.");
            }

            const provider = new OAuthProvider("apple.com");
            const oauthCred = provider.credential({ idToken, rawNonce });
            const cred = await signInWithCredential(auth, oauthCred);
            const addInfo = getAdditionalUserInfo(cred);
            appleCredResult = {
              credential: cred,
              provider: "apple",
              displayNameHint: deriveFriendlyName(
                cred.user.displayName,
                addInfo?.profile as Record<string, any> | undefined,
                cred.user.email
              ),
              emailHint: (cred.user.email || "").toLowerCase(),
              isNewUser: Boolean(addInfo?.isNewUser),
            };
            appleSdkHandled = true;
          }
        } catch (sdkErr: any) {
          const code = String(sdkErr?.code || sdkErr?.error || "").toLowerCase();
          if (
            code === "auth/account-not-registered" ||
            code.includes("popup_closed_by_user") ||
            code.includes("user_cancelled") ||
            isUserCancelledAuthError(sdkErr)
          ) {
            throw sdkErr;
          }
        }

        if (appleSdkHandled && appleCredResult) {
          return appleCredResult;
        }
      }

      // Fallback Web Login mode (e.g. non-production preview domains): popup + immediate server check
      const provider = new OAuthProvider("apple.com");
      provider.addScope("email");
      provider.addScope("name");
      provider.setCustomParameters({ locale: "it" });

      const cred = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      await verifyRegisteredSocialLoginOrReject(false);
      const addInfo = getAdditionalUserInfo(cred);
      return {
        credential: cred,
        provider: "apple",
        displayNameHint: deriveFriendlyName(
          cred.user.displayName,
          addInfo?.profile as Record<string, any> | undefined,
          cred.user.email
        ),
        emailHint: (cred.user.email || "").toLowerCase(),
        isNewUser: Boolean(addInfo?.isNewUser),
      };
    } finally {
      setSocialLoginVerificationPending(false);
    }
  }

  // Web Registration mode (allowRegistration === true, only on web Register tab)
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  provider.setCustomParameters({ locale: "it" });

  const cred = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
  const addInfo = getAdditionalUserInfo(cred);
  const displayNameHint = deriveFriendlyName(
    cred.user.displayName,
    addInfo?.profile as Record<string, any> | undefined,
    cred.user.email
  );
  return {
    credential: cred,
    provider: "apple",
    displayNameHint,
    emailHint: (cred.user.email || "").toLowerCase(),
    isNewUser: Boolean(addInfo?.isNewUser),
  };
}

/**
 * Signs in with Google using the native Capacitor FirebaseAuthentication plugin when installed,
 * the in-app OAuth sheet bridge inside Capacitor iOS/Android (`capacitor://localhost`),
 * or Firebase Web GoogleAuthProvider on standard web browsers.
 * When `allowRegistration` is false (default, and always enforced on native apps),
 * unregistered accounts are rejected on the server before any session is activated.
 */
export async function signInWithGoogleAccount(
  options?: { allowRegistration?: boolean }
): Promise<SocialSignInResult> {
  const isNative = detectIsMobileApp();
  const allowRegistration = Boolean(options?.allowRegistration) && !isNative;

  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithGoogle) {
    setSocialLoginVerificationPending(true);
    try {
      const nativeRes = await nativePlugin.signInWithGoogle();
      const idToken = nativeRes?.credential?.idToken;
      const accessToken = nativeRes?.credential?.accessToken;
      if (!idToken && !accessToken) {
        throw new Error("Token Google non ricevuto dal dispositivo. Riprova.");
      }
      const googleCred = GoogleAuthProvider.credential(idToken || null, accessToken || null);
      const cred = await signInWithCredential(auth, googleCred);
      await verifyRegisteredSocialLoginOrReject(true);
      const addInfo = getAdditionalUserInfo(cred);
      const displayNameHint = deriveFriendlyName(
        nativeRes?.user?.displayName || cred.user.displayName,
        nativeRes?.additionalUserInfo?.profile || (addInfo?.profile as Record<string, any> | undefined),
        nativeRes?.user?.email || cred.user.email
      );
      return {
        credential: cred,
        provider: "google",
        displayNameHint,
        emailHint: (nativeRes?.user?.email || cred.user.email || "").toLowerCase(),
        isNewUser: Boolean(nativeRes?.additionalUserInfo?.isNewUser ?? addInfo?.isNewUser),
      };
    } finally {
      setSocialLoginVerificationPending(false);
    }
  }

  if (isCapacitorLocalOrigin()) {
    return signInViaNativeOAuthBridge("google");
  }

  if (!allowRegistration) {
    setSocialLoginVerificationPending(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const cred = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      await verifyRegisteredSocialLoginOrReject(false);
      const addInfo = getAdditionalUserInfo(cred);
      return {
        credential: cred,
        provider: "google",
        displayNameHint: deriveFriendlyName(
          cred.user.displayName,
          addInfo?.profile as Record<string, any> | undefined,
          cred.user.email
        ),
        emailHint: (cred.user.email || "").toLowerCase(),
        isNewUser: Boolean(addInfo?.isNewUser),
      };
    } finally {
      setSocialLoginVerificationPending(false);
    }
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
  const addInfo = getAdditionalUserInfo(cred);
  const displayNameHint = deriveFriendlyName(
    cred.user.displayName,
    addInfo?.profile as Record<string, any> | undefined,
    cred.user.email
  );
  return {
    credential: cred,
    provider: "google",
    displayNameHint,
    emailHint: (cred.user.email || "").toLowerCase(),
    isNewUser: Boolean(addInfo?.isNewUser),
  };
}

/**
 * Re-authenticates an Apple-linked user right before GDPR account deletion so Firebase
 * allows `deleteUser` and captures any fresh Apple authorization code for server-side
 * Apple token revocation (App Store Guideline 5.1.1(v)).
 */
export async function reauthenticateAppleForDeletion(): Promise<AppleReauthResult> {
  const user = auth.currentUser;
  if (!user) {
    return { clientType: detectIsMobileApp() ? "ios" : "web" };
  }

  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithApple) {
    const nativeRes = await nativePlugin.signInWithApple({ scopes: ["email", "name"] });
    const idToken = nativeRes?.credential?.idToken;
    const rawNonce = nativeRes?.credential?.rawNonce || nativeRes?.credential?.nonce;
    if (idToken) {
      const provider = new OAuthProvider("apple.com");
      const oauthCred = provider.credential({
        idToken,
        ...(rawNonce ? { rawNonce } : {}),
      });
      await reauthenticateWithCredential(user, oauthCred);
    }
    return {
      authorizationCode: nativeRes?.credential?.authorizationCode || undefined,
      clientType: "ios",
    };
  }

  if (isCapacitorLocalOrigin()) {
    const bridgeRes = await signInViaNativeOAuthBridge("apple");
    return {
      authorizationCode: bridgeRes.authorizationCode,
      clientType: "web",
    };
  }

  // Web: on registered Apple Services ID domains (sforbiciasmart.app), use Apple's official JS SDK
  // in a single popup so we obtain BOTH an id_token (for Firebase reauth) AND a fresh unconsumed
  // authorization.code (for automatic server-side Apple token revocation).
  const currentHost = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
  if (
    typeof window !== "undefined" &&
    typeof crypto !== "undefined" &&
    Boolean(crypto.subtle) &&
    APPLE_WEB_ALLOWED_HOSTS.has(currentHost)
  ) {
    try {
      const AppleID = await loadAppleJsSdk();
      const clientId = (
        (import.meta as any).env?.VITE_APPLE_SERVICES_ID || "app.sforbiciasmart.web"
      ).trim();
      const redirectUri = `${window.location.origin}/auth/apple/callback`;
      const rawNonce = generateCryptoRandomString(32);
      const hashedNonce = await sha256Hex(rawNonce);
      const state = generateCryptoRandomString(24);

      AppleID.auth.init({
        clientId,
        scope: "name email",
        redirectURI: redirectUri,
        state,
        nonce: hashedNonce,
        usePopup: true,
      });

      const appleResponse = await AppleID.auth.signIn();
      const idToken = appleResponse?.authorization?.id_token;
      const authorizationCode = appleResponse?.authorization?.code;

      if (idToken) {
        const provider = new OAuthProvider("apple.com");
        const oauthCred = provider.credential({
          idToken,
          rawNonce,
        });
        await reauthenticateWithCredential(user, oauthCred);
        return {
          authorizationCode:
            typeof authorizationCode === "string" && authorizationCode.trim()
              ? authorizationCode.trim()
              : undefined,
          redirectUri,
          clientType: "web",
        };
      }
    } catch (appleJsErr: any) {
      const errCode = String(appleJsErr?.error || appleJsErr?.code || "").toLowerCase();
      if (
        errCode.includes("popup_closed_by_user") ||
        errCode.includes("user_cancelled") ||
        isUserCancelledAuthError(appleJsErr)
      ) {
        const cancelErr: any = new Error("Conferma con Apple annullata dall'utente.");
        cancelErr.code = "auth/user-cancelled";
        throw cancelErr;
      }
      console.warn(
        "[Apple Reauth] Fallback a Firebase popup (Apple JS SDK non disponibile o Return URL non configurato):",
        appleJsErr?.error || appleJsErr?.message || appleJsErr
      );
    }
  }

  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  provider.setCustomParameters({ locale: "it" });
  const reauthRes = await reauthenticateWithPopup(user, provider, browserPopupRedirectResolver);
  const tokenResp = (reauthRes as any)?._tokenResponse || {};
  const authorizationCode =
    typeof tokenResp.oauthAuthorizationCode === "string" && tokenResp.oauthAuthorizationCode.trim()
      ? tokenResp.oauthAuthorizationCode.trim()
      : undefined;

  return {
    authorizationCode,
    clientType: "web",
  };
}

/**
 * Re-authenticates a Google-linked user before GDPR account deletion when Firebase
 * requires a fresh login.
 */
export async function reauthenticateGoogleForDeletion(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;

  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithGoogle) {
    const nativeRes = await nativePlugin.signInWithGoogle();
    const idToken = nativeRes?.credential?.idToken;
    const accessToken = nativeRes?.credential?.accessToken;
    if (idToken || accessToken) {
      const googleCred = GoogleAuthProvider.credential(idToken || null, accessToken || null);
      await reauthenticateWithCredential(user, googleCred);
    }
    return;
  }

  if (isCapacitorLocalOrigin()) {
    await signInViaNativeOAuthBridge("google");
    return;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await reauthenticateWithPopup(user, provider, browserPopupRedirectResolver);
}
