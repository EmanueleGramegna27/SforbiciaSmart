import React, { useEffect, useRef, useState } from "react";
import {
  GoogleAuthProvider,
  OAuthProvider,
  UserCredential,
  browserPopupRedirectResolver,
  getAdditionalUserInfo,
  signInWithPopup,
  updateProfile,
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { auth, db } from "../../lib/firebase";
import { authFetch } from "../../lib/api";
import { isUserCancelledAuthError } from "../../lib/socialAuth";
import { CheckCircle2, Loader2, Scissors, ShieldCheck, AlertCircle } from "lucide-react";

interface NativeOAuthBridgeScreenProps {
  provider: "apple" | "google";
  sessionId: string;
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

  const finalizeNativeOAuth = async (cred: UserCredential) => {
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

    // Ensure initial Firestore profile docs exist right here on https://sforbiciasmart.app
    // so when the native app hydrates the session, the user's owner profile is already ready.
    try {
      const uid = cred.user.uid;
      const userDocRef = doc(db, "users", uid);
      const userSnap = await getDoc(userDocRef);
      if (!userSnap.exists()) {
        const nowIso = new Date().toISOString();
        const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        const resolvedName = (cred.user.displayName || displayNameHint || "Titolare").trim();
        await Promise.all([
          setDoc(userDocRef, {
            id: uid,
            uid,
            email: emailHint,
            name: resolvedName,
            role: "owner",
            ownerId: uid,
            authProvider: provider,
            subscriptionStatus: "trialing",
            trialEndsAt,
            privacyAcceptedAt: nowIso,
            termsAcceptedAt: nowIso,
            dpaAcceptedAt: nowIso,
            policyVersion: "2026.1",
            createdAt: nowIso,
          }),
          setDoc(doc(db, "team", uid), {
            id: uid,
            ownerId: uid,
            name: resolvedName,
            role: "Titolare",
            email: emailHint,
            phone: "",
            status: "active",
            avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(
              resolvedName
            )}&background=0D8ABC&color=fff`,
          }),
          setDoc(
            doc(db, "business_settings", uid),
            {
              ownerId: uid,
              businessName: `Salone di ${resolvedName}`,
              businessCategory: "hair_salon",
              primaryColor: "#1a3a8f",
            },
            { merge: true }
          ),
        ]);
      }
    } catch (profileErr) {
      console.warn("[NativeOAuthBridge] Non-blocking Firestore profile check:", profileErr);
    }

    const oauthCred =
      provider === "apple"
        ? OAuthProvider.credentialFromResult(cred)
        : GoogleAuthProvider.credentialFromResult(cred);

    const credentialJson = oauthCred ? (oauthCred.toJSON() as Record<string, any>) : null;
    const userJson = cred.user.toJSON() as Record<string, any>;
    const tokenResp = (cred as any)?._tokenResponse || {};
    const authorizationCode =
      typeof tokenResp.oauthAuthorizationCode === "string" && tokenResp.oauthAuthorizationCode.trim()
        ? tokenResp.oauthAuthorizationCode.trim()
        : undefined;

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

    try {
      await authFetch("/api/auth/native-oauth/complete", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    } catch (postErr) {
      console.warn("[NativeOAuthBridge] Warning saving session on backend:", postErr);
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

  const handleStartOAuth = async (isAutoStart = false) => {
    setStatus("authenticating");
    setErrorMessage("");

    try {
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
          Accesso sicuro per l&apos;app iOS &amp; Android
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
