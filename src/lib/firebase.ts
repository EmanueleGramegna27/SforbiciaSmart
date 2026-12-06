import { initializeApp, getApps } from "firebase/app";
import {
  getAuth,
  initializeAuth,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  Auth,
} from "firebase/auth";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken as getAppCheckToken,
  AppCheck,
} from "firebase/app-check";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  memoryLocalCache,
  getFirestore,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
export { firebaseConfig };

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// Avoid indexedDBLocalPersistence on iOS WKWebView (capacitor://localhost) where IndexedDB hangs indefinitely.
// IMPORTANT: Do NOT pass browserPopupRedirectResolver to initializeAuth on Capacitor native origins (capacitor://localhost):
// on iOS, browserPopupRedirectResolver has _shouldInitProactively = true, which pushes loadGapi + _openIframe tasks
// onto auth.queue with 15-60s network timeouts and blocks signInWithCredential / _updateCurrentUser.
const isCapacitorNativeOrigin = (() => {
  if (typeof window === "undefined") return false;
  const proto = window.location.protocol;
  const cap = (window as any).Capacitor;
  return (
    proto === "capacitor:" ||
    proto === "ionic:" ||
    proto === "file:" ||
    Boolean(cap?.isNativePlatform?.())
  );
})();

let authInstance: Auth;
try {
  authInstance = initializeAuth(app, {
    persistence: [browserLocalPersistence, browserSessionPersistence, inMemoryPersistence],
    ...(isCapacitorNativeOrigin ? {} : { popupRedirectResolver: browserPopupRedirectResolver }),
  });
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;

// Optional Firebase App Check (activated automatically when VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY is configured)
let appCheckInstance: AppCheck | null = null;
if (typeof window !== "undefined") {
  const recaptchaSiteKey = String(
    (import.meta as any).env?.VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY || ""
  ).trim();
  if (recaptchaSiteKey) {
    try {
      appCheckInstance = initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    } catch (err) {
      console.warn("[AppCheck] Initialization skipped:", err);
    }
  }
}

export async function getAppCheckTokenIfEnabled(): Promise<string | null> {
  if (!appCheckInstance) return null;
  try {
    const res = await getAppCheckToken(appCheckInstance, false);
    return res?.token || null;
  } catch {
    return null;
  }
}

// Keep memoryLocalCache in dev, preview sandboxes (*.run.app), and iframes to prevent
// iOS Safari IndexedDB lock contention & preview hangs.
// In production, use persistentSingleTabManager on iOS/mobile/native containers (zero multi-tab
// WebKit lockups, full offline persistence) and persistentMultipleTabManager on desktop browsers.
const shouldUseMemoryCache = (() => {
  if (typeof window === "undefined") return true;
  if (!import.meta.env.PROD) return true;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  const host = (window.location.hostname || "").toLowerCase();
  if (host.endsWith(".run.app") || host === "localhost" || host === "127.0.0.1") {
    return true;
  }
  return typeof indexedDB === "undefined";
})();

const isIOSOrMobileBrowser = (() => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIPadDesktopMode = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod|Android|Mobile/i.test(ua) || isIPadDesktopMode;
})();

const localCacheSetting = (() => {
  if (shouldUseMemoryCache) {
    return memoryLocalCache();
  }
  try {
    if (isIOSOrMobileBrowser) {
      return persistentLocalCache({
        tabManager: persistentSingleTabManager({ forceOwnership: true }),
      });
    }
    return persistentLocalCache({ tabManager: persistentMultipleTabManager() });
  } catch {
    return memoryLocalCache();
  }
})();

// Use initializeFirestore with experimentalAutoDetectLongPolling: true.
// Uses fast WebChannel where supported and falls back automatically to long-polling behind restrictive proxies/sandboxes.
let dbInstance;
try {
  dbInstance = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true,
    localCache: localCacheSetting,
  }, (firebaseConfig as any).firestoreDatabaseId);
} catch (e) {
  console.warn("Failed to initialize Firestore with specified settings, retrying with memory cache:", e);
  try {
    dbInstance = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
      localCache: memoryLocalCache(),
    }, (firebaseConfig as any).firestoreDatabaseId);
  } catch (err2) {
    console.error("Critical Firestore initialization failure, falling back to standard getFirestore:", err2);
    dbInstance = getFirestore(app);
  }
}

export const db = dbInstance;


// Error logging helper as per system rules
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errCode = (error as any)?.code || "";

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path
  };

  const isPermissionError = 
    errMsg.toLowerCase().includes("permission") || 
    errCode.toLowerCase().includes("permission") ||
    String(error).toLowerCase().includes("permission");

  if (isPermissionError) {
    console.error('Firestore Permission Error: ', JSON.stringify(errInfo));
    throw new Error(JSON.stringify(errInfo));
  } else {
    // For non-permission errors (like temporary unavailable or connection issues), 
    // log them clearly as warnings but do not throw unhandled fatal errors to the main thread.
    // This allows Firestore's automatic retry and offline cache mechanisms to work perfectly.
    console.warn(`[Firestore Warning] Non-fatal Firestore issue (${operationType} on ${path}): ${errMsg}`);
  }
}

export default app;
