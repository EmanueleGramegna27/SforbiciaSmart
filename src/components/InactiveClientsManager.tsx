import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "../context/BusinessContext";
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  setDoc
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { Appointment, Customer, WinbackPromo } from "../types";
import {
  Clock,
  Sparkles,
  Send,
  Search,
  Store,
  UserX,
  Timer,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Percent,
  Coins,
  Gift,
  X,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  Sliders,
  Phone,
  History,
  MessageCircle,
  ExternalLink,
  Lock
} from "lucide-react";

const THRESHOLD_PRESETS = [15, 30, 45, 60, 90, 120];

const DURATION_PRESETS = [
  { label: "24 Ore", value: 24, unit: "hours" as const },
  { label: "48 Ore", value: 48, unit: "hours" as const },
  { label: "3 Giorni", value: 72, unit: "hours" as const },
  { label: "7 Giorni", value: 168, unit: "hours" as const },
  { label: "14 Giorni", value: 336, unit: "hours" as const },
];

function formatPhoneForWhatsApp(rawPhone: string): string {
  const cleaned = (rawPhone || "").replace(/[^0-9+]/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("+")) {
    return cleaned.substring(1).replace(/[^0-9]/g, "");
  }
  if (cleaned.startsWith("00")) {
    return cleaned.substring(2).replace(/[^0-9]/g, "");
  }
  const digits = cleaned.replace(/[^0-9]/g, "");
  if (digits.startsWith("39") && digits.length >= 11) {
    return digits;
  }
  return "39" + digits;
}

function formatRemainingTime(expiresAtIso: string, nowMs: number): { expired: boolean; label: string } {
  const expMs = new Date(expiresAtIso).getTime();
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) {
    return { expired: true, label: "Scaduta" };
  }
  const totalMinutes = Math.floor(diffMs / (1000 * 60));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return { expired: false, label: `${days}g ${hours}h rimasti` };
  }
  if (hours > 0) {
    return { expired: false, label: `${hours}h ${minutes}m rimasti` };
  }
  return { expired: false, label: `${ Math.max(1, minutes) } min rimasti` };
}

interface EnrichedInactiveCustomer {
  customer: Customer;
  salonName: string;
  lastVisitDate: string | null;
  lastServiceName: string | null;
  lastPrice: number;
  totalVisits: number;
  totalSpent: number;
  daysInactive: number;
  neverVisited: boolean;
  hasFutureBooking: boolean;
  futureBookingDate: string | null;
  latestPromo: WinbackPromo | null;
  isRecovered: boolean;
}

export default function InactiveClientsManager() {
  const { salons, services, customers, ownerId, businessSettings, userRole, userSalonIds } = useBusiness();

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [promos, setPromos] = useState<WinbackPromo[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  // Live clock tick every 30s to keep countdown timers and expiration states fresh
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // User-defined inactivity threshold in days
  const [thresholdDays, setThresholdDays] = useState<number>(() => {
    if (businessSettings?.inactivityDaysThreshold && businessSettings.inactivityDaysThreshold > 0) {
      return businessSettings.inactivityDaysThreshold;
    }
    const saved = localStorage.getItem("sforbicia_inactivity_days");
    return saved ? Math.max(1, parseInt(saved, 10) || 60) : 60;
  });
  const [customDaysInput, setCustomDaysInput] = useState<string>(String(thresholdDays));
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [thresholdSavedToast, setThresholdSavedToast] = useState(false);

  // Sync threshold when businessSettings loads
  useEffect(() => {
    if (businessSettings?.inactivityDaysThreshold && businessSettings.inactivityDaysThreshold > 0) {
      setThresholdDays(businessSettings.inactivityDaysThreshold);
      setCustomDaysInput(String(businessSettings.inactivityDaysThreshold));
    }
  }, [businessSettings?.inactivityDaysThreshold]);

  // Filters
  const [selectedSalonId, setSelectedSalonId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [includeNeverVisited, setIncludeNeverVisited] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<"all_inactive" | "no_promo" | "active_promo" | "recovered">("all_inactive");

  // Modal state for creating a limited-time promotion
  const [promoModalTarget, setPromoModalTarget] = useState<EnrichedInactiveCustomer | null>(null);
  const [offerType, setOfferType] = useState<"percentage" | "fixed" | "free_service">("percentage");
  const [offerValue, setOfferValue] = useState<string>("20");
  const [selectedFreeService, setSelectedFreeService] = useState<string>("Piega o Trattamento Ristrutturante");
  const [durationUnit, setDurationUnit] = useState<"hours" | "days">("hours");
  const [durationAmount, setDurationAmount] = useState<string>("48");
  const [promoCode, setPromoCode] = useState<string>("");
  const [messageText, setMessageText] = useState<string>("");
  const [isMessageCustomEdited, setIsMessageCustomEdited] = useState<boolean>(false);
  const [savingPromo, setSavingPromo] = useState<boolean>(false);
  const [copiedMessage, setCopiedMessage] = useState<boolean>(false);

  // Subscribe to appointments & winback_promos in real-time (filtered by userSalonIds for receptionist)
  useEffect(() => {
    if (!ownerId) {
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    const allowedSalonIds = userSalonIds || [];

    const qApps = query(collection(db, "appointments"), where("ownerId", "==", ownerId));
    const unsubApps = onSnapshot(
      qApps,
      (snap) => {
        let list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Appointment));
        if (userRole === "receptionist") {
          list = list.filter((a) => allowedSalonIds.includes(a.salonId));
        }
        setAppointments(list);
        setLoadingData(false);
      },
      (err) => {
        console.error("Error listening to appointments in InactiveClientsManager:", err);
        handleFirestoreError(err, OperationType.LIST, "appointments");
        setLoadingData(false);
      }
    );

    const qPromos = query(collection(db, "winback_promos"), where("ownerId", "==", ownerId));
    const unsubPromos = onSnapshot(
      qPromos,
      (snap) => {
        let list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WinbackPromo));
        if (userRole === "receptionist") {
          list = list.filter((p) => !p.salonId || allowedSalonIds.includes(p.salonId));
        }
        list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
        setPromos(list);
      },
      (err) => {
        console.error("Error listening to winback_promos:", err);
      }
    );

    return () => {
      unsubApps();
      unsubPromos();
    };
  }, [ownerId, userRole, userSalonIds]);

  const salonsMap = useMemo(() => {
    const map: Record<string, string> = {};
    salons.forEach((s) => {
      map[s.id] = s.name;
    });
    return map;
  }, [salons]);

  // Save new threshold in days
  const applyThresholdDays = async (newDays: number) => {
    const validDays = Math.max(1, Math.min(3650, Math.round(newDays)));
    setThresholdDays(validDays);
    setCustomDaysInput(String(validDays));
    localStorage.setItem("sforbicia_inactivity_days", String(validDays));

    if (!ownerId || userRole !== "owner") {
      setThresholdSavedToast(true);
      setTimeout(() => setThresholdSavedToast(false), 2200);
      return;
    }

    setSavingThreshold(true);
    try {
      await setDoc(
        doc(db, "business_settings", ownerId),
        {
          ownerId,
          partitaIvaPrincipale: businessSettings?.partitaIvaPrincipale || "",
          sedeLegale: businessSettings?.sedeLegale || "",
          inactivityDaysThreshold: validDays,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setThresholdSavedToast(true);
      setTimeout(() => setThresholdSavedToast(false), 2200);
    } catch (err) {
      console.error("Could not persist inactivity threshold:", err);
    } finally {
      setSavingThreshold(false);
    }
  };

  // Compute enriched customer inactivity records in real time
  const allEnrichedCustomers = useMemo<EnrichedInactiveCustomer[]>(() => {
    const todayIso = new Date(nowMs).toISOString().split("T")[0];

    // Map promos by customerId (most recent first)
    const promosByCustomer = new Map<string, WinbackPromo>();
    promos.forEach((p) => {
      if (!promosByCustomer.has(p.customerId)) {
        promosByCustomer.set(p.customerId, p);
      }
    });

    // Group non-cancelled appointments by customer
    const appsByCustomer = new Map<string, Appointment[]>();
    appointments.forEach((app) => {
      if (app.status === "cancelled") return;
      if (app.customerId) {
        const arr = appsByCustomer.get(app.customerId) || [];
        arr.push(app);
        appsByCustomer.set(app.customerId, arr);
      }
    });

    return customers.map((cust) => {
      const custApps = appsByCustomer.get(cust.id) || [];
      const pastApps: Appointment[] = [];
      const futureApps: Appointment[] = [];

      custApps.forEach((a) => {
        if (a.date > todayIso) {
          futureApps.push(a);
        } else {
          pastApps.push(a);
        }
      });

      pastApps.sort((a, b) => b.date.localeCompare(a.date));
      futureApps.sort((a, b) => a.date.localeCompare(b.date));

      const lastApp = pastApps[0] || null;
      const nextApp = futureApps[0] || null;
      const totalVisits = pastApps.length;
      const totalSpent = pastApps.reduce((acc, item) => acc + (Number(item.price) || 0), 0);

      let daysInactive = 0;
      let neverVisited = false;

      if (lastApp && lastApp.date) {
        const lastDateMs = new Date(lastApp.date + "T12:00:00").getTime();
        daysInactive = Math.max(0, Math.floor((nowMs - lastDateMs) / (1000 * 60 * 60 * 24)));
      } else {
        neverVisited = true;
        if (cust.createdAt && typeof cust.createdAt === "string") {
          const createdMs = new Date(cust.createdAt).getTime();
          if (!isNaN(createdMs)) {
            daysInactive = Math.max(thresholdDays, Math.floor((nowMs - createdMs) / (1000 * 60 * 60 * 24)));
          } else {
            daysInactive = thresholdDays;
          }
        } else {
          daysInactive = thresholdDays;
        }
      }

      const latestPromo = promosByCustomer.get(cust.id) || null;

      // Determine if customer was recovered after receiving a promo
      let isRecovered = false;
      if (latestPromo) {
        if (latestPromo.status === "redeemed") {
          isRecovered = true;
        } else if (nextApp) {
          isRecovered = true;
        } else if (lastApp && latestPromo.createdAt) {
          const promoDateIso = latestPromo.createdAt.split("T")[0];
          if (lastApp.date >= promoDateIso) {
            isRecovered = true;
          }
        }
      }

      return {
        customer: cust,
        salonName: salonsMap[cust.salonId] || salons[0]?.name || "Sede Principale",
        lastVisitDate: lastApp ? lastApp.date : null,
        lastServiceName: lastApp ? lastApp.serviceName : null,
        lastPrice: lastApp ? Number(lastApp.price) || 0 : 0,
        totalVisits,
        totalSpent,
        daysInactive,
        neverVisited,
        hasFutureBooking: !!nextApp,
        futureBookingDate: nextApp ? nextApp.date : null,
        latestPromo,
        isRecovered,
      };
    });
  }, [customers, appointments, promos, salonsMap, salons, nowMs, thresholdDays]);

  // Filter inactive and recovered lists
  const { inactiveList, kpiStats } = useMemo(() => {
    let totalInactiveCount = 0;
    let activePromosCount = 0;
    let recoveredCount = 0;

    const baseMatchingSalon = allEnrichedCustomers.filter((item) => {
      if (selectedSalonId !== "all" && item.customer.salonId !== selectedSalonId) {
        return false;
      }
      return true;
    });

    baseMatchingSalon.forEach((item) => {
      if (item.isRecovered) {
        recoveredCount++;
      }
      if (item.latestPromo && item.latestPromo.status === "active") {
        const rem = formatRemainingTime(item.latestPromo.expiresAt, nowMs);
        if (!rem.expired && !item.isRecovered) {
          activePromosCount++;
        }
      }
      const qualifiesAsInactive =
        !item.hasFutureBooking &&
        (item.neverVisited ? includeNeverVisited : item.daysInactive >= thresholdDays);
      if (qualifiesAsInactive) {
        totalInactiveCount++;
      }
    });

    const filtered = baseMatchingSalon.filter((item) => {
      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = item.customer.name.toLowerCase().includes(q);
        const matchPhone = (item.customer.phone || "").toLowerCase().includes(q);
        const matchService = (item.lastServiceName || "").toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchService) return false;
      }

      if (statusFilter === "recovered") {
        return item.isRecovered;
      }

      const qualifiesAsInactive =
        !item.hasFutureBooking &&
        (item.neverVisited ? includeNeverVisited : item.daysInactive >= thresholdDays);

      if (!qualifiesAsInactive) return false;

      if (statusFilter === "active_promo") {
        if (!item.latestPromo || item.latestPromo.status !== "active") return false;
        return !formatRemainingTime(item.latestPromo.expiresAt, nowMs).expired;
      }

      if (statusFilter === "no_promo") {
        if (!item.latestPromo) return true;
        const rem = formatRemainingTime(item.latestPromo.expiresAt, nowMs);
        return rem.expired || item.latestPromo.status !== "active";
      }

      return true;
    });

    // Sort by daysInactive descending (most urgent/long-absent first)
    filtered.sort((a, b) => {
      if (a.neverVisited !== b.neverVisited) {
        return a.neverVisited ? 1 : -1;
      }
      return b.daysInactive - a.daysInactive;
    });

    return {
      inactiveList: filtered,
      kpiStats: {
        totalInactiveCount,
        activePromosCount,
        recoveredCount,
      },
    };
  }, [allEnrichedCustomers, selectedSalonId, searchQuery, includeNeverVisited, thresholdDays, statusFilter, nowMs]);

  // Calculate current modal duration in hours and expiration timestamp
  const computedModalDurationHours = useMemo(() => {
    const num = Math.max(1, parseInt(durationAmount, 10) || 24);
    return durationUnit === "days" ? num * 24 : num;
  }, [durationAmount, durationUnit]);

  const computedModalExpiresAt = useMemo(() => {
    const expDate = new Date(Date.now() + computedModalDurationHours * 60 * 60 * 1000);
    return expDate;
  }, [computedModalDurationHours, promoModalTarget]);

  const computedOfferLabel = useMemo(() => {
    if (offerType === "percentage") {
      return `Sconto del ${offerValue || "20"}%`;
    }
    if (offerType === "fixed") {
      return `Buono Sconto di €${offerValue || "10"}`;
    }
    return `Omaggio: ${selectedFreeService || "Trattamento dedicato"}`;
  }, [offerType, offerValue, selectedFreeService]);

  // Auto-generate WhatsApp message when modal parameters change (unless manually edited)
  useEffect(() => {
    if (!promoModalTarget || isMessageCustomEdited) return;

    const firstName = promoModalTarget.customer.name.split(" ")[0] || promoModalTarget.customer.name;
    const salonName = promoModalTarget.salonName;
    const expFormatted = computedModalExpiresAt.toLocaleDateString("it-IT", {
      weekday: "short",
      day: "2-digit",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });

    const durationText =
      computedModalDurationHours < 48
        ? `solo per le prossime ${computedModalDurationHours} ore`
        : `solo per i prossimi ${Math.round(computedModalDurationHours / 24)} giorni`;

    const absenceIntro = promoModalTarget.neverVisited
      ? `ti aspettiamo in salone da *${salonName}* per farti scoprire i nostri trattamenti!`
      : `è da un po' che non ci vediamo da *${salonName}* e ci farebbe davvero piacere rivederti!`;

    const generated = `Ciao ${firstName}! ✨\nCome stai? ${absenceIntro}\n\nAbbiamo pensato a una promozione speciale a tempo limitato riservata solo a te:\n🎁 *${computedOfferLabel.toUpperCase()}* sul tuo prossimo appuntamento!\n\n⏳ *Attenzione:* la promo è valida ${durationText} (scade *${expFormatted}*).\n🎟️ Codice Promo: *${promoCode}*\n\nRispondi direttamente a questo messaggio per bloccare il tuo orario preferito prima della scadenza! A presto 💇‍♀️`;

    setMessageText(generated);
  }, [
    promoModalTarget,
    offerType,
    offerValue,
    selectedFreeService,
    computedModalDurationHours,
    computedModalExpiresAt,
    promoCode,
    computedOfferLabel,
    isMessageCustomEdited,
  ]);

  const openPromoModal = (item: EnrichedInactiveCustomer) => {
    const cleanFirst = (item.customer.name.split(" ")[0] || "VIP")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6);
    const randomSuffix = Math.floor(10 + Math.random() * 90);
    setPromoModalTarget(item);
    setOfferType("percentage");
    setOfferValue("20");
    setSelectedFreeService(services[0]?.name || "Trattamento Ristrutturante");
    setDurationUnit("hours");
    setDurationAmount("48");
    setPromoCode(`PROMO-${cleanFirst}${randomSuffix}`);
    setIsMessageCustomEdited(false);
    setCopiedMessage(false);
  };

  const handleSendWhatsAppPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoModalTarget || !ownerId) return;

    setSavingPromo(true);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + computedModalDurationHours * 60 * 60 * 1000).toISOString();

    const phoneClean = formatPhoneForWhatsApp(promoModalTarget.customer.phone);
    const waUrl = `https://wa.me/${phoneClean}?text=${encodeURIComponent(messageText)}`;

    // Open WhatsApp link synchronously during the user click event so browsers/iframes do not block the popup
    const link = document.createElement("a");
    link.href = waUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    try {
      await addDoc(collection(db, "winback_promos"), {
        ownerId,
        customerId: promoModalTarget.customer.id,
        customerName: promoModalTarget.customer.name,
        customerPhone: promoModalTarget.customer.phone || "",
        salonId: promoModalTarget.customer.salonId || salons[0]?.id || "",
        salonName: promoModalTarget.salonName,
        offerType,
        offerValue: offerType === "free_service" ? selectedFreeService : String(offerValue || "20"),
        offerLabel: computedOfferLabel,
        promoCode: promoCode.trim() || "PROMO-VIP",
        durationHours: computedModalDurationHours,
        createdAt: nowIso,
        expiresAt: expiresIso,
        messageText,
        status: "active",
        daysInactiveAtSend: promoModalTarget.daysInactive,
      });

      setPromoModalTarget(null);
    } catch (err) {
      console.error("Error saving winback promo:", err);
      handleFirestoreError(err, OperationType.CREATE, "winback_promos");
    } finally {
      setSavingPromo(false);
    }
  };

  const handleResendExistingPromo = (item: EnrichedInactiveCustomer) => {
    if (!item.latestPromo) return;
    const phoneClean = formatPhoneForWhatsApp(item.customer.phone);
    const waUrl = `https://wa.me/${phoneClean}?text=${encodeURIComponent(item.latestPromo.messageText)}`;
    const link = document.createElement("a");
    link.href = waUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleMarkPromoRedeemed = async (promo: WinbackPromo) => {
    try {
      await updateDoc(doc(db, "winback_promos", promo.id), {
        status: "redeemed",
      });
    } catch (err) {
      console.error("Failed to mark promo as redeemed:", err);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    try {
      await deleteDoc(doc(db, "winback_promos", promoId));
    } catch (err) {
      console.error("Failed to delete promo:", err);
    }
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      {/* 1. KPI Cards Responsive */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 lg:gap-4">
        {/* KPI 1: Clienti Inattivi */}
        <div className="bg-gradient-to-br from-[#1a3a8f] via-[#163380] to-[#0f2259] p-4 sm:p-5 lg:p-6 rounded-3xl text-white shadow-sm shadow-[#1a3a8f]/20 relative overflow-hidden flex flex-col justify-between min-w-0">
          <div className="absolute right-0 bottom-0 translate-x-3 translate-y-3 opacity-15 pointer-events-none">
            <UserX className="w-24 h-24 lg:w-28 lg:h-28 stroke-[1.2]" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] lg:text-[11px] uppercase font-bold tracking-wider text-blue-200/90 block truncate">
              Clienti Inattivi (&ge; {thresholdDays} gg)
            </span>
            <h3 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight mt-1.5">
              {kpiStats.totalInactiveCount}
            </h3>
          </div>
          <p className="text-[11px] lg:text-xs text-blue-200/85 mt-3 font-medium flex items-center gap-1.5 truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0 animate-pulse" />
            <span className="truncate">Monitoraggio in continuo aggiornamento</span>
          </p>
        </div>

        {/* KPI 2: Promo a Tempo Attive */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 lg:p-6 shadow-2xs flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-[10px] lg:text-[11px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              Promo Flash Attive
            </span>
            <div className="text-2xl lg:text-3xl font-bold text-[#1a2035] tracking-tight">
              {kpiStats.activePromosCount}
            </div>
            <p className="text-[11px] lg:text-xs text-slate-500 truncate">
              Con countdown di scadenza in corso
            </p>
          </div>
          <div className="w-11 h-11 lg:w-13 lg:h-13 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 border border-amber-200/60">
            <Timer className="w-5 h-5 lg:w-6 lg:h-6" />
          </div>
        </div>

        {/* KPI 3: Clienti Recuperati */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 lg:p-6 shadow-2xs flex items-center justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <span className="text-[10px] lg:text-[11px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              Clienti Recuperati
            </span>
            <div className="text-2xl lg:text-3xl font-bold text-emerald-600 tracking-tight">
              {kpiStats.recoveredCount}
            </div>
            <p className="text-[11px] lg:text-xs text-slate-500 truncate">
              Tornati in salone o promo riscattate
            </p>
          </div>
          <div className="w-11 h-11 lg:w-13 lg:h-13 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 border border-emerald-200/60">
            <CheckCircle2 className="w-5 h-5 lg:w-6 lg:h-6" />
          </div>
        </div>
      </div>

      {/* 2. Pannello Configurazione Soglia di Inattività & Filtri */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#1a3a8f] shrink-0" />
              <h3 className="text-sm font-bold text-[#1a2035] tracking-tight">
                Configura Soglia di Inattività Clienti
              </h3>
              {thresholdSavedToast && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
                  <Check className="w-3 h-3" /> Salvato
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Scegli dopo quanti giorni dall'ultimo appuntamento un cliente deve essere considerato inattivo.
            </p>
          </div>

          {/* Preset Giorni + Input Personalizzato (Solo Titolare) */}
          {userRole === "owner" ? (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
              {/* Scrollable Pill Presets on Mobile */}
              <div className="flex items-center gap-1.5 p-1 bg-slate-100/80 rounded-2xl border border-slate-200/60 overflow-x-auto no-scrollbar max-w-full">
                {THRESHOLD_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyThresholdDays(preset)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                      thresholdDays === preset
                        ? "bg-[#1a3a8f] text-white shadow-2xs font-bold"
                        : "text-slate-600 hover:text-[#1a2035]"
                    }`}
                  >
                    {preset} gg
                  </button>
                ))}
              </div>

              {/* Custom Days Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(customDaysInput, 10);
                  if (!isNaN(parsed) && parsed > 0) {
                    applyThresholdDays(parsed);
                  }
                }}
                className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/80 rounded-2xl px-3 py-1 shrink-0"
              >
                <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  Giorni:
                </span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value)}
                  className="w-14 bg-white border border-slate-200 rounded-xl px-2 py-1 text-xs font-bold text-[#1a2035] text-center outline-none focus:border-[#1a3a8f]"
                />
                <button
                  type="submit"
                  disabled={savingThreshold}
                  className="px-2.5 py-1 rounded-xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-[11px] font-bold transition cursor-pointer"
                >
                  Applica
                </button>
              </form>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200/80 rounded-2xl px-4 py-2 text-xs font-semibold text-slate-600 shrink-0">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Soglia impostata dal Titolare: <strong className="text-[#1a2035]">{thresholdDays} giorni</strong>
              </span>
            </div>
          )}
        </div>

        {/* Barra Ricerca, Filtro Sede e Filtro Stato Promo */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Cerca cliente inattivo per nome, telefono o ultimo trattamento..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50/80 hover:bg-slate-100/70 focus:bg-white text-xs pl-10 pr-8 py-2.5 rounded-2xl border border-slate-200/80 focus:border-[#1a3a8f] outline-none text-[#1a2035] font-medium transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Toggle "Includi Mai Venuti" */}
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none bg-slate-50 px-3.5 py-2 rounded-2xl border border-slate-200/70 shrink-0">
            <input
              type="checkbox"
              checked={includeNeverVisited}
              onChange={(e) => setIncludeNeverVisited(e.target.checked)}
              className="rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
            />
            <span>Includi clienti senza appuntamenti</span>
          </label>
        </div>

        {/* Filtri Rapidi Stato & Sede (Scrollabili su Mobile/Tablet) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
          {/* Status Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar w-full sm:w-auto pb-0.5 sm:pb-0">
            <button
              type="button"
              onClick={() => setStatusFilter("all_inactive")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 border ${
                statusFilter === "all_inactive"
                  ? "bg-[#eef2ff] text-[#1a3a8f] border-[#1a3a8f]/25 font-bold"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Tutti gli Inattivi ({kpiStats.totalInactiveCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("no_promo")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 border ${
                statusFilter === "no_promo"
                  ? "bg-[#eef2ff] text-[#1a3a8f] border-[#1a3a8f]/25 font-bold"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Da Contattare
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("active_promo")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 border ${
                statusFilter === "active_promo"
                  ? "bg-amber-50 text-amber-800 border-amber-300 font-bold"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Promo in Corso ({kpiStats.activePromosCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("recovered")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 border ${
                statusFilter === "recovered"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-300 font-bold"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Recuperati ({kpiStats.recoveredCount})
            </button>
          </div>

          {/* Salon Filter Select */}
          {salons.length > 1 && (
            <div className="flex items-center gap-2 shrink-0">
              <Store className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedSalonId}
                onChange={(e) => setSelectedSalonId(e.target.value)}
                className="bg-slate-50 border border-slate-200/80 text-xs font-semibold text-[#1a2035] rounded-xl px-3 py-1.5 outline-none focus:border-[#1a3a8f] cursor-pointer"
              >
                <option value="all">Tutte le sedi ({salons.length})</option>
                {salons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* 3. Lista Clienti Inattivi (Tabella compatta su Tablet/PC + Card su Smartphone) */}
      {loadingData ? (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-12 text-center space-y-2">
          <RefreshCw className="w-6 h-6 animate-spin text-[#1a3a8f] mx-auto" />
          <p className="text-xs font-medium text-slate-500">
            Analisi in tempo reale dello storico appuntamenti...
          </p>
        </div>
      ) : inactiveList.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-10 text-center max-w-lg mx-auto shadow-2xs space-y-3">
          <div className="w-13 h-13 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto border border-emerald-200/60">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h4 className="text-base font-bold text-[#1a2035]">
            {statusFilter === "recovered"
              ? "Nessun cliente recuperato in questo filtro"
              : `Nessun cliente inattivo oltre i ${thresholdDays} giorni!`}
          </h4>
          <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
            {statusFilter === "recovered"
              ? "Quando un cliente a cui hai inviato una promo fissa un nuovo appuntamento, apparirà automaticamente qui."
              : "Tutti i tuoi clienti sono venuti di recente oppure hanno già un appuntamento futuro fissato in agenda. Puoi abbassare la soglia di giorni in alto per verificare periodi più brevi."}
          </p>
        </div>
      ) : (
        <>
          {/* VISTA DESKTOP & TABLET (md:block) */}
          <div className="hidden md:block bg-white rounded-3xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto overflow-y-auto max-h-[460px] custom-sidebar-scroll">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(241,245,249,1)]">
                  <tr className="border-b border-slate-100 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3.5 px-3.5 lg:px-5">Cliente & Sede</th>
                    <th className="py-3.5 px-3 lg:px-4">Assenza & Ultima Visita</th>
                    <th className="py-3.5 px-3 lg:px-4">Stato Promo a Tempo</th>
                    <th className="py-3.5 px-3.5 lg:px-5 text-right">Azione WhatsApp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {inactiveList.map((item) => {
                    const promo = item.latestPromo;
                    const rem = promo ? formatRemainingTime(promo.expiresAt, nowMs) : null;
                    const hasActivePromo = promo && promo.status === "active" && rem && !rem.expired && !item.isRecovered;

                    return (
                      <tr
                        key={item.customer.id}
                        className="hover:bg-slate-50/70 transition-colors group"
                      >
                        {/* Col 1: Cliente & Sede */}
                        <td className="py-3.5 px-3.5 lg:px-5 align-middle max-w-[220px] lg:max-w-[260px]">
                          <div className="font-bold text-[#1a2035] truncate">
                            {item.customer.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1 font-medium truncate">
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                              {item.customer.phone || "N/D"}
                            </span>
                            <span>•</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-semibold text-[10px] truncate max-w-[130px]">
                              {item.salonName}
                            </span>
                          </div>
                        </td>

                        {/* Col 2: Assenza & Storico */}
                        <td className="py-3.5 px-3 lg:px-4 align-middle">
                          <div className="flex items-center gap-2 flex-wrap">
                            {item.neverVisited ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px] border border-slate-200">
                                <Clock className="w-3 h-3 text-slate-500" />
                                Mai venuto in salone
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] border ${
                                  item.daysInactive >= thresholdDays * 1.5
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : "bg-amber-50 text-amber-800 border-amber-200"
                                }`}
                              >
                                <Clock className="w-3 h-3 shrink-0" />
                                Assente da {item.daysInactive} gg
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1 truncate max-w-[230px]">
                            {item.lastVisitDate ? (
                              <>
                                Ultima: <strong>{new Date(item.lastVisitDate + "T12:00:00").toLocaleDateString("it-IT")}</strong>
                                {item.lastServiceName ? ` • ${item.lastServiceName}` : ""}
                              </>
                            ) : (
                              "Nessun trattamento registrato"
                            )}
                          </div>
                        </td>

                        {/* Col 3: Stato Promo a Tempo */}
                        <td className="py-3.5 px-3 lg:px-4 align-middle">
                          {item.isRecovered ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                Cliente Recuperato!
                              </span>
                              {item.futureBookingDate && (
                                <div className="text-[10px] text-emerald-700 font-semibold">
                                  Prenotato per il {new Date(item.futureBookingDate + "T12:00:00").toLocaleDateString("it-IT")}
                                </div>
                              )}
                            </div>
                          ) : hasActivePromo && promo && rem ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                  <Timer className="w-3 h-3 shrink-0 animate-spin" />
                                  {promo.offerLabel}
                                </span>
                                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200 whitespace-nowrap">
                                  ⏳ {rem.label}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[10px] text-slate-400">
                                <span>Cod: <strong className="text-slate-600">{promo.promoCode}</strong></span>
                                <button
                                  type="button"
                                  onClick={() => handleMarkPromoRedeemed(promo)}
                                  className="text-emerald-600 hover:underline font-semibold cursor-pointer"
                                  title="Segna come riscattata in salone"
                                >
                                  ✓ Segna Riscattata
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePromo(promo.id)}
                                  className="text-rose-500 hover:underline font-semibold cursor-pointer"
                                  title="Annulla promo"
                                >
                                  Elimina
                                </button>
                              </div>
                            </div>
                          ) : promo ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-xl bg-slate-100 text-slate-500 font-semibold text-[11px]">
                                Promo Scaduta ({promo.offerLabel})
                              </span>
                              <div className="text-[10px] text-slate-400">
                                Scaduta il {new Date(promo.expiresAt).toLocaleDateString("it-IT")}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              Nessuna promo attiva
                            </span>
                          )}
                        </td>

                        {/* Col 4: Azione WhatsApp */}
                        <td className="py-3.5 px-3.5 lg:px-5 align-middle text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {hasActivePromo && (
                              <button
                                type="button"
                                onClick={() => handleResendExistingPromo(item)}
                                className="px-2.5 py-2 rounded-2xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                                title="Rinvia messaggio promo attivo su WhatsApp"
                              >
                                <Send className="w-3.5 h-3.5 shrink-0" />
                                <span className="hidden xl:inline">Rinvia WA</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openPromoModal(item)}
                              className="px-3.5 py-2 rounded-2xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold inline-flex items-center gap-1.5 transition shadow-2xs cursor-pointer whitespace-nowrap"
                            >
                              <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                              <span>{hasActivePromo ? "Nuova Promo" : "Crea Promo WA"}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* VISTA SMARTPHONE (md:hidden) */}
          <div className="md:hidden space-y-3 max-h-[480px] overflow-y-auto custom-sidebar-scroll pr-1">
            {inactiveList.map((item) => {
              const promo = item.latestPromo;
              const rem = promo ? formatRemainingTime(promo.expiresAt, nowMs) : null;
              const hasActivePromo = promo && promo.status === "active" && rem && !rem.expired && !item.isRecovered;

              return (
                <div
                  key={item.customer.id}
                  className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-2xs space-y-3 min-w-0 overflow-hidden"
                >
                  {/* Top Row: Name + Inactivity Badge */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-[#1a2035] truncate">
                        {item.customer.name}
                      </h4>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                        <span className="truncate">{item.customer.phone || "Senza telefono"}</span>
                        <span>•</span>
                        <span className="text-[#1a3a8f] font-semibold truncate max-w-[140px]">
                          {item.salonName}
                        </span>
                      </div>
                    </div>

                    {item.neverVisited ? (
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px] shrink-0 border border-slate-200">
                        Mai venuto
                      </span>
                    ) : (
                      <span
                        className={`px-2.5 py-1 rounded-full font-bold text-[10px] shrink-0 border ${
                          item.daysInactive >= thresholdDays * 1.5
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                        }`}
                      >
                        -{item.daysInactive} gg
                      </span>
                    )}
                  </div>

                  {/* Last Visit Info */}
                  <div className="text-xs text-slate-600 bg-slate-50/80 rounded-2xl p-2.5 border border-slate-100 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {item.lastVisitDate ? (
                        <>
                          Ultima visita: <strong>{new Date(item.lastVisitDate + "T12:00:00").toLocaleDateString("it-IT")}</strong>
                          {item.lastServiceName ? ` (${item.lastServiceName})` : ""}
                        </>
                      ) : (
                        "Nessuno storico appuntamenti"
                      )}
                    </span>
                    {item.totalVisits > 0 && (
                      <span className="text-[11px] font-bold text-slate-500 shrink-0">
                        {item.totalVisits} visite
                      </span>
                    )}
                  </div>

                  {/* Active Promo Status if present */}
                  {hasActivePromo && promo && rem && (
                    <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-900 truncate">
                          🎁 {promo.offerLabel}
                        </span>
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-lg shrink-0">
                          ⏳ {rem.label}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-emerald-800 pt-1">
                        <span>Cod: <strong>{promo.promoCode}</strong></span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleMarkPromoRedeemed(promo)}
                            className="font-bold underline cursor-pointer"
                          >
                            Segna Riscattata
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePromo(promo.id)}
                            className="text-rose-600 font-semibold cursor-pointer"
                          >
                            Elimina
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 pt-1">
                    {hasActivePromo && (
                      <button
                        type="button"
                        onClick={() => handleResendExistingPromo(item)}
                        className="flex-1 py-2.5 px-3 rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5 shrink-0" />
                        <span>Rinvia su WhatsApp</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openPromoModal(item)}
                      className="flex-1 py-2.5 px-3.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>{hasActivePromo ? "Modifica / Nuova Promo" : "Crea Promo a Tempo WA"}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* 4. Modale Creazione Promo a Tempo Limitato + Invio wa.me (Portalizzato su document.body) */}
      {promoModalTarget &&
        createPortal(
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-3 sm:p-4">
            <div
              className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm transition-opacity"
              onClick={() => setPromoModalTarget(null)}
            />

            <div className="relative bg-white border border-slate-100 w-full max-w-xl rounded-3xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[92vh] animate-pageFade">
              {/* Header */}
              <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/80 shrink-0">
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eef2ff] text-[#1a3a8f] text-[10px] font-bold uppercase tracking-wider">
                      <Timer className="w-3 h-3" /> Promo Flash WhatsApp
                    </span>
                    <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                      {promoModalTarget.neverVisited
                        ? "Mai venuto"
                        : `Assente da ${promoModalTarget.daysInactive} gg`}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[#1a2035] tracking-tight mt-1 truncate">
                    Promo per {promoModalTarget.customer.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPromoModalTarget(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body Form */}
              <form
                onSubmit={handleSendWhatsAppPromo}
                className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 text-xs"
              >
                {/* 1. Scelta Tipo di Offerta */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-[#1a2035]">
                    1. Scegli il vantaggio della promozione
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOfferType("percentage");
                        setOfferValue("20");
                        setIsMessageCustomEdited(false);
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        offerType === "percentage"
                          ? "border-[#1a3a8f] bg-[#eef2ff]/70 text-[#1a3a8f] font-bold ring-1 ring-[#1a3a8f]"
                          : "border-slate-200 hover:border-slate-300 text-slate-700 bg-white"
                      }`}
                    >
                      <Percent className="w-4 h-4 mb-1" />
                      <span className="text-xs font-bold block">Sconto %</span>
                      <span className="text-[10px] text-slate-500">Es. -15%, -20%</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setOfferType("fixed");
                        setOfferValue("10");
                        setIsMessageCustomEdited(false);
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        offerType === "fixed"
                          ? "border-[#1a3a8f] bg-[#eef2ff]/70 text-[#1a3a8f] font-bold ring-1 ring-[#1a3a8f]"
                          : "border-slate-200 hover:border-slate-300 text-slate-700 bg-white"
                      }`}
                    >
                      <Coins className="w-4 h-4 mb-1" />
                      <span className="text-xs font-bold block">Buono in €</span>
                      <span className="text-[10px] text-slate-500">Es. -10€, -15€</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setOfferType("free_service");
                        setIsMessageCustomEdited(false);
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        offerType === "free_service"
                          ? "border-[#1a3a8f] bg-[#eef2ff]/70 text-[#1a3a8f] font-bold ring-1 ring-[#1a3a8f]"
                          : "border-slate-200 hover:border-slate-300 text-slate-700 bg-white"
                      }`}
                    >
                      <Gift className="w-4 h-4 mb-1" />
                      <span className="text-xs font-bold block">Omaggio</span>
                      <span className="text-[10px] text-slate-500">Trattamento</span>
                    </button>
                  </div>

                  {/* Valore Offerta */}
                  {offerType === "percentage" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {["10", "15", "20", "25", "30"].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            setOfferValue(val);
                            setIsMessageCustomEdited(false);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                            offerValue === val
                              ? "bg-[#1a3a8f] text-white border-[#1a3a8f]"
                              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          -{val}%
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                        <span className="text-[11px] text-slate-500 font-semibold">Altro %:</span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={offerValue}
                          onChange={(e) => {
                            setOfferValue(e.target.value);
                            setIsMessageCustomEdited(false);
                          }}
                          className="w-14 bg-white border border-slate-200 rounded-lg px-2 py-0.5 text-xs font-bold text-center outline-none focus:border-[#1a3a8f]"
                        />
                      </div>
                    </div>
                  )}

                  {offerType === "fixed" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {["5", "10", "15", "20", "25"].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            setOfferValue(val);
                            setIsMessageCustomEdited(false);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                            offerValue === val
                              ? "bg-[#1a3a8f] text-white border-[#1a3a8f]"
                              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          €{val}
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                        <span className="text-[11px] text-slate-500 font-semibold">Importo €:</span>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={offerValue}
                          onChange={(e) => {
                            setOfferValue(e.target.value);
                            setIsMessageCustomEdited(false);
                          }}
                          className="w-16 bg-white border border-slate-200 rounded-lg px-2 py-0.5 text-xs font-bold text-center outline-none focus:border-[#1a3a8f]"
                        />
                      </div>
                    </div>
                  )}

                  {offerType === "free_service" && (
                    <div className="pt-1 space-y-2">
                      {services.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                          {services.slice(0, 6).map((srv) => (
                            <button
                              key={srv.id}
                              type="button"
                              onClick={() => {
                                setSelectedFreeService(srv.name);
                                setIsMessageCustomEdited(false);
                              }}
                              className={`px-3 py-1 rounded-xl text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer ${
                                selectedFreeService === srv.name
                                  ? "bg-[#1a3a8f] text-white border-[#1a3a8f]"
                                  : "bg-slate-50 text-slate-700 border-slate-200"
                              }`}
                            >
                              {srv.name}
                            </button>
                          ))}
                        </div>
                      )}
                      <input
                        type="text"
                        placeholder="Descrivi l'omaggio (es. Piega o Maschera Ristrutturante in omaggio)"
                        value={selectedFreeService}
                        onChange={(e) => {
                          setSelectedFreeService(e.target.value);
                          setIsMessageCustomEdited(false);
                        }}
                        className="w-full bg-slate-50 border border-slate-200 focus:border-[#1a3a8f] focus:bg-white rounded-2xl px-3.5 py-2 text-xs font-semibold text-[#1a2035] outline-none"
                      />
                    </div>
                  )}
                </div>

                {/* 2. Durata a Tempo Limitato (Scelta dall'utente) */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <label className="block text-xs font-bold text-[#1a2035]">
                    2. Durata di validità della promozione (a tempo limitato)
                  </label>

                  {/* Preset di durata */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    {DURATION_PRESETS.map((p) => {
                      const isSelected =
                        durationUnit === "hours" && parseInt(durationAmount, 10) === p.value;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setDurationUnit("hours");
                            setDurationAmount(String(p.value));
                            setIsMessageCustomEdited(false);
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition ${
                            isSelected
                              ? "bg-amber-500 text-white border-amber-500 font-bold shadow-2xs"
                              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Input personalizzato Tempo + Codice Promo */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200/80 rounded-2xl px-3 py-2">
                      <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                        Durata libera:
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        value={durationAmount}
                        onChange={(e) => {
                          setDurationAmount(e.target.value);
                          setIsMessageCustomEdited(false);
                        }}
                        className="w-16 bg-white border border-slate-200 rounded-xl px-2 py-1 text-xs font-bold text-[#1a2035] text-center outline-none focus:border-[#1a3a8f]"
                      />
                      <select
                        value={durationUnit}
                        onChange={(e) => {
                          setDurationUnit(e.target.value as "hours" | "days");
                          setIsMessageCustomEdited(false);
                        }}
                        className="bg-white border border-slate-200 rounded-xl px-2 py-1 text-xs font-semibold text-[#1a2035] outline-none cursor-pointer"
                      >
                        <option value="hours">Ore</option>
                        <option value="days">Giorni</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200/80 rounded-2xl px-3 py-2">
                      <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                        Codice:
                      </span>
                      <input
                        type="text"
                        value={promoCode}
                        onChange={(e) => {
                          setPromoCode(e.target.value.toUpperCase());
                          setIsMessageCustomEdited(false);
                        }}
                        className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-2.5 py-1 text-xs font-bold text-[#1a3a8f] outline-none focus:border-[#1a3a8f]"
                      />
                    </div>
                  </div>

                  {/* Banner Scadenza Calcolata */}
                  <div className="bg-amber-50/90 border border-amber-200/80 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-[11px] text-amber-900">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Timer className="w-4 h-4 text-amber-600 shrink-0" />
                      Scadenza automatica promozione:
                    </span>
                    <strong className="font-bold">
                      {computedModalExpiresAt.toLocaleDateString("it-IT", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </strong>
                  </div>
                </div>

                {/* 3. Anteprima Messaggio WhatsApp (Modificabile) */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-[#1a2035]">
                      3. Messaggio WhatsApp pronto all'invio
                    </label>
                    <div className="flex items-center gap-2">
                      {isMessageCustomEdited && (
                        <button
                          type="button"
                          onClick={() => setIsMessageCustomEdited(false)}
                          className="text-[11px] font-semibold text-[#1a3a8f] hover:underline cursor-pointer"
                        >
                          Rigenera automatico
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(messageText);
                          setCopiedMessage(true);
                          setTimeout(() => setCopiedMessage(false), 2000);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        {copiedMessage ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" /> Copiato
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copia
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={6}
                    value={messageText}
                    onChange={(e) => {
                      setMessageText(e.target.value);
                      setIsMessageCustomEdited(true);
                    }}
                    className="w-full bg-emerald-50/30 border border-emerald-200/80 focus:border-emerald-600 focus:bg-white rounded-2xl p-3.5 text-xs text-slate-800 leading-relaxed outline-none resize-none font-medium"
                  />
                  <p className="text-[11px] text-slate-400">
                    Destinatario WhatsApp:{" "}
                    <strong className="text-slate-600">
                      {promoModalTarget.customer.name} ({promoModalTarget.customer.phone || "Numero mancante"})
                    </strong>
                  </p>
                </div>

                {/* Footer Modal */}
                <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setPromoModalTarget(null)}
                    className="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={savingPromo || !promoModalTarget.customer.phone}
                    className="px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold flex items-center justify-center gap-2 transition shadow-sm shadow-emerald-600/20 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {savingPromo ? "Salvataggio..." : "Attiva Promo & Invia su WhatsApp (wa.me)"}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
