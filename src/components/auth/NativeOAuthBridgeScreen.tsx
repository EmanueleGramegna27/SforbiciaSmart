import React, { useEffect, useRef, useState } from "react";
import {
  GoogleAuthProvider,
  OAuthProvider,
  UserCredential,
  browserPopupRedirectResolver,
  getAdditionalUserInfo,
  signInWithCredential,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";
import { auth } from "../../lib/firebase";
import { authFetch, resolveApiUrl } from "../../lib/api";
import { isUserCancelledAuthError } from "../../lib/socialAuth";
import { CheckCircle2, Loader2, Scissors, ShieldCheck, AlertCircle } from "lucide-react";

interface NativeOAuthBridgeScreenProps {
  provider: "apple" | "google";
  sessionId: string;
}

const APPLE_WEB_ALLOWED_HOSTS = new Set([
  "sforbiciasmart.app",
  "www.sforbiciasmart.app",
]);

function generateRandomString(length = 32): string {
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
  const existing = (window as any).AppleID;
  if (existing?.auth) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector(
      'script[src*="appleid.auth.js"]'
    ) as HTMLScriptElement | null;
    if (existingScript) {
      const iv = window.setInterval(() => {
        if ((window as any).AppleID?.auth) {
          window.clearInterval(iv);
          resolve((window as any).AppleID);
        }
      }, 100);
      window.setTimeout(() => {
        window.clearInterval(iv);
        if ((window as any).AppleID?.auth) {
          resolve((window as any).AppleID);
        } else {
          reject(new Error("Apple JS SDK timeout"));
        }
      }, 4500);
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
        reject(new Error("Apple JS SDK not initialized"));
      }
    };
    script.onerror = () => reject(new Error("Apple JS SDK load error"));
    document.head.appendChild(script);
  });
}

function encodeBase64Url(jsonString: string): string {
  try {
    const bytes = new TextEncoder().encode(jsonString);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return "";
  }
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

export default function NativeOAuthBridgeScreen({
  provider,
  sessionId,
}: NativeOAuthBridgeScreenProps) {
  const [status, setStatus] = useState<"ready" | "authenticating" | "completed" | "error">("ready");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [deepLinkUrl, setDeepLinkUrl] = useState<string>("");
  const autoAttemptedRef = useRef(false);

  const redirectUnregisteredToApp = (message: string) => {
    const unregisteredUrl = `sforbiciasmart://oauth-callback?session_id=${encodeURIComponent(
      sessionId
    )}&status=unregistered`;
    setDeepLinkUrl(unregisteredUrl);
    setErrorMessage(message);
    setStatus("error");
    window.setTimeout(() => {
      try {
        window.location.href = unregisteredUrl;
      } catch {
        // Polling fallback will close the sheet cleanly
      }
    }, 350);
  };

  const finalizeNativeOAuth = async (cred: UserCredential, appleAuthCodeOverride?: string) => {
    const addInfo = getAdditionalUserInfo(cred);
    const profile = (addInfo?.profile as Record<string, any> | undefined) || null;
    const displayNameHint = deriveFriendlyName(cred.user.displayName, profile, cred.user.email);
    const emailHint = (cred.user.email || "").toLowerCase();
    const isNewUser = Boolean(addInfo?.isNewUser);

    if (!cred.user.displayName && displayNameHint) {
      try {
        await updateProfile(cred.user, { displayName: displayNameHint });
      } catch {
        // Non-blocking
      }
    }

    const oauthCred =
      provider === "apple"
        ? OAuthProvider.credentialFromResult(cred)
        : GoogleAuthProvider.credentialFromResult(cred);

    const credentialJson = oauthCred ? (oauthCred.toJSON() as Record<string, any>) : null;
    const userJson = cred.user.toJSON() as Record<string, any>;
    const tokenResp = (cred as any)?._tokenResponse || {};
    const authorizationCode =
      appleAuthCodeOverride ||
      (typeof tokenResp.oauthAuthorizationCode === "string" && tokenResp.oauthAuthorizationCode.trim()
        ? tokenResp.oauthAuthorizationCode.trim()
        : undefined);

    const payload = {
      sessionId,
      provider,
      userJson,
      credentialJson,
      displayNameHint,
      emailHint,
      isNewUser,
      authorizationCode,
    };

    // Authoritative server-side registration gate (Apple Guideline 3.1.1):
    // NEVER send a completed session back to the native app unless the server explicitly
    // verifies that this user already owns/belongs to a registered workspace in Firestore.
    let serverApproved = false;
    let serverErrorMsg = "";
    let serverUnregistered = false;

    try {
      const response = await authFetch("/api/auth/native-oauth/complete", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const json = await response.json().catch(() => ({}));
      if (response.ok && json?.success) {
        serverApproved = true;
      } else if (response.status === 403 || json?.code === "auth/account-not-registered") {
        serverUnregistered = true;
        serverErrorMsg =
          json?.error ||
          "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati.";
      } else {
        serverErrorMsg =
          json?.error || "Impossibile verificare l'account sul server. Riprova tra poco.";
      }
    } catch (postErr) {
      console.error("[NativeOAuthBridge] Server verification failed:", postErr);
      serverErrorMsg = "Errore di connessione durante la verifica dell'account. Riprova.";
    }

    if (!serverApproved) {
      await signOut(auth).catch(() => {});
      if (serverUnregistered) {
        redirectUnregisteredToApp(serverErrorMsg);
      } else {
        setErrorMessage(serverErrorMsg);
        setStatus("error");
      }
      return;
    }

    const encodedPayload = encodeBase64Url(
      JSON.stringify({
        status: "completed",
        ...payload,
      })
    );
    // Include payload in BOTH query string and hash so iOS UIOpenURLContext never strips it
    const callbackUrl = `sforbiciasmart://oauth-callback?session_id=${encodeURIComponent(
      sessionId
    )}&status=completed&payload=${encodedPayload}#payload=${encodedPayload}`;

    setDeepLinkUrl(callbackUrl);
    setStatus("completed");

    // Trigger deep link return to native iOS / Android app
    window.setTimeout(() => {
      try {
        window.location.href = callbackUrl;
      } catch {
        // Ignore if custom scheme is handled by polling
      }
    }, 300);
  };

  /**
   * Zero-UID-creation Sign in with Apple path on sforbiciasmart.app:
   * Obtains Apple's signed id_token via Apple JS SDK and validates it on /api/auth/apple-precheck
   * BEFORE Firebase Auth is ever invoked. Returns true if handled (either completed or blocked).
   */
  const tryAppleZeroUidPrecheckFlow = async (): Promise<boolean> => {
    const currentHost = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
    if (!APPLE_WEB_ALLOWED_HOSTS.has(currentHost) || typeof crypto === "undefined" || !crypto.subtle) {
      return false;
    }

    let AppleID: any;
    try {
      AppleID = await loadAppleJsSdk();
    } catch {
      return false;
    }

    const clientId = (
      (import.meta as any).env?.VITE_APPLE_SERVICES_ID || "app.sforbiciasmart.web"
    ).trim();
    const redirectUri = `${window.location.origin}/auth/apple/callback`;
    const rawNonce = generateRandomString(32);
    const hashedNonce = await sha256Hex(rawNonce);
    const state = generateRandomString(24);

    AppleID.auth.init({
      clientId,
      scope: "name email",
      redirectURI: redirectUri,
      state,
      nonce: hashedNonce,
      usePopup: true,
    });

    let appleResponse: any;
    try {
      appleResponse = await AppleID.auth.signIn();
    } catch (appleErr: any) {
      const errCode = String(appleErr?.error || appleErr?.code || "").toLowerCase();
      if (
        errCode.includes("popup_closed_by_user") ||
        errCode.includes("user_cancelled") ||
        isUserCancelledAuthError(appleErr)
      ) {
        setStatus("ready");
        return true;
      }
      // Fallback to Firebase popup if Apple JS SDK is unavailable or blocked
      return false;
    }

    const idToken = appleResponse?.authorization?.id_token;
    const authorizationCode = appleResponse?.authorization?.code;
    if (!idToken || typeof idToken !== "string") {
      return false;
    }

    // Verify Apple JWT + Firestore account existence on backend BEFORE calling Firebase Auth
    const precheckRes = await fetch(resolveApiUrl("/api/auth/apple-precheck"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken,
        rawNonce,
        sessionId,
        authorizationCode: typeof authorizationCode === "string" ? authorizationCode : undefined,
        redirectUri,
      }),
    });
    const precheckData = await precheckRes.json().catch(() => ({}));

    if (precheckRes.ok && precheckData?.allowed === false) {
      redirectUnregisteredToApp(
        precheckData?.error ||
          "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati."
      );
      return true;
    }

    if (!precheckRes.ok || !precheckData?.allowed) {
      setErrorMessage(
        precheckData?.error || "Impossibile verificare l'identità Apple sul server. Riprova."
      );
      setStatus("error");
      return true;
    }

    // Account confirmed existing in Firestore: sign into the existing Firebase user
    const appleProvider = new OAuthProvider("apple.com");
    const oauthCred = appleProvider.credential({ idToken, rawNonce });
    const cred = await signInWithCredential(auth, oauthCred);
    await finalizeNativeOAuth(
      cred,
      typeof authorizationCode === "string" ? authorizationCode : undefined
    );
    return true;
  };

  const handleStartOAuth = async (isAutoStart = false) => {
    setStatus("authenticating");
    setErrorMessage("");

    try {
      if (provider === "apple" && !isAutoStart) {
        const handled = await tryAppleZeroUidPrecheckFlow();
        if (handled) return;
      }

      let cred: UserCredential;
      if (provider === "apple") {
        const appleProvider = new OAuthProvider("apple.com");
        appleProvider.addScope("email");
        appleProvider.addScope("name");
        appleProvider.setCustomParameters({ locale: "it" });
        cred = await signInWithPopup(auth, appleProvider, browserPopupRedirectResolver);
      } else {
        const googleProvider = new GoogleAuthProvider();
        googleProvider.setCustomParameters({ prompt: "select_account" });
        cred = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
      }

      await finalizeNativeOAuth(cred);
    } catch (err: any) {
      const code = String(err?.code || "");
      // When auto-triggered on mount inside SFSafariViewController, iOS may block non-gesture popups:
      // silently return to "ready" so the user can tap the primary button once.
      if (isAutoStart && (code === "auth/popup-blocked" || code === "auth/cancelled-popup-request")) {
        setStatus("ready");
        return;
      }

      if (isUserCancelledAuthError(err)) {
        setStatus("ready");
        return;
      }

      console.error("[NativeOAuthBridge] Error during OAuth:", err);
      setStatus("error");
      if (code === "auth/account-exists-with-different-credential") {
        setErrorMessage(
          "Esiste già un account registrato con questa email con un altro metodo di accesso."
        );
      } else {
        setErrorMessage(
          err?.message ||
            `Impossibile completare l'accesso con ${provider === "apple" ? "Apple" : "Google"}. Riprova.`
        );
      }
    }
  };

  const handleCancel = async () => {
    try {
      await fetch("/api/auth/native-oauth/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
    } catch {
      // Ignore network errors on cancel
    }
    try {
      window.location.href = `sforbiciasmart://oauth-callback?session_id=${encodeURIComponent(
        sessionId
      )}&status=cancelled`;
    } catch {
      window.close();
    }
  };

  useEffect(() => {
    if (autoAttemptedRef.current) return;
    autoAttemptedRef.current = true;
    // For Apple on sforbiciasmart.app, let the user tap the primary button so Apple JS SDK
    // popup runs with a valid user gesture and zero-UID pre-check executes before Firebase Auth.
    if (provider === "apple") {
      setStatus("ready");
      return;
    }
    handleStartOAuth(true);
  }, []);

  const providerLabel = provider === "apple" ? "Apple" : "Google";

  return (
    <div className="min-h-screen bg-[#f0f4f9] flex flex-col items-center justify-center px-5 py-8 font-sans">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-xl border border-slate-100 p-7 text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center mx-auto mb-4 shadow-sm">
          <Scissors className="w-7 h-7" />
        </div>

        <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">SforbiciaSmart</h1>
        <p className="text-sm text-slate-500 mt-1 mb-6">
          Accesso riservato agli account SforbiciaSmart già registrati
        </p>

        {status === "completed" ? (
          <div className="space-y-4 py-2">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold text-slate-900">Accesso completato!</p>
              <p className="text-xs text-slate-500">
                Ritorno automatico all&apos;app SforbiciaSmart in corso...
              </p>
            </div>
            {deepLinkUrl && (
              <a
                href={deepLinkUrl}
                className="w-full inline-flex items-center justify-center py-3.5 px-5 rounded-2xl bg-[#1a3a8f] text-white font-bold text-sm shadow-md active:scale-[0.99] transition"
              >
                Torna all&apos;app SforbiciaSmart
              </a>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {status === "error" && errorMessage && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-red-100 text-left flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-red-700 leading-relaxed">{errorMessage}</p>
              </div>
            )}

            {provider === "apple" ? (
              <button
                type="button"
                disabled={status === "authenticating"}
                onClick={() => handleStartOAuth(false)}
                className="w-full py-3.5 px-5 rounded-2xl bg-black hover:bg-neutral-900 disabled:opacity-60 text-white font-semibold text-base flex items-center justify-center gap-3 shadow-md active:scale-[0.99] transition"
              >
                {status === "authenticating" ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Connessione ad Apple...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.53 4.08zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                    </svg>
                    <span>Continua con Apple</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={status === "authenticating"}
                onClick={() => handleStartOAuth(false)}
                className="w-full py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 font-semibold text-base border border-slate-200 flex items-center justify-center gap-3 shadow-sm active:scale-[0.99] transition"
              >
                {status === "authenticating" ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin text-[#1a3a8f]" />
                    <span>Connessione a Google...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.85z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.85c.87-2.6 3.3-4.53 6.16-4.53z"
                      />
                    </svg>
                    <span>Continua con Google</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleCancel}
              className="w-full py-2.5 text-xs font-semibold text-slate-500 hover:text-slate-700 transition"
            >
              Annulla e torna all&apos;app
            </button>
          </div>
        )}

        <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Connessione cifrata OAuth 2.0 • {providerLabel}</span>
        </div>
      </div>
    </div>
  );
}
