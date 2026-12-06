import {
  GoogleAuthProvider,
  OAuthProvider,
  UserCredential,
  browserPopupRedirectResolver,
  getAdditionalUserInfo,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
} from "firebase/auth";
import { auth } from "./firebase";
import { detectIsMobileApp } from "./platform";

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

const APPLE_WEB_ALLOWED_HOSTS = new Set([
  "sforbiciasmart.app",
  "www.sforbiciasmart.app",
]);

let appleJsSdkPromise: Promise<any> | null = null;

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
    msg.includes("1001") // ASAuthorizationErrorCanceled on iOS
  );
}

export { isUserCancelledAuthError };

/**
 * Signs in with Apple using the native Capacitor FirebaseAuthentication plugin on iOS/Android
 * when installed, or Firebase Web OAuthProvider('apple.com') on browsers.
 */
export async function signInWithAppleAccount(): Promise<SocialSignInResult> {
  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithApple) {
    const nativeRes = await nativePlugin.signInWithApple({ scopes: ["email", "name"] });
    const idToken = nativeRes?.credential?.idToken;
    const rawNonce = nativeRes?.credential?.rawNonce || nativeRes?.credential?.nonce;
    if (!idToken) {
      throw new Error("Token Apple non ricevuto dal dispositivo. Riprova.");
    }
    const provider = new OAuthProvider("apple.com");
    const oauthCred = provider.credential({
      idToken,
      ...(rawNonce ? { rawNonce } : {}),
    });
    const cred = await signInWithCredential(auth, oauthCred);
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
  }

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
 * Signs in with Google using the native Capacitor FirebaseAuthentication plugin on iOS/Android
 * when installed, or Firebase Web GoogleAuthProvider on browsers.
 */
export async function signInWithGoogleAccount(): Promise<SocialSignInResult> {
  const nativePlugin = getNativeFirebaseAuthPlugin();
  if (nativePlugin?.signInWithGoogle) {
    const nativeRes = await nativePlugin.signInWithGoogle();
    const idToken = nativeRes?.credential?.idToken;
    const accessToken = nativeRes?.credential?.accessToken;
    if (!idToken && !accessToken) {
      throw new Error("Token Google non ricevuto dal dispositivo. Riprova.");
    }
    const googleCred = GoogleAuthProvider.credential(idToken || null, accessToken || null);
    const cred = await signInWithCredential(auth, googleCred);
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
      // If Apple JS SDK fails (e.g. redirectURI not yet added in Apple Portal or blocked),
      // transparently fall back to Firebase Web popup so account deletion never breaks.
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

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await reauthenticateWithPopup(user, provider, browserPopupRedirectResolver);
}
