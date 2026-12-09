import React, { useState, Suspense, lazy } from "react";
import { BusinessProvider, useBusiness } from "./context/BusinessContext";
import ScreenErrorBoundary from "./components/pwa/ScreenErrorBoundary";
import { NotificationProvider } from "./context/NotificationContext";
import { ImportProvider } from "./context/ImportContext";
import { isEliteAIPlan } from "./lib/plans";
import { detectIsMobileApp } from "./lib/platform";
import { useAutoEmailReminders } from "./hooks/useAutoEmailReminders";
import LandingPage from "./components/LandingPage";
import { Loader2 } from "lucide-react";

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

// Reusable dynamic importers (also prefetched silently while online so every screen works offline)
const screenImporters = {
  dashboard: () => import("./components/DashboardScreen"),
  salons: () => import("./components/SalonsScreen"),
  services: () => import("./components/ServicesScreen"),
  customers: () => import("./components/CustomersScreen"),
  appointments: () => import("./components/AppointmentsScreen"),
  onlineBookings: () => import("./components/OnlineBookingsScreen"),
  inventory: () => import("./components/InventoryScreen"),
  commissions: () => import("./components/CommissionsScreen"),
  team: () => import("./components/TeamScreen"),
  marketing: () => import("./components/MarketingScreen"),
  inactiveClients: () => import("./components/InactiveClientsManager"),
  hairLookStudio: () => import("./components/HairLookStudio"),
  performances: () => import("./components/PerformancesScreen"),
  accountInfo: () => import("./components/AccountInfoScreen"),
  bookingModal: () => import("./components/BookingModal"),
  voiceBookingModal: () => import("./components/VoiceBookingModal"),
};

const Layout = lazy(() => import("./components/Layout"));
const LoginScreen = lazy(() => import("./components/LoginScreen"));
const PermissionErrorGuide = lazy(() => import("./components/PermissionErrorGuide"));
const SubscriptionGuard = lazy(() => import("./components/auth/SubscriptionGuard"));
const EmailVerificationLockScreen = lazy(() => import("./components/auth/EmailVerificationLockScreen"));
const BackgroundImportBar = lazy(() => import("./components/BackgroundImportBar"));
const DashboardScreen = lazy(screenImporters.dashboard);
const SalonsScreen = lazy(screenImporters.salons);
const ServicesScreen = lazy(screenImporters.services);
const CustomersScreen = lazy(screenImporters.customers);
const AppointmentsScreen = lazy(screenImporters.appointments);
const OnlineBookingsScreen = lazy(screenImporters.onlineBookings);
const InventoryScreen = lazy(screenImporters.inventory);
const CommissionsScreen = lazy(screenImporters.commissions);
const TeamScreen = lazy(screenImporters.team);
const MarketingScreen = lazy(screenImporters.marketing);
const PerformancesScreen = lazy(screenImporters.performances);
const AccountInfoScreen = lazy(screenImporters.accountInfo);
const BookingModal = lazy(screenImporters.bookingModal);
const VoiceBookingModal = lazy(screenImporters.voiceBookingModal);
const NotFoundScreen = lazy(() => import("./components/NotFoundScreen"));

function ScreenFallback() {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 py-12">
      <Loader2 className="w-8 h-8 animate-spin text-[#1a3a8f]" />
      <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
        Caricamento sezione...
      </span>
    </div>
  );
}

interface AuthenticatedAppProps {
  initialAuthMode?: "landing" | "login" | "register";
}

function AuthenticatedAppContent({ initialAuthMode = "landing" }: AuthenticatedAppProps) {
  const {
    user,
    userRole,
    businessSettings,
    loading,
    permissionError,
    resetPermissionError,
    isEmailVerified,
    isVerificationGracePeriodExpired
  } = useBusiness();
  useAutoEmailReminders();

  const [currentTab, setCurrentTab] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam === "account_info" || tabParam === "online_bookings") {
        return tabParam;
      }
    } catch {
      // ignore URL parsing errors
    }
    return "dashboard";
  });
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [voiceBookingModalOpen, setVoiceBookingModalOpen] = useState(false);
  const isNativeApp = detectIsMobileApp();
  const [pathname, setPathname] = useState<string>(() => normalizePath(window.location.pathname));
  const [authView, setAuthView] = useState<"landing" | "login" | "register">(() => {
    if (detectIsMobileApp()) {
      return "login";
    }
    if (initialAuthMode === "login" || initialAuthMode === "register") {
      return initialAuthMode;
    }
    try {
      if (
        localStorage.getItem("gdpr_erasure_certificate") &&
        !PUBLIC_PAGE_PATHS.has(normalizePath(window.location.pathname))
      ) {
        return "login";
      }
    } catch {
      // ignore storage errors
    }
    return "landing";
  });

  React.useEffect(() => {
    const syncPath = () => setPathname(normalizePath(window.location.pathname));
    window.addEventListener("popstate", syncPath);
    window.addEventListener("sforbicia:navigate", syncPath);
    return () => {
      window.removeEventListener("popstate", syncPath);
      window.removeEventListener("sforbicia:navigate", syncPath);
    };
  }, []);

  // Strict route guard for Operator role: only appointments, customers, and account_info
  React.useEffect(() => {
    if (userRole === "operator") {
      const allowedOperatorTabs = new Set(["appointments", "customers", "account_info"]);
      if (!allowedOperatorTabs.has(currentTab)) {
        setCurrentTab("appointments");
      }
      setBookingModalOpen(false);
      setVoiceBookingModalOpen(false);
    }
  }, [userRole, currentTab]);

  // Silently warm up screen chunks ONLY on production Web PWA during idle time
  React.useEffect(() => {
    if (!user) return;
    if (!import.meta.env.PROD) return;
    if (detectIsMobileApp()) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    let cancelled = false;
    const loaders = Object.values(screenImporters);

    const waitForIdle = () =>
      new Promise<void>((resolve) => {
        const win = window as any;
        if (typeof win.requestIdleCallback === "function") {
          win.requestIdleCallback(() => resolve(), { timeout: 1500 });
        } else {
          window.setTimeout(resolve, 450);
        }
      });

    const prefetchChunks = async () => {
      for (const load of loaders) {
        if (cancelled) break;
        if (typeof navigator !== "undefined" && !navigator.onLine) break;
        await waitForIdle();
        if (cancelled) break;
        try {
          await load();
        } catch {
          // Ignore transient offline/network prefetch errors
        }
      }
    };

    const timer = window.setTimeout(() => {
      void prefetchChunks();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user]);

  const isExplicitPublicRoute = PUBLIC_PAGE_PATHS.has(pathname);
  // In native iOS/Android apps (Capacitor), never trap users on a web 404 screen (App Store Guideline 2.1)
  const isUnknownRoute = !isNativeApp && !KNOWN_FRONTEND_PATHS.has(pathname);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f0f2f5] flex flex-col items-center justify-center font-sans gap-3">
        <Loader2 className="w-10 h-10 animate-spin text-[#1a3a8f]" />
        <span className="text-sm font-semibold text-slate-600 uppercase tracking-widest animate-pulse">
          SforbiciaSmart sta caricando...
        </span>
      </div>
    );
  }

  // Dedicated 404 screen for unknown paths (both logged-in and logged-out)
  if (isUnknownRoute) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <NotFoundScreen
          requestedPath={pathname}
          isAuthenticated={Boolean(user)}
          isNativeApp={isNativeApp}
          onGoHome={() => {
            window.history.pushState({}, "", "/");
            setPathname("/");
            if (!user && !isNativeApp) {
              setAuthView("landing");
            }
          }}
          onNavigatePath={
            isNativeApp
              ? undefined
              : (targetPath) => {
                  window.history.pushState({}, "", targetPath);
                  setPathname(normalizePath(targetPath));
                }
          }
        />
      </Suspense>
    );
  }

  // Allow direct viewing of public SEO/legal pages (/guide, /privacy, /termini, /cookie, /contatti)
  if (user && isExplicitPublicRoute) {
    return (
      <LandingPage
        isAuthenticated
        onOpenAuth={() => {
          window.history.pushState({}, "", "/");
          setPathname("/");
        }}
      />
    );
  }

  // Not logged in: Show Public Web Landing Page (with real routes) or Login/Register View
  if (!user) {
    const hasGdprCert = (() => {
      try {
        return Boolean(localStorage.getItem("gdpr_erasure_certificate"));
      } catch {
        return false;
      }
    })();

    if (isExplicitPublicRoute) {
      return (
        <LandingPage
          onOpenAuth={(mode) => {
            window.history.pushState({}, "", "/");
            setPathname("/");
            setAuthView(mode);
          }}
        />
      );
    }

    if (!isNativeApp && authView === "landing" && !hasGdprCert) {
      return <LandingPage onOpenAuth={(mode) => setAuthView(mode)} />;
    }

    return (
      <Suspense fallback={<ScreenFallback />}>
        <LoginScreen
          initialMode={authView === "register" ? "register" : "login"}
          onBackToLanding={isNativeApp ? undefined : () => setAuthView("landing")}
        />
      </Suspense>
    );
  }

  // Grace period expired (3 days from registration) and email not verified: lock software
  if (isVerificationGracePeriodExpired && !isEmailVerified) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <EmailVerificationLockScreen />
      </Suspense>
    );
  }

  const isOperator = userRole === "operator";
  const canAccessMarketing =
    userRole === "owner" || (userRole === "receptionist" && isEliteAIPlan(businessSettings?.userPlan));

  const renderTabContent = () => {
    if (isOperator) {
      switch (currentTab) {
        case "customers":
          return <CustomersScreen setCurrentTab={setCurrentTab} />;
        case "account_info":
          return <AccountInfoScreen />;
        case "appointments":
        default:
          return <AppointmentsScreen setCurrentTab={setCurrentTab} />;
      }
    }

    switch (currentTab) {
      case "dashboard":
        return <DashboardScreen setCurrentTab={setCurrentTab} />;
      case "salons":
        return <SalonsScreen />;
      case "services":
        return <ServicesScreen />;
      case "customers":
        return <CustomersScreen setCurrentTab={setCurrentTab} />;
      case "appointments":
        return <AppointmentsScreen setCurrentTab={setCurrentTab} />;
      case "online_bookings":
        return <OnlineBookingsScreen setCurrentTab={setCurrentTab} />;
      case "inventory":
        return <InventoryScreen setCurrentTab={setCurrentTab} />;
      case "commissions":
        return userRole === "owner" ? <CommissionsScreen setCurrentTab={setCurrentTab} /> : <DashboardScreen setCurrentTab={setCurrentTab} />;
      case "team":
        return userRole === "owner" ? <TeamScreen setCurrentTab={setCurrentTab} /> : <DashboardScreen setCurrentTab={setCurrentTab} />;
      case "marketing":
        return canAccessMarketing ? <MarketingScreen setCurrentTab={setCurrentTab} /> : <DashboardScreen setCurrentTab={setCurrentTab} />;
      case "account_info":
        return <AccountInfoScreen />;
      case "performances":
        return userRole === "owner" ? <PerformancesScreen setCurrentTab={setCurrentTab} /> : <DashboardScreen setCurrentTab={setCurrentTab} />;
      default:
        return <DashboardScreen setCurrentTab={setCurrentTab} />;
    }
  };

  return (
    <Suspense fallback={<ScreenFallback />}>
      <SubscriptionGuard>
        <Layout
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          onNewBookingClick={() => {
            if (!isOperator) setBookingModalOpen(true);
          }}
          onVoiceBookingClick={isOperator ? undefined : () => setVoiceBookingModalOpen(true)}
        >
          {permissionError ? (
            <Suspense fallback={<ScreenFallback />}>
              <PermissionErrorGuide
                collectionPath={permissionError}
                onDismiss={resetPermissionError}
              />
            </Suspense>
          ) : (
            <ScreenErrorBoundary
              resetKey={currentTab}
              onGoHome={() => setCurrentTab(isOperator ? "appointments" : "dashboard")}
            >
              <Suspense fallback={<ScreenFallback />}>
                {renderTabContent()}
              </Suspense>
            </ScreenErrorBoundary>
          )}

          {!isOperator && bookingModalOpen && (
            <ScreenErrorBoundary resetKey="booking-modal">
              <Suspense fallback={null}>
                <BookingModal
                  isOpen={bookingModalOpen}
                  onClose={() => setBookingModalOpen(false)}
                  onSwitchToVoice={() => {
                    setBookingModalOpen(false);
                    setVoiceBookingModalOpen(true);
                  }}
                />
              </Suspense>
            </ScreenErrorBoundary>
          )}

          {!isOperator && voiceBookingModalOpen && (
            <ScreenErrorBoundary resetKey="voice-booking-modal">
              <Suspense fallback={null}>
                <VoiceBookingModal
                  isOpen={voiceBookingModalOpen}
                  onClose={() => setVoiceBookingModalOpen(false)}
                  onNavigateToPlans={() => setCurrentTab("account_info")}
                />
              </Suspense>
            </ScreenErrorBoundary>
          )}
        </Layout>
      </SubscriptionGuard>
    </Suspense>
  );
}

export default function AuthenticatedApp({ initialAuthMode }: AuthenticatedAppProps) {
  return (
    <NotificationProvider>
      <BusinessProvider>
        <ImportProvider>
          <AuthenticatedAppContent initialAuthMode={initialAuthMode} />
          <Suspense fallback={null}>
            <BackgroundImportBar />
          </Suspense>
        </ImportProvider>
      </BusinessProvider>
    </NotificationProvider>
  );
}
