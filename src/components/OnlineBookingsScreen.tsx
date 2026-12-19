import React, { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Share2,
  SlidersHorizontal,
  Store,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { authFetch } from "../lib/api";
import { exportDataUrlFile } from "../lib/fileExport";
import { hasOnlineBookingAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import {
  OnlineBookingConfig,
  OnlineBookingDayKey,
  OnlineBookingRequest,
} from "../types";
import PremiumGate from "./PremiumGate";

interface OnlineBookingsScreenProps {
  setCurrentTab?: (tab: string) => void;
}

const DAY_LABELS: Array<{ key: OnlineBookingDayKey; label: string; short: string }> = [
  { key: "mon", label: "Lunedì", short: "Lun" },
  { key: "tue", label: "Martedì", short: "Mar" },
  { key: "wed", label: "Mercoledì", short: "Mer" },
  { key: "thu", label: "Giovedì", short: "Gio" },
  { key: "fri", label: "Venerdì", short: "Ven" },
  { key: "sat", label: "Sabato", short: "Sab" },
  { key: "sun", label: "Domenica", short: "Dom" },
];

const TIMEZONE_OPTIONS = [
  { value: "Europe/Rome", label: "Italia / Roma (Europe/Rome)" },
  { value: "Europe/Zurich", label: "Svizzera / Zurigo (Europe/Zurich)" },
  { value: "Europe/Paris", label: "Francia / Parigi (Europe/Paris)" },
  { value: "Europe/Madrid", label: "Spagna / Madrid (Europe/Madrid)" },
  { value: "Europe/Berlin", label: "Germania / Berlino (Europe/Berlin)" },
  { value: "Europe/London", label: "Regno Unito / Londra (Europe/London)" },
  { value: "America/New_York", label: "USA Est / New York (America/New_York)" },
];

function formatDateShort(dateStr?: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || "";
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

function getStatusMeta(status: OnlineBookingRequest["status"]): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case "pending_approval":
      return {
        label: "Da approvare",
        badgeClass:
          "bg-amber-50 text-amber-800 border border-amber-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
    case "confirmed":
      return {
        label: "Confermata",
        badgeClass:
          "bg-emerald-50 text-emerald-700 border border-emerald-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
    case "pending_email":
      return {
        label: "Attesa verifica email",
        badgeClass:
          "bg-slate-100 text-slate-600 border border-slate-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
    case "rejected":
      return {
        label: "Rifiutata",
        badgeClass:
          "bg-rose-50 text-rose-700 border border-rose-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
    case "cancelled_by_customer":
      return {
        label: "Annullata dal cliente",
        badgeClass:
          "bg-slate-100 text-slate-500 border border-slate-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
    case "expired":
    default:
      return {
        label: "Scaduta",
        badgeClass:
          "bg-slate-100 text-slate-400 border border-slate-200/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider",
      };
  }
}

export default function OnlineBookingsScreen({ setCurrentTab }: OnlineBookingsScreenProps) {
  const { salons, services, businessSettings, userRole } = useBusiness();
  const { showSuccess, showError, showInfo } = useNotification();
  const isNativeApp = detectIsMobileApp();

  const hasAccess = hasOnlineBookingAccess(businessSettings?.userPlan);

  const [selectedSalonId, setSelectedSalonId] = useState<string>("");
  const [activeSubTab, setActiveSubTab] = useState<"share" | "schedule" | "requests">("share");

  const [configLoading, setConfigLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<OnlineBookingConfig | null>(null);
  const [isConfigSaved, setIsConfigSaved] = useState(false);
  const [availableStaff, setAvailableStaff] = useState<string[]>([]);

  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [newClosedDate, setNewClosedDate] = useState("");

  // Requests & Homonyms state
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requests, setRequests] = useState<OnlineBookingRequest[]>([]);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [unresolvedHomonymCount, setUnresolvedHomonymCount] = useState(0);
  const [requestStatusFilter, setRequestStatusFilter] = useState<
    "all" | "pending_approval" | "confirmed" | "homonyms" | "closed"
  >("all");

  // Per-request inline approval controls
  const [approvalDrafts, setApprovalDrafts] = useState<
    Record<string, { slotMultiplier: number; staffName: string; time: string }>
  >({});
  const [approvalErrors, setApprovalErrors] = useState<
    Record<string, { message: string; alternativeStaff?: string[]; outsideHours?: boolean }>
  >({});
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Sync default selected salon
  useEffect(() => {
    if (salons.length > 0 && (!selectedSalonId || !salons.some((s) => s.id === selectedSalonId))) {
      setSelectedSalonId(salons[0].id);
    }
  }, [salons, selectedSalonId]);

  const selectedSalon = useMemo(
    () => salons.find((s) => s.id === selectedSalonId) || null,
    [salons, selectedSalonId]
  );

  const salonServices = useMemo(
    () =>
      services.filter(
        (s) => Array.isArray(s.salonIds) && selectedSalonId && s.salonIds.includes(selectedSalonId)
      ),
    [services, selectedSalonId]
  );

  const publicOrigin = useMemo(() => {
    if (typeof window === "undefined") return "https://sforbiciasmart.app";
    const proto = window.location.protocol;
    const host = window.location.hostname;
    if (
      proto === "capacitor:" ||
      proto === "ionic:" ||
      proto === "file:" ||
      (isNativeApp && (host === "localhost" || host === "127.0.0.1"))
    ) {
      return "https://sforbiciasmart.app";
    }
    return window.location.origin.replace(/\/+$/, "");
  }, [isNativeApp]);

  const publicBookingUrl = useMemo(() => {
    const cleanSlug = (config?.slug || "").trim().toLowerCase();
    if (!cleanSlug) return "";
    return `${publicOrigin}/prenota/${cleanSlug}`;
  }, [config?.slug, publicOrigin]);

  // Generate QR code data URL client-side (zero external APIs, works offline/native WebView)
  useEffect(() => {
    if (!publicBookingUrl) {
      setQrDataUrl("");
      return;
    }
    let active = true;
    QRCode.toDataURL(publicBookingUrl, {
      width: 320,
      margin: 2,
      color: { dark: "#1a2035", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [publicBookingUrl]);

  const loadConfig = useCallback(async (salonId: string) => {
    if (!salonId) return;
    setConfigLoading(true);
    try {
      const res = await authFetch(`/api/online-booking/config/${encodeURIComponent(salonId)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        showError(json?.error || "Impossibile caricare la configurazione.");
        return;
      }
      setConfig(json.config as OnlineBookingConfig);
      setIsConfigSaved(Boolean(json.isSaved));
      setAvailableStaff(Array.isArray(json.availableStaff) ? json.availableStaff : []);
    } catch {
      showError("Errore di rete nel caricamento della configurazione.");
    } finally {
      setConfigLoading(false);
    }
  }, [showError]);

  const loadRequests = useCallback(async (salonId: string) => {
    if (!salonId) return;
    setRequestsLoading(true);
    try {
      const res = await authFetch(
        `/api/online-booking/requests?salonId=${encodeURIComponent(salonId)}`
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        showError(json?.error || "Impossibile caricare le prenotazioni online.");
        return;
      }
      const list = (Array.isArray(json.requests) ? json.requests : []) as OnlineBookingRequest[];
      setRequests(list);
      setPendingApprovalCount(Number(json.pendingApprovalCount || 0));
      setUnresolvedHomonymCount(Number(json.unresolvedHomonymCount || 0));

      setApprovalDrafts((prev) => {
        const next = { ...prev };
        for (const r of list) {
          if (!next[r.id]) {
            next[r.id] = {
              slotMultiplier: 1,
              staffName: r.staffName,
              time: r.time,
            };
          }
        }
        return next;
      });
    } catch {
      showError("Errore di rete nel caricamento delle prenotazioni online.");
    } finally {
      setRequestsLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    if (!hasAccess || !selectedSalonId) return;
    void loadConfig(selectedSalonId);
    void loadRequests(selectedSalonId);
  }, [hasAccess, selectedSalonId, loadConfig, loadRequests]);

  if (userRole === "operator") {
    return null;
  }

  if (!hasAccess) {
    return (
      <PremiumGate
        featureName="Prenotazioni Online 24/7"
        description="Consenti ai clienti di prenotare online senza registrazione tramite link e QR Code dedicati per ogni sede, con verifica email, blocco temporaneo dello slot, associazione automatica clienti e gestione approvazioni."
        setCurrentTab={setCurrentTab}
      />
    );
  }

  if (salons.length === 0) {
    return (
      <div className="space-y-6 animate-pageFade">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-8 sm:p-12 text-center space-y-4 shadow-2xs max-w-2xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] mx-auto shadow-2xs">
            <Store className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-[#1a2035] tracking-tight">
            Nessun salone configurato
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
            Crea prima la tua sede nella sezione <strong>I miei Saloni</strong> per attivare il
            link pubblico e il QR Code delle prenotazioni online.
          </p>
        </div>
      </div>
    );
  }

  const handleSaveConfig = async () => {
    if (!config || !selectedSalonId || saving) return;
    setSaving(true);
    try {
      const res = await authFetch(
        `/api/online-booking/config/${encodeURIComponent(selectedSalonId)}`,
        {
          method: "PUT",
          body: JSON.stringify(config),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        showError(json?.error || "Impossibile salvare la configurazione.");
        return;
      }
      setConfig(json.config as OnlineBookingConfig);
      setIsConfigSaved(true);
      showSuccess("Configurazione prenotazioni online salvata.");
    } catch {
      showError("Errore di connessione durante il salvataggio.");
    } finally {
      setSaving(false);
    }
  };

  const handleCopyLink = async () => {
    if (!publicBookingUrl) return;
    try {
      await navigator.clipboard.writeText(publicBookingUrl);
      setCopiedLink(true);
      showSuccess("Link di prenotazione copiato negli appunti.");
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      showInfo(publicBookingUrl, "Copia manualmente questo link");
    }
  };

  const handleShareLink = async () => {
    if (!publicBookingUrl) return;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `Prenota da ${selectedSalon?.name || "il nostro salone"}`,
          text: `Prenota il tuo appuntamento online da ${selectedSalon?.name || "noi"}:`,
          url: publicBookingUrl,
        });
        return;
      } catch {
        return;
      }
    }
    await handleCopyLink();
  };

  const handleDownloadQr = async () => {
    if (!qrDataUrl || !config) return;
    try {
      await exportDataUrlFile(
        qrDataUrl,
        `qr-prenota-${config.slug || "salone"}.png`,
        `QR Code Prenotazione - ${selectedSalon?.name || "SforbiciaSmart"}`
      );
      showSuccess(isNativeApp ? "QR Code pronto per il salvataggio o la condivisione." : "QR Code scaricato.");
    } catch {
      showError("Impossibile esportare il QR Code. Riprova.");
    }
  };

  const updateDaySchedule = (
    dayKey: OnlineBookingDayKey,
    updater: (prev: OnlineBookingConfig["weeklyHours"][OnlineBookingDayKey]) => OnlineBookingConfig["weeklyHours"][OnlineBookingDayKey]
  ) => {
    setConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        weeklyHours: {
          ...prev.weeklyHours,
          [dayKey]: updater(prev.weeklyHours[dayKey]),
        },
      };
    });
  };

  const addClosedDate = () => {
    if (!newClosedDate || !/^\d{4}-\d{2}-\d{2}$/.test(newClosedDate) || !config) return;
    if (config.closedDates.includes(newClosedDate)) {
      setNewClosedDate("");
      return;
    }
    setConfig({
      ...config,
      closedDates: [...config.closedDates, newClosedDate].sort(),
    });
    setNewClosedDate("");
  };

  const removeClosedDate = (dateStr: string) => {
    if (!config) return;
    setConfig({
      ...config,
      closedDates: config.closedDates.filter((d) => d !== dateStr),
    });
  };

  const toggleServiceOnline = (serviceId: string) => {
    if (!config) return;
    const current = config.enabledServiceIds;
    if (current.length === 0) {
      const next = salonServices.map((s) => s.id).filter((id) => id !== serviceId);
      setConfig({ ...config, enabledServiceIds: next });
      return;
    }
    if (current.includes(serviceId)) {
      const next = current.filter((id) => id !== serviceId);
      setConfig({ ...config, enabledServiceIds: next });
    } else {
      const next = [...current, serviceId];
      setConfig({
        ...config,
        enabledServiceIds: next.length >= salonServices.length ? [] : next,
      });
    }
  };

  const toggleStaffOnline = (staffName: string) => {
    if (!config) return;
    const current = config.enabledStaffNames;
    if (current.length === 0) {
      const next = availableStaff.filter((s) => s !== staffName);
      setConfig({ ...config, enabledStaffNames: next });
      return;
    }
    if (current.includes(staffName)) {
      const next = current.filter((s) => s !== staffName);
      setConfig({ ...config, enabledStaffNames: next });
    } else {
      const next = [...current, staffName];
      setConfig({
        ...config,
        enabledStaffNames: next.length >= availableStaff.length ? [] : next,
      });
    }
  };

  const toggleStaffDayOff = (staffName: string, dayKey: OnlineBookingDayKey) => {
    if (!config) return;
    const currentMap = config.staffDaysOff || {};
    const currentDays = currentMap[staffName] || [];
    const nextDays = currentDays.includes(dayKey)
      ? currentDays.filter((d) => d !== dayKey)
      : [...currentDays, dayKey];
    setConfig({
      ...config,
      staffDaysOff: {
        ...currentMap,
        [staffName]: nextDays,
      },
    });
  };

  const handleApproveRequest = async (reqItem: OnlineBookingRequest, allowOutsideHours = false) => {
    const draft = approvalDrafts[reqItem.id] || {
      slotMultiplier: 1,
      staffName: reqItem.staffName,
      time: reqItem.time,
    };
    setActionBusyId(reqItem.id);
    setApprovalErrors((prev) => {
      const copy = { ...prev };
      delete copy[reqItem.id];
      return copy;
    });
    try {
      const res = await authFetch(
        `/api/online-booking/requests/${encodeURIComponent(reqItem.id)}/approve`,
        {
          method: "POST",
          body: JSON.stringify({
            slotMultiplier: draft.slotMultiplier,
            staffName: draft.staffName,
            time: draft.time,
            allowOutsideHours,
          }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        if (res.status === 409 && (json?.conflict || json?.outsideHours)) {
          setApprovalErrors((prev) => ({
            ...prev,
            [reqItem.id]: {
              message: json.error || "Conflitto rilevato su questo orario.",
              alternativeStaff: Array.isArray(json.alternativeStaff)
                ? json.alternativeStaff
                : undefined,
              outsideHours: Boolean(json.outsideHours),
            },
          }));
          return;
        }
        showError(json?.error || "Impossibile approvare la richiesta.");
        return;
      }
      showSuccess("Prenotazione approvata, registrata in agenda e confermata via email al cliente.");
      await loadRequests(selectedSalonId);
      window.dispatchEvent(new Event("sforbicia:online-booking-updated"));
    } catch {
      showError("Errore di rete durante l'approvazione.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectRequest = async (reqId: string) => {
    setActionBusyId(reqId);
    try {
      const res = await authFetch(
        `/api/online-booking/requests/${encodeURIComponent(reqId)}/reject`,
        {
          method: "POST",
          body: JSON.stringify({ reason: rejectReason.trim() }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        showError(json?.error || "Impossibile rifiutare la richiesta.");
        return;
      }
      setRejectingId(null);
      setRejectReason("");
      showSuccess("Richiesta rifiutata: slot liberato e cliente avvisato via email.");
      await loadRequests(selectedSalonId);
      window.dispatchEvent(new Event("sforbicia:online-booking-updated"));
    } catch {
      showError("Errore di rete durante il rifiuto.");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleHomonymAction = async (
    reqId: string,
    action: "merge" | "dismiss",
    targetCustomerId?: string
  ) => {
    setActionBusyId(reqId);
    try {
      const res = await authFetch(
        `/api/online-booking/requests/${encodeURIComponent(reqId)}/homonym`,
        {
          method: "POST",
          body: JSON.stringify({ action, targetCustomerId }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        showError(json?.error || "Operazione non riuscita.");
        return;
      }
      showSuccess(
        action === "merge"
          ? "Scheda unita al cliente esistente e contatti mancanti aggiornati."
          : "Cliente mantenuto come scheda separata."
      );
      await loadRequests(selectedSalonId);
      window.dispatchEvent(new Event("sforbicia:online-booking-updated"));
    } catch {
      showError("Errore di rete durante la gestione dell'omonimo.");
    } finally {
      setActionBusyId(null);
    }
  };

  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      if (requestStatusFilter === "pending_approval") return r.status === "pending_approval";
      if (requestStatusFilter === "confirmed") return r.status === "confirmed";
      if (requestStatusFilter === "homonyms") {
        return (
          r.customerMatchStatus === "homonym_review" &&
          !r.homonymResolved &&
          (r.homonymCandidates?.length || 0) > 0
        );
      }
      if (requestStatusFilter === "closed") {
        return (
          r.status === "rejected" ||
          r.status === "cancelled_by_customer" ||
          r.status === "expired"
        );
      }
      return true;
    });
  }, [requests, requestStatusFilter]);

  const totalAlerts = pendingApprovalCount + unresolvedHomonymCount;

  const inputBaseClass =
    "w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-2xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] transition-all";
  const labelBaseClass =
    "block text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5";

  return (
    <div className="space-y-6 animate-pageFade">
      {/* Main Screen Header Card */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-2xs space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2.5 py-0.5 rounded-full shadow-2xs">
                <Globe className="w-3 h-3 text-[#1a3a8f]" />
                Prenotazioni Online 24/7
              </span>
              {config && (
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                    config.enabled && isConfigSaved
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                      : "bg-slate-100 text-slate-600 border-slate-200/80"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      config.enabled && isConfigSaved ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  {config.enabled && isConfigSaved ? "Pagina Attiva" : "Non pubblicata"}
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1a2035]">
              Prenotazioni Online
            </h1>
            <p className="text-slate-500 text-xs sm:text-sm leading-relaxed max-w-2xl">
              Configura link pubblico, QR Code da vetrina, orari, durata slot e approvazioni per
              ogni sede in tempo reale.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {salons.length > 1 && (
              <div className="flex items-center gap-2 bg-slate-50/80 border border-slate-200/90 rounded-2xl px-3.5 py-2 min-h-[44px]">
                <Store className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                <select
                  aria-label="Seleziona sede"
                  value={selectedSalonId}
                  onChange={(e) => setSelectedSalonId(e.target.value)}
                  className="text-base sm:text-xs font-bold text-[#1a2035] bg-transparent focus:outline-none pr-2 cursor-pointer"
                >
                  {salons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeSubTab !== "requests" && (
              <button
                type="button"
                disabled={saving || configLoading || !config}
                onClick={handleSaveConfig}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-all shadow-2xs whitespace-nowrap"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Salvataggio...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Salva configurazione</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Sub-navigation Segmented Tabs */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100/90 border border-slate-200/70 rounded-2xl w-full sm:w-fit overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveSubTab("share")}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer ${
              activeSubTab === "share"
                ? "bg-white text-[#1a2035] shadow-xs"
                : "text-slate-600 hover:text-[#1a2035]"
            }`}
          >
            <Globe
              className={`w-4 h-4 ${
                activeSubTab === "share" ? "text-[#1a3a8f]" : "text-slate-400"
              }`}
            />
            <span>Link &amp; QR Code</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("schedule")}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer ${
              activeSubTab === "schedule"
                ? "bg-white text-[#1a2035] shadow-xs"
                : "text-slate-600 hover:text-[#1a2035]"
            }`}
          >
            <SlidersHorizontal
              className={`w-4 h-4 ${
                activeSubTab === "schedule" ? "text-[#1a3a8f]" : "text-slate-400"
              }`}
            />
            <span>Orari, Slot &amp; Staff</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("requests")}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer ${
              activeSubTab === "requests"
                ? "bg-white text-[#1a2035] shadow-xs"
                : "text-slate-600 hover:text-[#1a2035]"
            }`}
          >
            <Calendar
              className={`w-4 h-4 ${
                activeSubTab === "requests" ? "text-[#1a3a8f]" : "text-slate-400"
              }`}
            />
            <span>Prenotazioni &amp; Omonimi</span>
            {totalAlerts > 0 && (
              <span className="ml-0.5 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold tabular-nums shadow-2xs">
                {totalAlerts}
              </span>
            )}
          </button>
        </div>
      </div>

      {configLoading && !config ? (
        <div className="bg-white border border-slate-200/80 rounded-3xl p-12 flex items-center justify-center gap-3 text-slate-500 shadow-2xs">
          <Loader2 className="w-6 h-6 animate-spin text-[#1a3a8f]" />
          <span className="text-xs sm:text-sm font-semibold text-[#1a2035]">
            Caricamento impostazioni sede...
          </span>
        </div>
      ) : (
        <>
          {/* =============================================================== */}
          {/* TAB 1: LINK & QR CODE                                           */}
          {/* =============================================================== */}
          {activeSubTab === "share" && config && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-6 shadow-2xs">
                {/* Master On/Off Switch */}
                <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                      Prenotazione online per {selectedSalon?.name}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {config.enabled
                        ? "Attiva: i clienti possono prenotare 24/7 tramite il link pubblico o il QR Code."
                        : "Disattivata: la pagina pubblica non accetta prenotazioni finché non attivi e salvi."}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.enabled}
                    onClick={() => setConfig({ ...config, enabled: !config.enabled })}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                      config.enabled ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                        config.enabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Custom Slug */}
                <div className="space-y-1.5">
                  <label htmlFor="ob-slug" className={labelBaseClass}>
                    Link personalizzato della sede
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex items-center flex-1 border border-slate-200/90 rounded-2xl bg-slate-50/70 overflow-hidden focus-within:bg-white focus-within:ring-2 focus-within:ring-[#1a3a8f]/20 focus-within:border-[#1a3a8f] transition-all">
                      <span className="px-3.5 text-xs font-bold text-slate-400 select-none whitespace-nowrap">
                        /prenota/
                      </span>
                      <input
                        id="ob-slug"
                        type="text"
                        maxLength={64}
                        value={config.slug}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            slug: e.target.value
                              .toLowerCase()
                              .replace(/[^a-z0-9-]/g, ""),
                          })
                        }
                        placeholder="nome-salone"
                        className="flex-1 min-h-[44px] px-2 py-2.5 text-base sm:text-xs font-mono font-bold bg-transparent text-[#1a2035] focus:outline-none"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Usa solo lettere minuscole, numeri e trattini (es.{" "}
                    <span className="font-mono font-semibold text-[#1a2035]">
                      atelier-rossi-milano
                    </span>
                    ). Ricorda di salvare dopo ogni modifica.
                  </p>
                </div>

                {/* Notification Email */}
                <div className="space-y-1.5">
                  <label htmlFor="ob-notify-email" className={labelBaseClass}>
                    Email per notifiche nuove prenotazioni (facoltativo)
                  </label>
                  <input
                    id="ob-notify-email"
                    type="email"
                    maxLength={128}
                    value={config.notificationEmail || ""}
                    onChange={(e) =>
                      setConfig({ ...config, notificationEmail: e.target.value })
                    }
                    placeholder="Lascia vuoto per usare l'email dell'account Titolare"
                    className={inputBaseClass}
                  />
                </div>

                {/* Welcome Message */}
                <div className="space-y-1.5">
                  <label htmlFor="ob-welcome" className={labelBaseClass}>
                    Messaggio di benvenuto sulla pagina pubblica (facoltativo)
                  </label>
                  <textarea
                    id="ob-welcome"
                    rows={3}
                    maxLength={400}
                    value={config.welcomeMessage || ""}
                    onChange={(e) =>
                      setConfig({ ...config, welcomeMessage: e.target.value })
                    }
                    placeholder="Es. Ti aspettiamo! In caso di ritardo superiore a 10 minuti ti chiediamo di avvisarci."
                    className="w-full px-3.5 py-2.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-2xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] transition-all resize-none"
                  />
                </div>

                {/* Salon Privacy Policy URL */}
                <div className="space-y-1.5">
                  <label htmlFor="ob-privacy-url" className={labelBaseClass}>
                    Link all&apos;informativa privacy del tuo salone (facoltativo)
                  </label>
                  <input
                    id="ob-privacy-url"
                    type="url"
                    maxLength={300}
                    value={config.privacyPolicyUrl || ""}
                    onChange={(e) =>
                      setConfig({ ...config, privacyPolicyUrl: e.target.value })
                    }
                    placeholder="https://www.tuosalone.it/privacy"
                    className={inputBaseClass}
                  />
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    La pagina pubblica indica già il tuo salone come Titolare del trattamento e
                    SforbiciaSmart come Responsabile tecnico (Art. 28 GDPR).
                  </p>
                </div>
              </div>

              {/* Right Column: Live Link & QR Code Card */}
              <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-5 shadow-2xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#1a2035] tracking-tight">
                    Condivisione &amp; QR Code
                  </h3>
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                      config.enabled && isConfigSaved
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                        : "bg-slate-100 text-slate-500 border-slate-200/80"
                    }`}
                  >
                    {config.enabled && isConfigSaved ? "Online" : "Non pubblicata"}
                  </span>
                </div>

                {qrDataUrl && (
                  <div className="flex flex-col items-center justify-center py-5 bg-slate-50/80 border border-slate-200/70 rounded-2xl">
                    <img
                      src={qrDataUrl}
                      alt={`QR Code prenotazione ${selectedSalon?.name || ""}`}
                      className="w-48 h-48 rounded-2xl bg-white p-2.5 border border-slate-200/80 shadow-2xs"
                    />
                    <p className="text-xs text-slate-500 mt-3 text-center px-5 leading-relaxed">
                      Stampa il QR Code per la vetrina o condividi il link su Instagram e WhatsApp.
                    </p>
                  </div>
                )}

                <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/70 flex items-center gap-2.5">
                  <Link2 className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                  <span className="text-xs font-mono font-semibold text-[#1a2035] truncate flex-1">
                    {publicBookingUrl || "Inserisci un link personalizzato"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    disabled={!publicBookingUrl}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-slate-200/90 bg-white hover:bg-slate-50 active:scale-[0.98] text-xs font-bold uppercase tracking-wider text-[#1a2035] flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                  >
                    {copiedLink ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Copy className="w-4 h-4 text-[#1a3a8f]" />
                    )}
                    <span>{copiedLink ? "Copiato" : "Copia link"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    disabled={!qrDataUrl}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-slate-200/90 bg-white hover:bg-slate-50 active:scale-[0.98] text-xs font-bold uppercase tracking-wider text-[#1a2035] flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                  >
                    <Download className="w-4 h-4 text-[#1a3a8f]" />
                    <span>Scarica QR</span>
                  </button>
                </div>

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={handleShareLink}
                    disabled={!publicBookingUrl}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all shadow-2xs"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Condividi link</span>
                  </button>

                  {!isNativeApp && publicBookingUrl && config.enabled && isConfigSaved && (
                    <a
                      href={publicBookingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2.5 rounded-2xl border border-slate-200/90 bg-white hover:bg-slate-50 text-[#1a2035] text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-2xs"
                    >
                      <ExternalLink className="w-4 h-4 text-[#1a3a8f]" />
                      <span>Apri</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: ORARI, SLOT & STAFF                                      */}
          {/* =============================================================== */}
          {activeSubTab === "schedule" && config && (
            <div className="space-y-6">
              {/* Approval Mode & Slot Rules */}
              <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-6 shadow-2xs">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                    Regole degli slot e conferme
                  </h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    La disponibilità online segue esclusivamente la durata slot scelta qui sotto
                    (la durata dei singoli servizi non modifica la griglia).
                  </p>
                </div>

                {/* Confirmation Mode Selector */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => setConfig({ ...config, confirmationMode: "manual_approval" })}
                    className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                      config.confirmationMode === "manual_approval"
                        ? "border-[#1a3a8f] bg-[#eef2ff]/60 shadow-2xs"
                        : "border-slate-200/80 bg-slate-50/40 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#1a2035]">
                        Approvazione Titolare / Receptionist
                      </span>
                      {config.confirmationMode === "manual_approval" && (
                        <CheckCircle2 className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                      Il cliente verifica prima l&apos;email, lo slot resta riservato e tu puoi
                      confermarlo (eventualmente estendendo a 2 o più slot se ha scelto molti
                      servizi) oppure rifiutarlo.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfig({ ...config, confirmationMode: "auto" })}
                    className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                      config.confirmationMode === "auto"
                        ? "border-[#1a3a8f] bg-[#eef2ff]/60 shadow-2xs"
                        : "border-slate-200/80 bg-slate-50/40 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#1a2035]">
                        Conferma automatica
                      </span>
                      {config.confirmationMode === "auto" && (
                        <CheckCircle2 className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                      Appena il cliente clicca sul link di verifica ricevuto via email entro 15
                      minuti, l&apos;appuntamento viene registrato subito in agenda e confermato.
                    </p>
                  </button>
                </div>

                {/* Numeric Settings Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="ob-tz" className={labelBaseClass}>
                      Fuso orario
                    </label>
                    <select
                      id="ob-tz"
                      value={config.timezone}
                      onChange={(e) => setConfig({ ...config, timezone: e.target.value })}
                      className={inputBaseClass}
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="ob-slot" className={labelBaseClass}>
                      Durata di ogni slot
                    </label>
                    <select
                      id="ob-slot"
                      value={config.slotDurationMinutes}
                      onChange={(e) =>
                        setConfig({ ...config, slotDurationMinutes: Number(e.target.value) })
                      }
                      className={`${inputBaseClass} tabular-nums`}
                    >
                      {[15, 20, 30, 45, 60].map((m) => (
                        <option key={m} value={m}>
                          {m} minuti
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="ob-buffer" className={labelBaseClass}>
                      Pausa tra uno slot e l&apos;altro
                    </label>
                    <select
                      id="ob-buffer"
                      value={config.bufferMinutes}
                      onChange={(e) =>
                        setConfig({ ...config, bufferMinutes: Number(e.target.value) })
                      }
                      className={`${inputBaseClass} tabular-nums`}
                    >
                      {[0, 5, 10, 15].map((m) => (
                        <option key={m} value={m}>
                          {m === 0 ? "Nessuna pausa" : `${m} minuti`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="ob-min-adv" className={labelBaseClass}>
                      Preavviso minimo (ore)
                    </label>
                    <input
                      id="ob-min-adv"
                      type="number"
                      min={0}
                      max={168}
                      value={config.minAdvanceHours}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          minAdvanceHours: Math.max(0, Math.min(168, Number(e.target.value) || 0)),
                        })
                      }
                      className={`${inputBaseClass} tabular-nums`}
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-max-days" className={labelBaseClass}>
                      Prenotabile fino a (giorni avanti)
                    </label>
                    <input
                      id="ob-max-days"
                      type="number"
                      min={1}
                      max={180}
                      value={config.maxAdvanceDays}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          maxAdvanceDays: Math.max(1, Math.min(180, Number(e.target.value) || 30)),
                        })
                      }
                      className={`${inputBaseClass} tabular-nums`}
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-cancel-hrs" className={labelBaseClass}>
                      Disdetta online fino a (ore prima, 0 = off)
                    </label>
                    <input
                      id="ob-cancel-hrs"
                      type="number"
                      min={0}
                      max={168}
                      value={config.cancelDeadlineHours}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          cancelDeadlineHours: Math.max(
                            0,
                            Math.min(168, Number(e.target.value) || 0)
                          ),
                        })
                      }
                      className={`${inputBaseClass} tabular-nums`}
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-max-svc" className={labelBaseClass}>
                      Max servizi per prenotazione
                    </label>
                    <select
                      id="ob-max-svc"
                      value={config.maxServicesPerBooking}
                      onChange={(e) =>
                        setConfig({ ...config, maxServicesPerBooking: Number(e.target.value) })
                      }
                      className={inputBaseClass}
                    >
                      <option value={0}>Nessun limite (multi-servizio libero)</option>
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          Massimo {n} serviz{n === 1 ? "io" : "i"}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Extra Boolean Toggles */}
                <div className="flex flex-wrap gap-6 pt-3 border-t border-slate-100">
                  <label className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#1a2035] cursor-pointer min-h-[40px]">
                    <input
                      type="checkbox"
                      checked={config.allowAnyStaff}
                      onChange={(e) =>
                        setConfig({ ...config, allowAnyStaff: e.target.checked })
                      }
                      className="w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
                    />
                    <span>Mostra opzione &quot;Primo operatore disponibile&quot;</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#1a2035] cursor-pointer min-h-[40px]">
                    <input
                      type="checkbox"
                      checked={config.showPrices}
                      onChange={(e) => setConfig({ ...config, showPrices: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
                    />
                    <span>Mostra i prezzi dei servizi sulla pagina pubblica</span>
                  </label>
                </div>
              </div>

              {/* Weekly Opening Hours */}
              <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                    Orari settimanali
                  </h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Imposta orario continuato oppure aggiungi una seconda fascia (es. mattina e
                    pomeriggio).
                  </p>
                </div>

                <div className="divide-y divide-slate-100">
                  {DAY_LABELS.map(({ key, label }) => {
                    const dayCfg = config.weeklyHours[key];
                    return (
                      <div
                        key={key}
                        className="py-3.5 flex flex-col md:flex-row md:items-start gap-3 md:gap-6"
                      >
                        <label className="flex items-center gap-3 w-36 shrink-0 cursor-pointer min-h-[40px]">
                          <input
                            type="checkbox"
                            checked={dayCfg.enabled}
                            onChange={(e) =>
                              updateDaySchedule(key, (prev) => ({
                                ...prev,
                                enabled: e.target.checked,
                                ranges:
                                  prev.ranges.length > 0
                                    ? prev.ranges
                                    : [{ start: "09:00", end: "19:00" }],
                              }))
                            }
                            className="w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
                          />
                          <span
                            className={`text-xs sm:text-sm font-bold ${
                              dayCfg.enabled ? "text-[#1a2035]" : "text-slate-400"
                            }`}
                          >
                            {label}
                          </span>
                        </label>

                        {!dayCfg.enabled ? (
                          <span className="text-xs font-semibold text-slate-400 py-2">Chiuso</span>
                        ) : (
                          <div className="flex-1 space-y-2">
                            {dayCfg.ranges.map((range, idx) => (
                              <div key={idx} className="flex flex-wrap items-center gap-2">
                                <input
                                  type="time"
                                  value={range.start}
                                  onChange={(e) =>
                                    updateDaySchedule(key, (prev) => ({
                                      ...prev,
                                      ranges: prev.ranges.map((r, i) =>
                                        i === idx ? { ...r, start: e.target.value } : r
                                      ),
                                    }))
                                  }
                                  className="min-h-[40px] px-3 py-1.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] tabular-nums"
                                />
                                <span className="text-xs font-bold text-slate-400">–</span>
                                <input
                                  type="time"
                                  value={range.end}
                                  onChange={(e) =>
                                    updateDaySchedule(key, (prev) => ({
                                      ...prev,
                                      ranges: prev.ranges.map((r, i) =>
                                        i === idx ? { ...r, end: e.target.value } : r
                                      ),
                                    }))
                                  }
                                  className="min-h-[40px] px-3 py-1.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] tabular-nums"
                                />
                                {dayCfg.ranges.length > 1 && (
                                  <button
                                    type="button"
                                    aria-label="Rimuovi fascia oraria"
                                    onClick={() =>
                                      updateDaySchedule(key, (prev) => ({
                                        ...prev,
                                        ranges: prev.ranges.filter((_, i) => i !== idx),
                                      }))
                                    }
                                    className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            ))}

                            {dayCfg.ranges.length < 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateDaySchedule(key, (prev) => ({
                                    ...prev,
                                    ranges: [...prev.ranges, { start: "14:30", end: "19:30" }],
                                  }))
                                }
                                className="text-xs font-bold text-[#1a3a8f] hover:underline inline-flex items-center gap-1 py-1 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Aggiungi fascia pomeridiana</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Extraordinary Closures / Holidays */}
              <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                    Chiusure straordinarie e ferie
                  </h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Le date aggiunte qui non saranno mai prenotabili online.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="date"
                    value={newClosedDate}
                    onChange={(e) => setNewClosedDate(e.target.value)}
                    className="min-h-[44px] px-3.5 py-2 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-2xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f]"
                  />
                  <button
                    type="button"
                    onClick={addClosedDate}
                    disabled={!newClosedDate}
                    className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] disabled:opacity-40 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Aggiungi chiusura</span>
                  </button>
                </div>

                {config.closedDates.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {config.closedDates.map((d) => (
                      <span
                        key={d}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-bold text-[#1a2035] tabular-nums"
                      >
                        <span>{formatDateShort(d)}</span>
                        <button
                          type="button"
                          aria-label={`Rimuovi chiusura ${d}`}
                          onClick={() => removeClosedDate(d)}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Services & Staff Online Selection */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Services */}
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-4 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                        Servizi prenotabili
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {config.enabledServiceIds.length === 0
                          ? "Tutti i servizi della sede sono attivi online."
                          : `${config.enabledServiceIds.length} servizi selezionati.`}
                      </p>
                    </div>
                    {config.enabledServiceIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfig({ ...config, enabledServiceIds: [] })}
                        className="text-xs font-bold text-[#1a3a8f] hover:underline cursor-pointer"
                      >
                        Abilita tutti
                      </button>
                    )}
                  </div>

                  {salonServices.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Aggiungi almeno un servizio nella sezione Servizi per questa sede.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto pr-1">
                      {salonServices.map((svc) => {
                        const isChecked =
                          config.enabledServiceIds.length === 0 ||
                          config.enabledServiceIds.includes(svc.id);
                        return (
                          <label
                            key={svc.id}
                            className="flex items-center justify-between gap-3 py-2.5 cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleServiceOnline(svc.id)}
                                className="w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
                              />
                              <span className="text-xs sm:text-sm font-semibold text-[#1a2035] truncate">
                                {svc.name}
                              </span>
                            </span>
                            <span className="text-xs font-bold text-slate-500 tabular-nums shrink-0">
                              € {Number(svc.price || 0).toFixed(2).replace(".", ",")}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Staff & Days Off */}
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 lg:p-7 space-y-4 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                        Operatori &amp; giorni di riposo
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Scegli chi è prenotabile online ed eventuali giorni di riposo fissi.
                      </p>
                    </div>
                    {config.enabledStaffNames.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConfig({ ...config, enabledStaffNames: [] })}
                        className="text-xs font-bold text-[#1a3a8f] hover:underline cursor-pointer"
                      >
                        Abilita tutti
                      </button>
                    )}
                  </div>

                  {availableStaff.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nessun operatore trovato per questa sede.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {availableStaff.map((staffName) => {
                        const isChecked =
                          config.enabledStaffNames.length === 0 ||
                          config.enabledStaffNames.includes(staffName);
                        const daysOff = config.staffDaysOff?.[staffName] || [];
                        return (
                          <div key={staffName} className="py-3 space-y-2">
                            <label className="flex items-center gap-2.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleStaffOnline(staffName)}
                                className="w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f]"
                              />
                              <span className="text-xs sm:text-sm font-bold text-[#1a2035]">
                                {staffName}
                              </span>
                            </label>
                            {isChecked && (
                              <div className="pl-6 flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                                  Riposo:
                                </span>
                                {DAY_LABELS.map((d) => {
                                  const isOff = daysOff.includes(d.key);
                                  return (
                                    <button
                                      key={d.key}
                                      type="button"
                                      onClick={() => toggleStaffDayOff(staffName, d.key)}
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                        isOff
                                          ? "bg-rose-50 text-rose-700 border border-rose-200/80"
                                          : "bg-slate-100/90 text-slate-600 hover:bg-slate-200/80"
                                      }`}
                                    >
                                      {d.short}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: PRENOTAZIONI & OMONIMI                                   */}
          {/* =============================================================== */}
          {activeSubTab === "requests" && (
            <div className="space-y-5">
              {/* Summary Strip + Filters */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200/80 rounded-3xl p-4 sm:p-5 shadow-2xs">
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { id: "all" as const, label: `Tutte (${requests.length})` },
                    {
                      id: "pending_approval" as const,
                      label: `Da approvare (${pendingApprovalCount})`,
                    },
                    {
                      id: "homonyms" as const,
                      label: `Possibili omonimi (${unresolvedHomonymCount})`,
                    },
                    { id: "confirmed" as const, label: "Confermate" },
                    { id: "closed" as const, label: "Rifiutate / Annullate" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setRequestStatusFilter(f.id)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        requestStatusFilter === f.id
                          ? "bg-[#1a3a8f] text-white shadow-2xs"
                          : "bg-slate-100/90 text-slate-600 hover:bg-[#eef2ff] hover:text-[#1a3a8f]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={requestsLoading}
                  onClick={() => loadRequests(selectedSalonId)}
                  className="min-h-[40px] px-4 py-2 rounded-2xl border border-slate-200/90 bg-white hover:bg-slate-50 active:scale-[0.98] text-xs font-bold uppercase tracking-wider text-[#1a2035] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto transition-all shadow-2xs"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-[#1a3a8f] ${
                      requestsLoading ? "animate-spin" : ""
                    }`}
                  />
                  <span>Aggiorna</span>
                </button>
              </div>

              {requestsLoading && requests.length === 0 ? (
                <div className="bg-white border border-slate-200/80 rounded-3xl p-12 flex items-center justify-center gap-2.5 text-slate-500 shadow-2xs">
                  <Loader2 className="w-5 h-5 animate-spin text-[#1a3a8f]" />
                  <span className="text-xs sm:text-sm font-semibold text-[#1a2035]">
                    Caricamento prenotazioni online...
                  </span>
                </div>
              ) : filteredRequests.length === 0 ? (
                <div className="bg-white border border-slate-200/80 rounded-3xl p-10 sm:p-12 text-center space-y-2.5 shadow-2xs">
                  <div className="w-12 h-12 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] mx-auto">
                    <Calendar className="w-6 h-6" />
                  </div>
                  <p className="text-sm sm:text-base font-bold text-[#1a2035]">
                    Nessuna prenotazione trovata in questa vista
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    Condividi il link o il QR Code dalla prima scheda per ricevere prenotazioni
                    online 24/7.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredRequests.map((reqItem) => {
                    const statusMeta = getStatusMeta(reqItem.status);
                    const baseSlot =
                      reqItem.baseSlotDurationMinutes || config?.slotDurationMinutes || 30;
                    const draft = approvalDrafts[reqItem.id] || {
                      slotMultiplier: 1,
                      staffName: reqItem.staffName,
                      time: reqItem.time,
                    };
                    const approvalErr = approvalErrors[reqItem.id];
                    const isBusy = actionBusyId === reqItem.id;
                    const showHomonymBanner =
                      reqItem.customerMatchStatus === "homonym_review" &&
                      !reqItem.homonymResolved &&
                      (reqItem.homonymCandidates?.length || 0) > 0 &&
                      (reqItem.status === "pending_approval" || reqItem.status === "confirmed");

                    return (
                      <div
                        key={reqItem.id}
                        className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xs"
                      >
                        {/* Top row */}
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums font-bold text-[#1a2035]">
                                {formatDateShort(reqItem.date)} ore {reqItem.time}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums font-semibold">
                                {reqItem.durationMinutes} min
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#1a3a8f]">
                                {reqItem.staffName}
                              </span>
                            </div>
                            <h3 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight">
                              {reqItem.customerFullName}
                            </h3>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1.5 tabular-nums font-medium">
                                <Phone className="w-3.5 h-3.5 text-[#1a3a8f]" />
                                {reqItem.customerPhone}
                              </span>
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <Mail className="w-3.5 h-3.5 text-[#1a3a8f]" />
                                {reqItem.customerEmail}
                              </span>
                            </div>
                          </div>

                          <div className="text-xs text-slate-500 sm:text-right bg-slate-50/80 border border-slate-200/70 rounded-2xl px-3.5 py-2.5 self-start">
                            <div className="font-bold text-[#1a2035]">
                              {reqItem.serviceNames.join(" + ")}
                            </div>
                            {reqItem.totalPrice > 0 && (
                              <div className="tabular-nums font-bold text-[#1a3a8f] mt-0.5">
                                € {reqItem.totalPrice.toFixed(2).replace(".", ",")}
                              </div>
                            )}
                          </div>
                        </div>

                        {reqItem.notes && (
                          <div className="text-xs text-slate-600 bg-slate-50/80 border border-slate-200/70 rounded-2xl px-4 py-3">
                            <strong className="text-[#1a2035]">Note cliente:</strong>{" "}
                            {reqItem.notes}
                          </div>
                        )}

                        {reqItem.rejectionReason && (
                          <div className="text-xs text-rose-700 bg-rose-50/80 border border-rose-200/80 rounded-2xl px-4 py-3">
                            <strong>Motivo rifiuto:</strong> {reqItem.rejectionReason}
                          </div>
                        )}

                        {/* HOMONYM ALERT BANNER */}
                        {showHomonymBanner && (
                          <div className="p-4 sm:p-5 rounded-2xl bg-amber-50/90 border border-amber-200/90 space-y-3">
                            <div className="flex items-start gap-2.5">
                              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                              <div className="text-xs text-amber-950 space-y-1">
                                <p className="font-bold">
                                  Possibile omonimo rilevato in rubrica
                                </p>
                                <p className="leading-relaxed text-amber-900">
                                  Per sicurezza non abbiamo sovrascritto nessun cliente esistente.
                                  Se si tratta di uno dei clienti qui sotto, uniscili in 1 click
                                  (aggiorneremo eventuali email/telefono mancanti e collegheremo
                                  l&apos;appuntamento).
                                </p>
                              </div>
                            </div>

                            <div className="space-y-2">
                              {reqItem.homonymCandidates?.map((cand) => (
                                <div
                                  key={cand.id}
                                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white border border-amber-200/80 rounded-2xl px-4 py-3 shadow-2xs"
                                >
                                  <div className="text-xs text-slate-700">
                                    <span className="font-bold text-[#1a2035]">{cand.name}</span>
                                    {" · "}
                                    <span className="tabular-nums">
                                      {cand.phone || "Nessun telefono"}
                                    </span>
                                    {" · "}
                                    <span>{cand.email || "Nessuna email"}</span>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      handleHomonymAction(reqItem.id, "merge", cand.id)
                                    }
                                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-all"
                                  >
                                    <UserCheck className="w-3.5 h-3.5" />
                                    <span>Unisci a questo cliente</span>
                                  </button>
                                </div>
                              ))}
                            </div>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleHomonymAction(reqItem.id, "dismiss")}
                              className="text-xs font-bold text-amber-950 underline cursor-pointer"
                            >
                              È una persona diversa: mantieni scheda separata
                            </button>
                          </div>
                        )}

                        {/* PENDING APPROVAL ACTION BAR */}
                        {reqItem.status === "pending_approval" && (
                          <div className="pt-4 border-t border-slate-100 space-y-3.5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div>
                                <label className={labelBaseClass}>
                                  Durata in agenda (multipli slot)
                                </label>
                                <select
                                  value={draft.slotMultiplier}
                                  onChange={(e) =>
                                    setApprovalDrafts((prev) => ({
                                      ...prev,
                                      [reqItem.id]: {
                                        ...draft,
                                        slotMultiplier: Number(e.target.value),
                                      },
                                    }))
                                  }
                                  className={`${inputBaseClass} tabular-nums`}
                                >
                                  {[1, 2, 3, 4, 5, 6].map((mult) => (
                                    <option key={mult} value={mult}>
                                      {mult} slot ({mult * baseSlot} min)
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className={labelBaseClass}>
                                  Operatore assegnato
                                </label>
                                <select
                                  value={draft.staffName}
                                  onChange={(e) =>
                                    setApprovalDrafts((prev) => ({
                                      ...prev,
                                      [reqItem.id]: { ...draft, staffName: e.target.value },
                                    }))
                                  }
                                  className={inputBaseClass}
                                >
                                  {Array.from(
                                    new Set([reqItem.staffName, ...availableStaff].filter(Boolean))
                                  ).map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className={labelBaseClass}>
                                  Orario inizio
                                </label>
                                <input
                                  type="time"
                                  value={draft.time}
                                  onChange={(e) =>
                                    setApprovalDrafts((prev) => ({
                                      ...prev,
                                      [reqItem.id]: { ...draft, time: e.target.value },
                                    }))
                                  }
                                  className={`${inputBaseClass} tabular-nums`}
                                />
                              </div>
                            </div>

                            {approvalErr && (
                              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 text-xs text-rose-800 space-y-2.5">
                                <p className="font-semibold leading-relaxed">
                                  {approvalErr.message}
                                </p>
                                {approvalErr.alternativeStaff &&
                                  approvalErr.alternativeStaff.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-bold">Assegna subito a:</span>
                                      {approvalErr.alternativeStaff.map((alt) => (
                                        <button
                                          key={alt}
                                          type="button"
                                          onClick={() => {
                                            setApprovalDrafts((prev) => ({
                                              ...prev,
                                              [reqItem.id]: { ...draft, staffName: alt },
                                            }));
                                            setApprovalErrors((prev) => {
                                              const c = { ...prev };
                                              delete c[reqItem.id];
                                              return c;
                                            });
                                          }}
                                          className="px-3 py-1 rounded-xl bg-white border border-rose-200 text-rose-900 font-bold hover:bg-rose-100 cursor-pointer transition-colors"
                                        >
                                          {alt}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                {approvalErr.outsideHours && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleApproveRequest(reqItem, true)}
                                    className="px-3.5 py-2 rounded-xl bg-rose-700 text-white font-bold uppercase tracking-wider hover:bg-rose-800 cursor-pointer transition-all"
                                  >
                                    Approva comunque fuori orario
                                  </button>
                                )}
                              </div>
                            )}

                            {rejectingId === reqItem.id ? (
                              <div className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-3">
                                <label className={labelBaseClass}>
                                  Messaggio opzionale per il cliente (inviato via email)
                                </label>
                                <input
                                  type="text"
                                  maxLength={400}
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  placeholder="Es. Per questi servizi serve più tempo, scegli un orario libero di mattina."
                                  className={inputBaseClass}
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRejectRequest(reqItem.id)}
                                    className="min-h-[42px] px-4 py-2 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold uppercase tracking-wider cursor-pointer transition-all shadow-2xs"
                                  >
                                    Conferma rifiuto e libera slot
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingId(null);
                                      setRejectReason("");
                                    }}
                                    className="min-h-[42px] px-4 py-2 rounded-2xl border border-slate-200/90 bg-white text-xs font-bold uppercase tracking-wider text-slate-600 hover:bg-slate-50 cursor-pointer transition-all"
                                  >
                                    Annulla
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleApproveRequest(reqItem, false)}
                                  className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer transition-all shadow-2xs"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4" />
                                  )}
                                  <span>Approva e invia conferma</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectingId(reqItem.id);
                                    setRejectReason("");
                                  }}
                                  className="min-h-[44px] px-4 py-2.5 rounded-2xl border border-slate-200/90 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-[#1a2035] text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                                >
                                  <XCircle className="w-4 h-4" />
                                  <span>Rifiuta</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
