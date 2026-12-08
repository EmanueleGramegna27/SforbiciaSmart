import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useBusiness } from "../context/BusinessContext";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { 
  TrendingUp, 
  Store, 
  Calendar as CalendarIcon, 
  Award,
  DollarSign,
  Users,
  LayoutDashboard,
  Clock,
  ArrowRight,
  Globe
} from "lucide-react";
import { Appointment } from "../types";
import { hasOnlineBookingAccess } from "../lib/plans";
import { authFetch } from "../lib/api";
import DisplayAdSlot from "./DisplayAdSlot";

interface DashboardScreenProps {
  setCurrentTab: (tab: string) => void;
}

export default function DashboardScreen({ setCurrentTab }: DashboardScreenProps) {
  const { user, salons, services, customers, loading, ownerId, userRole, userSalonIds, businessSettings } = useBusiness();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [apptsLoading, setApptsLoading] = useState(true);
  const [onlineSummary, setOnlineSummary] = useState<{ pendingApprovalCount: number; unresolvedHomonymCount: number }>({
    pendingApprovalCount: 0,
    unresolvedHomonymCount: 0,
  });

  const canCheckOnlineSummary =
    Boolean(user) &&
    userRole !== "operator" &&
    hasOnlineBookingAccess(businessSettings?.userPlan);

  const loadOnlineSummary = useCallback(async () => {
    if (!canCheckOnlineSummary) {
      setOnlineSummary({ pendingApprovalCount: 0, unresolvedHomonymCount: 0 });
      return;
    }
    try {
      const res = await authFetch("/api/online-booking/summary");
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      if (json?.success) {
        setOnlineSummary({
          pendingApprovalCount: Number(json.pendingApprovalCount || 0),
          unresolvedHomonymCount: Number(json.unresolvedHomonymCount || 0),
        });
      }
    } catch {
      // Non-blocking dashboard alert check
    }
  }, [canCheckOnlineSummary]);

  useEffect(() => {
    loadOnlineSummary();
    if (!canCheckOnlineSummary) return;
    const onRefresh = () => loadOnlineSummary();
    window.addEventListener("sforbicia:online-booking-updated", onRefresh);
    window.addEventListener("focus", onRefresh);
    return () => {
      window.removeEventListener("sforbicia:online-booking-updated", onRefresh);
      window.removeEventListener("focus", onRefresh);
    };
  }, [canCheckOnlineSummary, loadOnlineSummary]);

  // Today ISO String
  const todayISO = useMemo(() => {
    return new Date().toISOString().slice(0, 10);
  }, []);

  // Fetch appointments in real-time
  useEffect(() => {
    if (!user || !ownerId) return;
    setApptsLoading(true);

    const unsub = onSnapshot(
      query(collection(db, "appointments"), where("ownerId", "==", ownerId)),
      (snapshot) => {
        const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Appointment[];
        let filtered = data;
        if (userRole === "receptionist") {
          const allowedIds = userSalonIds || [];
          filtered = data.filter(a => allowedIds.includes(a.salonId));
        }
        setAppointments(filtered);
        setApptsLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "appointments");
        setApptsLoading(false);
      }
    );

    return () => unsub();
  }, [user, ownerId, userRole, userSalonIds]);

  // Lookup maps for customer info and salons
  const customerPhoneMap = useMemo(() => {
    const map: Record<string, string> = {};
    customers.forEach((c) => {
      map[c.id] = c.phone || "";
    });
    return map;
  }, [customers]);

  const salonsMap = useMemo(() => {
    const map: Record<string, string> = {};
    salons.forEach((s) => {
      map[s.id] = s.name;
    });
    return map;
  }, [salons]);

  // STAT 1: Incasso Oggi (completed appointments of today)
  const todayRevenue = useMemo(() => {
    return appointments
      .filter((a) => a.date === todayISO && a.status === "completed")
      .reduce((sum, a) => sum + (a.price || 0), 0);
  }, [appointments, todayISO]);

  // STAT 2: Top Staff Oggi
  const topStaffOggi = useMemo(() => {
    const dailyCompleted = appointments.filter((a) => a.date === todayISO && a.status === "completed");
    if (dailyCompleted.length === 0) return "Nessuno (No Check-in)";

    const staffFatturato: Record<string, number> = {};
    dailyCompleted.forEach((a) => {
      const staff = a.staffName || "Staff Generico";
      staffFatturato[staff] = (staffFatturato[staff] || 0) + (a.price || 0);
    });

    let topStaff = "Nessuno";
    let maxRevenue = -1;
    Object.entries(staffFatturato).forEach(([staff, rev]) => {
      if (rev > maxRevenue) {
        maxRevenue = rev;
        topStaff = `${staff} (€${rev.toFixed(0)})`;
      }
    });

    return topStaff;
  }, [appointments, todayISO]);

  // STAT 3: Appuntamenti Odierni / Totali
  const apptStatsText = useMemo(() => {
    const todayTotal = appointments.filter((a) => a.date === todayISO).length;
    const globalTotal = appointments.length;
    return {
      today: todayTotal,
      all: globalTotal
    };
  }, [appointments, todayISO]);

  const [timelineFilter, setTimelineFilter] = useState<"upcoming" | "today" | "all">("upcoming");

  // Sedi summary with calculations, sorted by highest revenue/activity first
  const salonsSummary = useMemo(() => {
    const list = salons.map(salon => {
      const salonAppts = appointments.filter(a => a.salonId === salon.id);
      return {
        ...salon,
        apptsCount: salonAppts.length,
        completedRevenue: salonAppts.filter(a => a.status === "completed").reduce((sum, a) => sum + (a.price || 0), 0)
      };
    });
    return list.sort((a, b) => {
      if (userRole === "receptionist") {
        return b.apptsCount - a.apptsCount;
      }
      if (b.completedRevenue !== a.completedRevenue) {
        return b.completedRevenue - a.completedRevenue;
      }
      return b.apptsCount - a.apptsCount;
    });
  }, [salons, appointments, userRole]);

  // Maximum bookings/revenue among salons for visual bar rendering scale
  const maxSalonValue = useMemo(() => {
    if (userRole === "receptionist") {
      const counts = salonsSummary.map((s) => s.apptsCount);
      return counts.length > 0 ? Math.max(...counts, 1) : 1;
    } else {
      const revenues = salonsSummary.map((s) => s.completedRevenue);
      return revenues.length > 0 ? Math.max(...revenues, 1) : 1;
    }
  }, [salonsSummary, userRole]);

  // Top salon details
  const topSalon = useMemo(() => {
    if (salonsSummary.length === 0) return null;
    return salonsSummary[0];
  }, [salonsSummary]);

  // Filtered and sorted appointments for the scrollable Timeline card
  const incomingAppointments = useMemo(() => {
    let base = [...appointments];
    if (timelineFilter === "today") {
      base = base.filter((a) => a.date === todayISO);
    } else if (timelineFilter === "upcoming") {
      const futureOrToday = base.filter((a) => (a.date || "") >= todayISO && a.status !== "cancelled");
      // Fallback to most recent if there are no future appointments in test data
      if (futureOrToday.length > 0) {
        base = futureOrToday;
      }
    }

    return base
      .sort((a, b) => {
        const dateA = a.date || "9999-12-31";
        const dateB = b.date || "9999-12-31";
        const timeA = a.time || "23:59";
        const timeB = b.time || "23:59";
        if (timelineFilter === "all") {
          return `${dateB}T${timeB}`.localeCompare(`${dateA}T${timeA}`);
        }
        return `${dateA}T${timeA}`.localeCompare(`${dateB}T${timeB}`);
      })
      .slice(0, 15);
  }, [appointments, timelineFilter, todayISO]);

  // Helper mapping helper logic for progress bar widths to prevent standard style attributes
  const getProgressBarWidthClass = (revenue: number, maxRevenue: number): string => {
    if (maxRevenue <= 0 || revenue <= 0) return "w-[5%] bg-slate-300";
    const percent = Math.min(100, Math.round((revenue / maxRevenue) * 100));
    if (percent >= 90) return "w-full bg-[#1a3a8f]";
    if (percent >= 80) return "w-[80%] bg-[#1a3a8f]";
    if (percent >= 70) return "w-[70%] bg-[#1a3a8f]";
    if (percent >= 60) return "w-[60%] bg-[#1a3a8f] opacity-85";
    if (percent >= 50) return "w-[50%] bg-[#1a3a8f] opacity-80";
    if (percent >= 40) return "w-[40%] bg-[#1a3a8f] opacity-75";
    if (percent >= 30) return "w-[30%] bg-[#1a3a8f] opacity-65";
    if (percent >= 20) return "w-[20%] bg-[#1a3a8f] opacity-55";
    if (percent >= 10) return "w-[10%] bg-[#1a3a8f] opacity-45";
    return "w-[6%] bg-[#1a3a8f] opacity-35";
  };

  const getStatusStyle = (status: string) => {
    switch (status) {
      case "confirmed":
        return "text-emerald-700 bg-emerald-50 border-emerald-200/80";
      case "cancelled":
        return "text-red-700 bg-red-50 border-red-200/80";
      case "completed":
        return "text-emerald-700 bg-emerald-50 border-emerald-200/80";
      default:
        return "text-amber-700 bg-amber-50 border-amber-200/80"; // pending
    }
  };

  const getStatusLabelText = (status: string) => {
    switch (status) {
      case "confirmed": return "Effettuata";
      case "cancelled": return "Annullato";
      case "completed": return "Effettuata";
      default: return "In Attesa";
    }
  };

  const formatShortDate = (dateStr?: string) => {
    if (!dateStr) return "";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    const months = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];
    const mIdx = parseInt(parts[1], 10) - 1;
    return `${parts[2]} ${months[mIdx] || parts[1]}`;
  };

  if (loading || apptsLoading) {
    return (
      <div className="space-y-6">
        <div className="h-9 w-64 bg-slate-200/70 rounded-2xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {[1, 2, 3, 4].map(n => (
            <div key={n} className="bg-white border border-slate-200/80 rounded-3xl p-5 h-32 shadow-2xs animate-pulse" />
          ))}
        </div>
        <div className="h-96 bg-white border border-slate-200/80 rounded-3xl p-6 shadow-2xs animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6 animate-pageFade">
      
      {/* Title Header Panel */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-3 py-0.5 rounded-full shadow-2xs">
              {userRole === "receptionist" ? "Dashboard Operativa" : "Controllo Strategico"}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1a2035]">
            {userRole === "receptionist" ? "Panoramica Salone" : "Rapporto Consolidato"}
          </h2>
          <p className="text-slate-500 text-xs font-medium leading-relaxed max-w-2xl">
            {userRole === "receptionist" ? (
              <>Sessione attiva per l'operatore: <span className="font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full text-[11px]">{user?.email || "Receptionist"}</span></>
            ) : (
              <>Panoramica aziendale multisede: <span className="font-mono font-bold text-slate-800 bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded-full text-[11px]">{user?.email || "Manager"}</span></>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setCurrentTab("appointments")}
            className="bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-2xl px-4.5 py-2.5 text-xs font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer"
          >
            <CalendarIcon className="w-4 h-4" />
            <span>Apri Agenda</span>
          </button>
        </div>
      </div>

      {/* KPI Cards section (2x2 on Tablet/Mobile, 4 Columns on Desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
        
        {userRole === "receptionist" ? (
          <>
            {/* Card 1 for Receptionist: Today's Bookings */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
              <div className="flex justify-between items-start mb-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-700 shadow-2xs">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <span className="text-[9px] font-bold text-amber-800 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                  Oggi
                </span>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
                  {apptStatsText.today}
                </p>
                <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                  Appuntamenti Oggi
                </p>
              </div>
            </div>

            {/* Card 2 for Receptionist: Total Bookings */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
              <div className="flex justify-between items-start mb-3">
                <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] shadow-2xs">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <span className="text-[9px] font-bold text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2 py-0.5 rounded-full uppercase tracking-wider">
                  Tutti
                </span>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
                  {apptStatsText.all}
                </p>
                <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                  Appuntamenti Totali
                </p>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Card 1: Revenue today */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
              <div className="flex justify-between items-start mb-3">
                <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] shadow-2xs">
                  <DollarSign className="w-5 h-5" />
                </div>
                <span className="text-[9px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                  Incasso Giorno
                </span>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
                  €{todayRevenue.toFixed(2)}
                </p>
                <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                  Incasso Oggi (Check-in)
                </p>
              </div>
            </div>

            {/* Card 2: Bookings Count */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
              <div className="flex justify-between items-start mb-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-700 shadow-2xs">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <span className="text-[9px] font-bold text-amber-800 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider tabular-nums">
                  {apptStatsText.today} oggi
                </span>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
                  {apptStatsText.all}
                </p>
                <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                  Appuntamenti Totali
                </p>
              </div>
            </div>
          </>
        )}

        {/* Card 3: Salons Count */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700 shadow-2xs">
              <Store className="w-5 h-5" />
            </div>
            <span className="text-[9px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
              Filiali
            </span>
          </div>
          <div>
            <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
              {salons.length}
            </p>
            <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
              Sedi Attive
            </p>
          </div>
        </div>

        {/* Card 4: Top Earner Staff (Owner) vs Total Customers (Receptionist) */}
        {userRole === "receptionist" ? (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
            <div className="flex justify-between items-start mb-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200/80 flex items-center justify-center text-indigo-700 shadow-2xs">
                <Users className="w-5 h-5" />
              </div>
              <span className="text-[9px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Anagrafiche
              </span>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight tabular-nums">
                {customers.length}
              </p>
              <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                Clienti in Rubrica
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-4.5 sm:p-5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between">
            <div className="flex justify-between items-start mb-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200/80 flex items-center justify-center text-indigo-700 shadow-2xs">
                <Award className="w-5 h-5" />
              </div>
              <span className="text-[9px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Performance
              </span>
            </div>
            <div>
              <p className="text-base sm:text-lg font-bold text-[#1a2035] truncate leading-tight tracking-tight">
                {topStaffOggi}
              </p>
              <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                Top Staff di Oggi
              </p>
            </div>
          </div>
        )}

      </div>

      {/* Actionable Online Booking Pending / Homonym Alert Banner */}
      {canCheckOnlineSummary &&
        (onlineSummary.pendingApprovalCount > 0 || onlineSummary.unresolvedHomonymCount > 0) && (
          <div className="bg-amber-50/90 border border-amber-200 rounded-3xl px-4 sm:px-5 py-3.5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Globe className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-amber-950 leading-snug">
                  Prenotazioni Online da gestire
                </p>
                <p className="text-[11px] sm:text-xs text-amber-800/90 font-medium mt-0.5 leading-relaxed">
                  {onlineSummary.pendingApprovalCount > 0 && (
                    <span>
                      <strong>{onlineSummary.pendingApprovalCount}</strong>{" "}
                      {onlineSummary.pendingApprovalCount === 1
                        ? "richiesta in attesa di conferma"
                        : "richieste in attesa di conferma"}
                    </span>
                  )}
                  {onlineSummary.pendingApprovalCount > 0 && onlineSummary.unresolvedHomonymCount > 0 && " • "}
                  {onlineSummary.unresolvedHomonymCount > 0 && (
                    <span>
                      <strong>{onlineSummary.unresolvedHomonymCount}</strong>{" "}
                      {onlineSummary.unresolvedHomonymCount === 1
                        ? "possibile omonimo da verificare"
                        : "possibili omonimi da verificare"}
                    </span>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCurrentTab("online_bookings")}
              className="inline-flex items-center justify-center gap-1.5 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-bold text-xs px-4 py-2.5 rounded-2xl transition-all shadow-2xs cursor-pointer shrink-0"
            >
              <span>Gestisci Richieste</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

      {/* Main Dual-Panel Grid layout with moderate fixed height (390px) and internal scroll */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        
        {/* Left Card: Timeline Prossimi Appuntamenti (col-span-7) */}
        <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-3xl shadow-2xs flex flex-col max-h-[390px] lg:h-[390px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 shrink-0">
            <div className="flex items-center gap-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2 py-0.5 rounded-full">
                    Timeline
                  </span>
                  <span className="text-[10px] font-semibold text-slate-400">
                    ({incomingAppointments.length} in vista)
                  </span>
                </div>
                <h3 className="text-base font-bold text-[#1a2035] mt-0.5 tracking-tight">
                  Prossimi Appuntamenti in Agenda
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Mini Segmented Filter */}
              <div className="bg-slate-100 p-0.5 rounded-xl flex items-center text-[10px] font-bold border border-slate-200/70">
                <button
                  type="button"
                  onClick={() => setTimelineFilter("upcoming")}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    timelineFilter === "upcoming"
                      ? "bg-white text-[#1a3a8f] shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Prossimi
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter("today")}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    timelineFilter === "today"
                      ? "bg-white text-[#1a3a8f] shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Oggi
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineFilter("all")}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    timelineFilter === "all"
                      ? "bg-white text-[#1a3a8f] shadow-2xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Tutti
                </button>
              </div>

              <button 
                onClick={() => setCurrentTab("appointments")}
                className="bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#1a3a8f] border border-[#1a3a8f]/15 px-3 py-1.5 rounded-xl text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <span className="hidden sm:inline">Vedi Tutti</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Scrollable Compact Rows */}
          <div className="flex-1 overflow-y-auto custom-sidebar-scroll divide-y divide-slate-100">
            {incomingAppointments.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200/80 flex items-center justify-center mb-2.5">
                  <CalendarIcon className="w-5 h-5 text-slate-400" />
                </div>
                <p className="text-xs font-bold text-[#1a2035]">Nessuna prenotazione trovata per questo filtro</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Cambia filtro in alto o aggiungi un appuntamento in Agenda.</p>
              </div>
            ) : (
              incomingAppointments.map((appt) => (
                <div
                  key={appt.id}
                  onClick={() => setCurrentTab("appointments")}
                  className="px-4 sm:px-5 py-3 hover:bg-slate-50/90 transition-colors flex items-center justify-between gap-3 cursor-pointer group"
                >
                  {/* Left: Time + Date Badge */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-14 py-1.5 px-2 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 text-center shrink-0">
                      <span className="block text-xs font-bold font-mono text-[#1a3a8f] leading-none">
                        {appt.time || "--:--"}
                      </span>
                      <span className="block text-[9px] font-bold uppercase text-slate-500 mt-1 leading-none">
                        {formatShortDate(appt.date)}
                      </span>
                    </div>

                    {/* Center: Customer + Service & Salon on a clean compact line */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-xs sm:text-sm font-bold text-[#1a2035] group-hover:text-[#1a3a8f] transition-colors truncate">
                          {appt.customerName}
                        </p>
                        <span className="hidden md:inline-block text-[10px] font-mono text-slate-400 shrink-0">
                          {customerPhoneMap[appt.customerId] || ""}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                        <span className="font-semibold text-slate-700 truncate">{appt.serviceName}</span>
                        <span className="text-slate-300">•</span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#1a3a8f] bg-slate-100 px-2 py-0.2 rounded-md shrink-0">
                          {salonsMap[appt.salonId] || "Sede"}
                        </span>
                        {appt.duration ? (
                          <>
                            <span className="text-slate-300 hidden sm:inline">•</span>
                            <span className="text-[10px] text-slate-400 hidden sm:inline shrink-0">{appt.duration}m</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Right: Compact Status Badge */}
                  <span className={`inline-flex items-center border text-[9.5px] font-bold uppercase px-2.5 py-1 rounded-full shrink-0 ${getStatusStyle(appt.status)}`}>
                    {getStatusLabelText(appt.status)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Card: Rendimento Sedi with fixed height on desktop (390px) and auto height on mobile (col-span-5) */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-3xl shadow-2xs flex flex-col max-h-[390px] lg:h-[390px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60 shrink-0">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2 py-0.5 rounded-full">
                  Metriche Sedi
                </span>
                <span className="text-[10px] font-semibold text-slate-400">
                  ({salonsSummary.length} {salonsSummary.length === 1 ? "sede" : "sedi"})
                </span>
              </div>
              <h3 className="text-base font-bold text-[#1a2035] mt-0.5 tracking-tight">
                {userRole === "receptionist" ? "Attività Sedi" : "Rendimento Sedi"}
              </h3>
            </div>
          </div>

          {/* Scrollable Salons List */}
          <div className="flex-1 overflow-y-auto custom-sidebar-scroll p-4 space-y-2.5">
            {salonsSummary.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center p-6 text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                Nessuna sede configurata per l'analisi.
              </div>
            ) : (
              salonsSummary.map((salon, idx) => (
                <div key={salon.id} className="bg-slate-50/80 border border-slate-200/60 rounded-2xl px-3.5 py-2.5 space-y-1.5">
                  <div className="flex justify-between items-center text-xs font-bold text-[#1a2035]">
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <span className={`w-5 h-5 rounded-lg flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                        idx === 0 && (salon.completedRevenue > 0 || salon.apptsCount > 0)
                          ? "bg-amber-100 text-amber-800 border border-amber-200"
                          : "bg-white text-slate-500 border border-slate-200/80"
                      }`}>
                        {idx + 1}
                      </span>
                      <span className="truncate">{salon.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-semibold text-slate-400">
                        {salon.apptsCount} pren.
                      </span>
                      {userRole !== "receptionist" && (
                        <span className="font-mono font-bold text-[#1a2035] bg-white border border-slate-200/80 px-2 py-0.5 rounded-full text-[11px] shadow-2xs">
                          €{salon.completedRevenue.toFixed(0)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 bg-slate-200/70 rounded-full overflow-hidden">
                    <div 
                      className={`h-full rounded-full transition-all duration-500 ${getProgressBarWidthClass(
                        userRole === "receptionist" ? salon.apptsCount : salon.completedRevenue,
                        maxSalonValue
                      )}`}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Compact Pinned Insight Callout Footer */}
          <div className="px-4 py-2.5 bg-[#eef2ff]/60 border-t border-[#1a3a8f]/10 shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-sm shrink-0">💡</span>
              <p className="text-[11px] text-[#1a2035] font-medium leading-snug line-clamp-2">
                {userRole === "receptionist" ? (
                  <>
                    Sede più attiva: <span className="font-bold text-[#1a3a8f]">{topSalon?.name || "—"}</span> ({topSalon?.apptsCount || 0} appuntamenti).
                  </>
                ) : topSalon && topSalon.completedRevenue > 0 ? (
                  <>
                    Top performance: <span className="font-bold text-[#1a3a8f]">{topSalon.name}</span> guida con <span className="font-bold">€{topSalon.completedRevenue.toFixed(0)}</span> di incasso.
                  </>
                ) : (
                  <>
                    Completa i trattamenti in <span className="font-bold text-[#1a3a8f]">Agenda</span> per aggiornare gli incassi in tempo reale.
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

      </div>

      {/* Free Plan Display Ad Slot (hidden on Pro, Elite AI, and VIP) */}
      <DisplayAdSlot onUpgradeClick={() => setCurrentTab("account_info")} />

    </div>
  );
}
