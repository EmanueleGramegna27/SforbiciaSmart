import React, { useState, useEffect, useCallback } from "react";
import { 
  Scissors, 
  LayoutGrid, 
  Store, 
  Calendar, 
  Users, 
  Package,
  MessageSquare,
  LogOut, 
  Menu, 
  X, 
  User as UserIcon,
  Plus,
  Receipt,
  Percent,
  WifiOff,
  ChevronLeft,
  ChevronRight,
  Mic,
  Globe
} from "lucide-react";
import { auth } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import { isEliteAIPlan, hasOnlineBookingAccess } from "../lib/plans";
import { authFetch } from "../lib/api";
import { signOut } from "firebase/auth";
import SaaSAssistant from "./SaaSAssistant";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import PWAInstallButton from "./pwa/PWAInstallButton";
import EmailVerificationBanner from "./auth/EmailVerificationBanner";
import { detectIsMobileApp } from "../lib/platform";

interface LayoutProps {
  children: React.ReactNode;
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onNewBookingClick: () => void;
  onVoiceBookingClick?: () => void;
}

interface NavItem {
  id: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  category: "operativita" | "struttura" | "crescita";
}

export default function Layout({ 
  children, 
  currentTab, 
  setCurrentTab, 
  onNewBookingClick,
  onVoiceBookingClick
}: LayoutProps) {
  const { user, userRole, businessSettings } = useBusiness();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const isOnline = useNetworkStatus();
  const isNativeApp = detectIsMobileApp();

  const isOperator = userRole === "operator";
  const hasEliteAiSubscription = isEliteAIPlan(businessSettings?.userPlan);
  const canAccessMarketing = userRole === "owner" || (userRole === "receptionist" && hasEliteAiSubscription);
  const canCheckOnlineSummary = Boolean(user) && !isOperator && hasOnlineBookingAccess(businessSettings?.userPlan);
  const [onlinePendingTotal, setOnlinePendingTotal] = useState(0);

  const fetchOnlineSummary = useCallback(async () => {
    if (!canCheckOnlineSummary) {
      setOnlinePendingTotal(0);
      return;
    }
    try {
      const res = await authFetch("/api/online-booking/summary");
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      if (json?.success) {
        const total =
          Number(json.pendingApprovalCount || 0) +
          Number(json.unresolvedHomonymCount || 0);
        setOnlinePendingTotal(total);
      }
    } catch {
      // Non-blocking background summary check
    }
  }, [canCheckOnlineSummary]);

  useEffect(() => {
    fetchOnlineSummary();
  }, [fetchOnlineSummary, currentTab]);

  useEffect(() => {
    if (!canCheckOnlineSummary) return;
    const handleRefresh = () => {
      fetchOnlineSummary();
    };
    window.addEventListener("sforbicia:online-booking-updated", handleRefresh);
    window.addEventListener("focus", handleRefresh);
    return () => {
      window.removeEventListener("sforbicia:online-booking-updated", handleRefresh);
      window.removeEventListener("focus", handleRefresh);
    };
  }, [canCheckOnlineSummary, fetchOnlineSummary]);

  const menuItems: NavItem[] = isOperator
    ? [
        { id: "appointments", label: "La mia Agenda", shortLabel: "Agenda", icon: Calendar, category: "operativita" },
        { id: "customers", label: "Clienti & Schede", shortLabel: "Clienti", icon: Users, category: "operativita" },
      ]
    : [
        { id: "dashboard", label: "Dashboard", shortLabel: "Dashboard", icon: LayoutGrid, category: "operativita" },
        { id: "appointments", label: "Agenda", shortLabel: "Agenda", icon: Calendar, category: "operativita" },
        { id: "online_bookings", label: "Prenotazioni Online", shortLabel: "Online", icon: Globe, category: "operativita" },
        { id: "customers", label: "Clienti", shortLabel: "Clienti", icon: Users, category: "operativita" },
        ...(userRole === "owner" ? [
          { id: "performances", label: "Prestazioni", shortLabel: "Prestazioni", icon: Receipt, category: "operativita" as const },
        ] : []),
        { id: "salons", label: "I miei Saloni", shortLabel: "Saloni", icon: Store, category: "struttura" },
        { id: "services", label: "Servizi", shortLabel: "Servizi", icon: Scissors, category: "struttura" },
        { id: "inventory", label: "Inventario", shortLabel: "Inventario", icon: Package, category: "struttura" },
        ...(userRole === "owner" ? [
          { id: "commissions", label: "Percentuali Collab.", shortLabel: "Percentuali", icon: Percent, category: "struttura" as const },
          { id: "team", label: "Team", shortLabel: "Team", icon: Users, category: "struttura" as const },
        ] : []),
        ...(canAccessMarketing ? [
          { id: "marketing", label: "AI Marketing", shortLabel: "AI Marketing", icon: MessageSquare, category: "crescita" as const },
        ] : [])
      ];

  const categories: { key: NavItem["category"]; title: string }[] = isOperator
    ? [{ key: "operativita", title: "Area Operatore" }]
    : [
        { key: "operativita", title: "Operatività Quotidiana" },
        { key: "struttura", title: "Struttura & Magazzino" },
        ...(canAccessMarketing ? [{ key: "crescita" as const, title: "Crescita & AI" }] : [])
      ];

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Logout error", err);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const defaultTab = isOperator ? "appointments" : "dashboard";
    const handleAndroidBack = () => {
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        return true;
      }
      if (currentTab !== defaultTab) {
        setCurrentTab(defaultTab);
        return true;
      }
      return false;
    };
    (window as any).__sforbiciaHandleAndroidBack = handleAndroidBack;
    return () => {
      if ((window as any).__sforbiciaHandleAndroidBack === handleAndroidBack) {
        delete (window as any).__sforbiciaHandleAndroidBack;
      }
    };
  }, [mobileMenuOpen, currentTab, isOperator, setCurrentTab]);

  const getBreadcrumb = () => {
    switch (currentTab) {
      case "dashboard":
        return "Dashboard";
      case "salons":
        return "Gestione Saloni";
      case "appointments":
        return isOperator ? "La mia Agenda" : "Agenda";
      case "online_bookings":
        return "Prenotazioni Online";
      case "performances":
        return "Registro Prestazioni";
      case "services":
        return "Configurazione Servizi";
      case "customers":
        return isOperator ? "Clienti & Schede Tecniche" : "Anagrafica Clienti";
      case "inventory":
        return "Inventario Prodotti";
      case "commissions":
        return "Provvigioni Collaboratori";
      case "team":
        return "Gestione Collaboratori";
      case "marketing":
        return "AI Marketing & Fidelizzazione";
      case "account_info":
        return userRole !== "owner"
          ? "Informazioni Profilo"
          : isNativeApp
          ? "Profilo & Account"
          : "Profilo, Azienda & Piani";
      default:
        return "SforbiciaSmart";
    }
  };

  return (
    <div className="fixed inset-0 h-full w-full bg-[#f8f9fc] flex text-[#1a2035] font-sans overflow-hidden">
      {/* Sidebar - Tablet & Desktop (Collapsible Slim/Full Mode) */}
      <aside
        className={`hidden md:flex flex-col bg-white border-r border-slate-200/80 shrink-0 sticky top-0 h-full overflow-hidden shadow-2xs transition-all duration-200 pt-safe pb-safe ${
          isSidebarCollapsed ? "w-20" : "w-64"
        }`}
      >
        {/* Brand Logo + Collapse Toggle */}
        <div className={`p-4 border-b border-slate-100 flex items-center shrink-0 bg-white ${isSidebarCollapsed ? "justify-center" : "justify-between gap-2"}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div
              onClick={() => isSidebarCollapsed && setIsSidebarCollapsed(false)}
              className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] shadow-2xs shrink-0 cursor-pointer"
              title="SforbiciaSmart"
            >
              <Scissors className="w-5 h-5" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0">
                <h1 className="text-base font-bold tracking-tight text-[#1a3a8f] truncate">
                  SforbiciaSmart
                </h1>
                <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">
                  Management SaaS
                </p>
              </div>
            )}
          </div>
          {!isSidebarCollapsed && (
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(true)}
              className="p-1.5 rounded-xl text-slate-400 hover:text-[#1a3a8f] hover:bg-slate-100 transition-all cursor-pointer"
              title="Comprimi barra laterale (Ideale su Tablet)"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        {isSidebarCollapsed && (
          <div className="px-3 pt-2 flex justify-center">
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(false)}
              className="w-full py-1.5 rounded-xl bg-slate-50 hover:bg-[#eef2ff] text-slate-500 hover:text-[#1a3a8f] flex items-center justify-center transition-all cursor-pointer border border-slate-200/60"
              title="Espandi barra laterale"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Categorized Navigation */}
        <nav className="flex-1 p-3 space-y-4 overflow-y-auto custom-sidebar-scroll">
          {categories.map((cat) => {
            const catItems = menuItems.filter((i) => i.category === cat.key);
            if (catItems.length === 0) return null;
            return (
              <div key={cat.key} className="space-y-1">
                {!isSidebarCollapsed && (
                  <p className="px-3 text-[9px] font-extrabold uppercase tracking-widest text-slate-400 mb-1">
                    {cat.title}
                  </p>
                )}
                {catItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = currentTab === item.id;
                  const showOnlineBadge = item.id === "online_bookings" && onlinePendingTotal > 0;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setCurrentTab(item.id)}
                      title={
                        showOnlineBadge
                          ? `${item.label} (${onlinePendingTotal} da gestire)`
                          : item.label
                      }
                      className={`relative w-full flex items-center ${
                        isSidebarCollapsed ? "justify-center px-2 py-2.5" : "gap-3 px-3.5 py-2.5"
                      } rounded-2xl text-xs sm:text-sm font-semibold transition-all cursor-pointer active:scale-[0.98] ${
                        isActive
                          ? "bg-[#eef2ff] text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10 font-bold"
                          : "text-slate-500 hover:bg-slate-50 hover:text-[#1a3a8f] border border-transparent"
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-[#1a3a8f]" : "text-slate-400"}`} />
                      {!isSidebarCollapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                      {showOnlineBadge && (
                        isSidebarCollapsed ? (
                          <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white" />
                        ) : (
                          <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-white text-[10px] font-extrabold leading-none shrink-0">
                            {onlinePendingTotal > 99 ? "99+" : onlinePendingTotal}
                          </span>
                        )
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* User Info & Logout Footer */}
        <div className="mt-auto p-3 border-t border-slate-100 space-y-2 bg-slate-50/70 shrink-0">
          <button
            onClick={() => setCurrentTab("account_info")}
            title={isNativeApp ? "Profilo & Account" : "Profilo, Azienda & Abbonamento"}
            className={`w-full flex items-center ${
              isSidebarCollapsed ? "justify-center p-2" : "gap-3 p-2.5"
            } rounded-2xl transition-all cursor-pointer text-left select-none group border shadow-2xs ${
              currentTab === "account_info"
                ? "bg-[#eef2ff] border-[#1a3a8f]/20 text-[#1a3a8f]"
                : "bg-white border-slate-200/70 hover:bg-slate-100/80 text-slate-900"
            }`}
          >
            <div className="w-9 h-9 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f] font-bold text-xs group-hover:scale-105 transition-transform shrink-0">
              {user?.email ? user.email.slice(0, 2).toUpperCase() : <UserIcon className="w-4 h-4" />}
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold truncate group-hover:text-[#1a3a8f] transition-colors text-[#1a2035]">
                  {user?.email || "Account Collaboratore"}
                </p>
                {userRole === "receptionist" ? (
                  <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[9px] font-bold uppercase tracking-wider">
                    Receptionist
                  </span>
                ) : userRole === "operator" ? (
                  <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[9px] font-bold uppercase tracking-wider">
                    Operatore
                  </span>
                ) : (
                  <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-[9px] font-bold uppercase tracking-wider">
                    Proprietario
                  </span>
                )}
              </div>
            )}
          </button>
          <button
            onClick={handleLogout}
            title="Esci dall'Account"
            className={`w-full flex items-center justify-center gap-2 text-rose-600 hover:bg-rose-50/80 py-2 px-3 rounded-2xl text-xs font-bold uppercase tracking-wider border border-transparent hover:border-rose-200 transition-all cursor-pointer active:scale-95`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isSidebarCollapsed && <span>Esci dall'Account</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Navigation Sidebar (Categorized 2026 Glass Drawer) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          {/* Backdrop Blur overlay */}
          <div 
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
          />
          {/* Drawer content */}
          <div className="relative flex flex-col w-76 max-w-[86%] bg-white h-full shadow-2xl animate-fadeIn z-10 rounded-r-3xl overflow-hidden border-r border-slate-200/80 pt-safe">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-white">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] shadow-2xs">
                  <Scissors className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-base font-bold tracking-tight text-[#1a3a8f]">
                    SforbiciaSmart
                  </h1>
                  <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">
                    Management SaaS
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all active:scale-95"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 p-4 space-y-4 overflow-y-auto">
              {categories.map((cat) => {
                const catItems = menuItems.filter((i) => i.category === cat.key);
                if (catItems.length === 0) return null;
                return (
                  <div key={cat.key} className="space-y-1">
                    <p className="px-3 text-[9px] font-extrabold uppercase tracking-widest text-slate-400 mb-1">
                      {cat.title}
                    </p>
                    {catItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = currentTab === item.id;
                      const showOnlineBadge = item.id === "online_bookings" && onlinePendingTotal > 0;
                      return (
                        <button
                          key={item.id}
                          onClick={() => {
                            setCurrentTab(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-semibold transition-all active:scale-[0.98] ${
                            isActive
                              ? "bg-[#eef2ff] text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10 font-bold"
                              : "text-slate-600 hover:bg-slate-50 hover:text-[#1a3a8f] border border-transparent"
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-[#1a3a8f]" : "text-slate-400"}`} />
                          <span className="flex-1 text-left truncate">{item.label}</span>
                          {showOnlineBadge && (
                            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-white text-[10px] font-extrabold leading-none shrink-0">
                              {onlinePendingTotal > 99 ? "99+" : onlinePendingTotal}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>

            <div className="p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] border-t border-slate-100 space-y-2 bg-slate-50/70">
              <button
                onClick={() => {
                  setCurrentTab("account_info");
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 p-2.5 rounded-2xl transition-all cursor-pointer text-left select-none border shadow-2xs ${
                  currentTab === "account_info"
                    ? "bg-[#eef2ff] border-[#1a3a8f]/20 text-[#1a3a8f]"
                    : "bg-white border-slate-200/70 hover:bg-slate-100/80 text-slate-900"
                }`}
              >
                <div className="w-9 h-9 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f] font-bold text-xs shrink-0">
                  {user?.email ? user.email.slice(0, 2).toUpperCase() : <UserIcon className="w-4 h-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold truncate text-[#1a2035]">
                    {user?.email}
                  </p>
                  <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase tracking-wider ${
                    userRole === "receptionist"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                      : userRole === "operator"
                      ? "bg-indigo-50 text-indigo-700 border-indigo-200/80"
                      : "bg-amber-50 text-amber-700 border-amber-200/80"
                  }`}>
                    {userRole === "receptionist"
                      ? "Receptionist"
                      : userRole === "operator"
                      ? "Operatore"
                      : isNativeApp
                      ? "Profilo & Account"
                      : "Profilo & Piani"}
                  </span>
                </div>
              </button>
              <PWAInstallButton variant="menu" />
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 text-rose-600 hover:bg-rose-50/80 py-2.5 px-4 rounded-2xl text-xs font-bold uppercase tracking-wider border border-transparent hover:border-rose-200 transition-all cursor-pointer active:scale-95"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Esci dall'Account</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[#f8f9fc]">
        {!isOnline && (
          <div className="bg-amber-600 text-white text-[11px] sm:text-xs font-semibold py-1.5 px-3 flex items-center justify-center gap-2 shadow-xs z-40 shrink-0">
            <WifiOff className="w-3.5 h-3.5 animate-pulse shrink-0" />
            <span className="truncate">Modalità Offline: dati salvati in locale</span>
          </div>
        )}

        {/* Top Header (Solid on mobile to avoid iOS Safari GPU blur jank + iOS notch safe-area padding) */}
        <header className="sticky top-0 z-30 bg-white md:bg-white/95 md:backdrop-blur-md border-b border-slate-200/80 shadow-2xs transition-colors pt-safe">
          <div className="px-3 sm:px-6 py-2 sm:py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden p-1.5 sm:p-2 text-slate-600 hover:text-[#1a3a8f] hover:bg-slate-100 rounded-xl transition-all active:scale-95 border border-slate-200/80 shadow-2xs shrink-0"
                aria-label="Apri menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="hidden sm:flex items-center gap-2">
                  <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400 bg-slate-100/90 border border-slate-200/60 px-2 py-0.5 rounded-full">
                    SforbiciaSmart
                  </span>
                </div>
                <h2 className="text-sm sm:text-lg md:text-xl font-bold text-[#1a2035] tracking-tight truncate">
                  {getBreadcrumb()}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <PWAInstallButton variant="header" />
              {!isOperator && onVoiceBookingClick && (
                <button
                  type="button"
                  onClick={onVoiceBookingClick}
                  title="Prenota con comando vocale AI"
                  aria-label="Prenota con comando vocale AI"
                  className="bg-[#eef2ff] hover:bg-indigo-100 active:scale-[0.98] text-[#1a3a8f] border border-[#1a3a8f]/20 rounded-xl sm:rounded-2xl px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                >
                  <Mic className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <span className="hidden sm:inline">Voce</span>
                </button>
              )}
              {!isOperator && (
                <button
                  onClick={onNewBookingClick}
                  className="bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-xl sm:rounded-2xl px-3 sm:px-4.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider shadow-2xs flex items-center gap-1 sm:gap-1.5 transition-all cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <span className="hidden sm:inline">Nuova Prenotazione</span>
                  <span className="inline sm:hidden">Prenota</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Dismissible Account Verification Banner */}
        <EmailVerificationBanner onGoToProfile={() => setCurrentTab("account_info")} />

        {/* Dynamic Page Content with safe bottom padding for floating assistant */}
        <main className={`flex-1 p-3 sm:p-5 md:p-6 ${isOperator ? "pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]" : "pb-[calc(6rem+env(safe-area-inset-bottom,0px))]"} overflow-y-auto max-w-7xl w-full mx-auto`}>
          {children}
        </main>
        
        {/* Floating AI Coach Assistant Chatbot (hidden for Operator) */}
        {!isOperator && <SaaSAssistant currentTab={currentTab} setCurrentTab={setCurrentTab} />}
      </div>
    </div>
  );
}
