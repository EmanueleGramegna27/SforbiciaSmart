import React, { useState, useEffect, Suspense, lazy } from "react";
import LandingPage from "./components/LandingPage";
import CookieConsentBanner from "./components/CookieConsentBanner";
import { detectIsMobileApp } from "./lib/platform";
import { Loader2 } from "lucide-react";

const AuthenticatedApp = lazy(() => import("./AuthenticatedApp"));
const WaitlistClaimScreen = lazy(() => import("./components/WaitlistClaimScreen"));
const EmailVerificationHandler = lazy(() => import("./components/auth/EmailVerificationHandler"));
const PasswordResetHandler = lazy(() => import("./components/auth/PasswordResetHandler"));
const NativeOAuthBridgeScreen = lazy(() => import("./components/auth/NativeOAuthBridgeScreen"));
const PublicBookingScreen = lazy(() => import("./components/PublicBookingScreen"));
const PublicBookingActionScreen = lazy(() => import("./components/PublicBookingActionScreen"));
const NotFoundScreen = lazy(() => import("./components/NotFoundScreen"));

const PUBLIC_PAGE_PATHS = new Set([
  "/guide",
  "/privacy",
  "/elimina-account",
  "/termini",
  "/cookie",
  "/dpa",
  "/contatti"
]);

const KNOWN_FRONTEND_PATHS = new Set([
  "/",
  "/guide",
  "/privacy",
  "/elimina-account",
  "/termini",
  "/cookie",
  "/dpa",
  "/contatti",
  "/auth/apple/callback"
]);

function normalizePath(path: string): string {
  const clean = path.replace(/\/+$/, "");
  if (!clean || clean === "/index.html") {
    return "/";
  }
  return clean;
}

type PublicBookingRoute =
  | { type: "confirm" }
  | { type: "cancel" }
  | { type: "salon"; slug: string };

function matchPublicBookingRoute(path: string): PublicBookingRoute | null {
  if (path === "/prenota/conferma") return { type: "confirm" };
  if (path === "/prenota/annulla") return { type: "cancel" };
  const m = /^\/prenota\/([a-z0-9][a-z0-9-]{1,62}[a-z0-9])$/i.exec(path);
  if (m) {
    return { type: "salon", slug: m[1].toLowerCase() };
  }
  return null;
}

function hasStoredSessionHint(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (localStorage.getItem("sm_has_session") === "1") return true;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith("firebase:authUser:")) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function hasGdprErasureCertificate(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(localStorage.getItem("gdpr_erasure_certificate"));
  } catch {
    return false;
  }
}

function hasAuthenticatedQueryParams(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return (
      params.get("checkout_success") === "true" ||
      params.get("portal_return") === "true" ||
      params.has("session_id") ||
      params.has("tab") ||
      params.has("code") ||
      params.has("state")
    );
  } catch {
    return false;
  }
}

function AppBootFallback() {
  return (
    <div className="min-h-screen bg-[#f0f2f5] flex flex-col items-center justify-center font-sans gap-3">
      <Loader2 className="w-10 h-10 animate-spin text-[#1a3a8f]" />
      <span className="text-sm font-semibold text-slate-600 uppercase tracking-widest animate-pulse">
        SforbiciaSmart sta caricando...
      </span>
    </div>
  );
}

export default function App() {
  const [nativeOAuthParams] = useState<{ provider: "apple" | "google"; sessionId: string } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawProvider = params.get("native_oauth");
      const rawSessionId = params.get("session_id");
      if (
        (rawProvider === "apple" || rawProvider === "google") &&
        rawSessionId &&
        /^[A-Za-z0-9_-]{16,128}$/.test(rawSessionId)
      ) {
        return { provider: rawProvider, sessionId: rawSessionId };
      }
      return null;
    } catch {
      return null;
    }
  });

  const [waitlistParams] = useState<{ token: string | null; entryId: string | null }>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return {
        token: params.get("waitlist_token"),
        entryId: params.get("waitlist_id"),
      };
    } catch {
      return { token: null, entryId: null };
    }
  });

  const [verifyToken, setVerifyToken] = useState<string | null>(() => {
    try {
      const currentPath = normalizePath(window.location.pathname);
      if (matchPublicBookingRoute(currentPath)) {
        return null;
      }
      const params = new URLSearchParams(window.location.search);
      return params.get("verify_token") || params.get("token");
    } catch {
      return null;
    }
  });

  const [resetOobCode, setResetOobCode] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get("oobCode");
    } catch {
      return null;
    }
  });

  const isNativeApp = detectIsMobileApp();
  const [pathname, setPathname] = useState<string>(() => normalizePath(window.location.pathname));

  // Keep anonymous Web Landing Page ultra-lightweight by deferring Firebase & SaaS app shell until needed
  const [authShellMode, setAuthShellMode] = useState<"landing" | "login" | "register" | null>(() => {
    const currentPath = normalizePath(window.location.pathname);
    if (matchPublicBookingRoute(currentPath)) {
      return null;
    }
    if (isNativeApp) {
      return "login";
    }
    if (hasGdprErasureCertificate() && !PUBLIC_PAGE_PATHS.has(currentPath)) {
      return "login";
    }
    if (
      hasStoredSessionHint() ||
      hasAuthenticatedQueryParams() ||
      currentPath === "/auth/apple/callback"
    ) {
      return "landing";
    }
    return null;
  });

  useEffect(() => {
    const syncPath = () => setPathname(normalizePath(window.location.pathname));
    window.addEventListener("popstate", syncPath);
    window.addEventListener("sforbicia:navigate", syncPath);
    return () => {
      window.removeEventListener("popstate", syncPath);
      window.removeEventListener("sforbicia:navigate", syncPath);
    };
  }, []);

  if (nativeOAuthParams) {
    return (
      <Suspense fallback={<AppBootFallback />}>
        <NativeOAuthBridgeScreen
          provider={nativeOAuthParams.provider}
          sessionId={nativeOAuthParams.sessionId}
        />
      </Suspense>
    );
  }

  const publicBookingRoute = matchPublicBookingRoute(pathname);
  if (publicBookingRoute) {
    return (
      <Suspense fallback={<AppBootFallback />}>
        {publicBookingRoute.type === "salon" ? (
          <PublicBookingScreen slug={publicBookingRoute.slug} />
        ) : (
          <PublicBookingActionScreen mode={publicBookingRoute.type} />
        )}
      </Suspense>
    );
  }

  if (waitlistParams.token) {
    return (
      <Suspense fallback={<AppBootFallback />}>
        <WaitlistClaimScreen token={waitlistParams.token} entryId={waitlistParams.entryId} />
      </Suspense>
    );
  }

  if (verifyToken) {
    return (
      <Suspense fallback={<AppBootFallback />}>
        <EmailVerificationHandler
          token={verifyToken}
          onDone={() => setVerifyToken(null)}
        />
      </Suspense>
    );
  }

  if (resetOobCode) {
    return (
      <Suspense fallback={<AppBootFallback />}>
        <PasswordResetHandler
          oobCode={resetOobCode}
          onDone={() => setResetOobCode(null)}
        />
      </Suspense>
    );
  }

  // Mount full authenticated/Firebase app shell for native mobile apps, returning users, OAuth/Stripe callbacks, or after clicking Accedi/Registrati
  if (authShellMode !== null) {
    return (
      <>
        <Suspense fallback={<AppBootFallback />}>
          <AuthenticatedApp initialAuthMode={authShellMode} />
        </Suspense>
        <CookieConsentBanner />
      </>
    );
  }

  // Anonymous Web 404 route
  if (!KNOWN_FRONTEND_PATHS.has(pathname)) {
    return (
      <>
        <Suspense fallback={<AppBootFallback />}>
          <NotFoundScreen
            requestedPath={pathname}
            isAuthenticated={false}
            isNativeApp={false}
            onGoHome={() => {
              window.history.pushState({}, "", "/");
              setPathname("/");
            }}
            onNavigatePath={(targetPath) => {
              window.history.pushState({}, "", targetPath);
              setPathname(normalizePath(targetPath));
            }}
          />
        </Suspense>
        <CookieConsentBanner />
      </>
    );
  }

  // Anonymous Web Landing & Public SEO/Legal Pages (zero Firebase/SaaS JS overhead)
  return (
    <>
      <LandingPage
        onOpenAuth={(mode) => {
          if (PUBLIC_PAGE_PATHS.has(pathname)) {
            window.history.pushState({}, "", "/");
            setPathname("/");
          }
          setAuthShellMode(mode);
        }}
      />
      <CookieConsentBanner />
    </>
  );
}
