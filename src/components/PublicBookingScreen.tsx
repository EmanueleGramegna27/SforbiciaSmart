import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Globe,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Scissors,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";

interface PublicSalonPayload {
  salon: {
    id: string;
    name: string;
    address: string;
    phone: string;
  };
  config: {
    slug: string;
    timezone: string;
    slotDurationMinutes: number;
    bufferMinutes: number;
    minAdvanceHours: number;
    maxAdvanceDays: number;
    cancelDeadlineHours: number;
    confirmationMode: "auto" | "manual_approval";
    holdDurationMinutes: number;
    maxServicesPerBooking: number;
    allowAnyStaff: boolean;
    showPrices: boolean;
    welcomeMessage: string;
    privacyPolicyUrl: string;
  };
  services: Array<{
    id: string;
    name: string;
    categoryName: string;
    price: number | null;
  }>;
  staff: string[];
  todayDateStr: string;
  maxDateStr: string;
  calendarDays: Array<{ date: string; isOpen: boolean }>;
}

interface ComputedSlot {
  time: string;
  availableStaff: string[];
}

interface PublicBookingScreenProps {
  slug: string;
}

function formatDateChip(dateStr: string): { weekday: string; day: string; month: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return {
    weekday: new Intl.DateTimeFormat("it-IT", { weekday: "short", timeZone: "UTC" })
      .format(dt)
      .replace(".", ""),
    day: String(d).padStart(2, "0"),
    month: new Intl.DateTimeFormat("it-IT", { month: "short", timeZone: "UTC" })
      .format(dt)
      .replace(".", ""),
  };
}

function formatDateFull(dateStr: string): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("it-IT", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export default function PublicBookingScreen({ slug }: PublicBookingScreenProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<PublicSalonPayload | null>(null);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [selectedStaff, setSelectedStaff] = useState<string>("any");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedTime, setSelectedTime] = useState<string>("");

  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [slots, setSlots] = useState<ComputedSlot[]>([]);
  const [isClosedDay, setIsClosedDay] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [honeypot, setHoneypot] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [holdResult, setHoldResult] = useState<{
    holdExpiresAt: string;
    holdDurationMinutes: number;
    requiresSalonApproval: boolean;
    assignedStaff: string;
  } | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  // Load salon public booking config
  useEffect(() => {
    let active = true;
    const loadSalon = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(`/api/public/booking/salon/${encodeURIComponent(slug)}`);
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !json?.success) {
          setLoadError(
            json?.error || "Questa pagina di prenotazione non è attiva o non esiste."
          );
          return;
        }
        const payload = json as PublicSalonPayload;
        setData(payload);
        document.title = `Prenota da ${payload.salon.name} — SforbiciaSmart`;
        setSelectedStaff(
          payload.config.allowAnyStaff ? "any" : payload.staff[0] || "any"
        );
        const firstOpenDay =
          payload.calendarDays.find((d) => d.isOpen)?.date || payload.todayDateStr;
        setSelectedDate(firstOpenDay);
      } catch {
        if (active) {
          setLoadError("Errore di connessione. Riprova tra qualche istante.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadSalon();
    return () => {
      active = false;
    };
  }, [slug]);

  // Load available slots when date or staff changes
  useEffect(() => {
    if (!data || !selectedDate) return;
    let active = true;
    const loadSlots = async () => {
      setSlotsLoading(true);
      setSlotsError(null);
      setSelectedTime("");
      try {
        const params = new URLSearchParams({
          date: selectedDate,
          staff: selectedStaff || "any",
        });
        const res = await fetch(
          `/api/public/booking/slots/${encodeURIComponent(data.config.slug)}?${params.toString()}`
        );
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !json?.success) {
          setSlotsError(json?.error || "Impossibile caricare gli orari.");
          setSlots([]);
          return;
        }
        setSlots(Array.isArray(json.slots) ? json.slots : []);
        setIsClosedDay(Boolean(json.isClosedDay));
      } catch {
        if (active) {
          setSlotsError("Errore di rete nel caricamento degli orari.");
          setSlots([]);
        }
      } finally {
        if (active) setSlotsLoading(false);
      }
    };
    void loadSlots();
    return () => {
      active = false;
    };
  }, [data, selectedDate, selectedStaff]);

  // Countdown timer for active email-verification hold
  useEffect(() => {
    if (!holdResult?.holdExpiresAt) return;
    const tick = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(holdResult.holdExpiresAt).getTime() - Date.now()) / 1000)
      );
      setRemainingSeconds(diff);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [holdResult]);

  const servicesByCategory = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, PublicSalonPayload["services"]>();
    for (const s of data.services) {
      const cat = s.categoryName || "Servizi";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(s);
    }
    return Array.from(map.entries());
  }, [data]);

  const selectedServices = useMemo(() => {
    if (!data) return [];
    const set = new Set(selectedServiceIds);
    return data.services.filter((s) => set.has(s.id));
  }, [data, selectedServiceIds]);

  const totalPrice = useMemo(() => {
    return selectedServices.reduce((sum, s) => sum + Number(s.price || 0), 0);
  }, [selectedServices]);

  const toggleService = (serviceId: string) => {
    if (!data) return;
    setSelectedServiceIds((prev) => {
      if (prev.includes(serviceId)) {
        return prev.filter((id) => id !== serviceId);
      }
      const limit = data.config.maxServicesPerBooking;
      if (limit > 0 && prev.length >= limit) {
        return prev;
      }
      return [...prev, serviceId];
    });
  };

  const canProceedFromStep = (currentStep: number): boolean => {
    if (currentStep === 1) return selectedServiceIds.length > 0;
    if (currentStep === 2) return Boolean(selectedStaff);
    if (currentStep === 3) return Boolean(selectedDate && selectedTime);
    if (currentStep === 4) {
      return (
        firstName.trim().length > 0 &&
        lastName.trim().length > 0 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
        phone.trim().length >= 6 &&
        privacyAccepted
      );
    }
    return false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || submitting) return;
    setSubmitError(null);

    if (!canProceedFromStep(4)) {
      setSubmitError("Compila tutti i campi obbligatori e accetta l'informativa privacy.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/public/booking/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: data.config.slug,
          serviceIds: selectedServiceIds,
          staffName: selectedStaff,
          date: selectedDate,
          time: selectedTime,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          notes: notes.trim(),
          privacyAccepted: true,
          website: honeypot,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setSubmitError(json?.error || "Impossibile completare la richiesta. Riprova.");
        if (res.status === 409) {
          setStep(3);
          setSelectedTime("");
        }
        return;
      }
      setHoldResult({
        holdExpiresAt: json.holdExpiresAt,
        holdDurationMinutes: json.holdDurationMinutes || data.config.holdDurationMinutes || 15,
        requiresSalonApproval: Boolean(json.requiresSalonApproval),
        assignedStaff: json.assignedStaff || selectedStaff,
      });
    } catch {
      setSubmitError("Errore di connessione. Verifica la rete e riprova.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputBaseClass =
    "w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-2xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] transition-all";
  const labelBaseClass =
    "block text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5";

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] flex flex-col items-center justify-center p-6 font-sans gap-3">
        <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-center shadow-2xs">
          <Loader2 className="w-7 h-7 animate-spin text-[#1a3a8f]" />
        </div>
        <p className="text-xs sm:text-sm font-bold text-[#1a2035]">
          Caricamento prenotazione online...
        </p>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full bg-white border border-slate-200/80 rounded-3xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-[#1a2035] tracking-tight">
            Prenotazione non disponibile
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
            {loadError || "Questa pagina di prenotazione non è al momento attiva."}
          </p>
        </div>
      </div>
    );
  }

  if (holdResult) {
    const mins = Math.floor(remainingSeconds / 60);
    const secs = remainingSeconds % 60;
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] flex items-center justify-center p-4 sm:p-6 font-sans">
        <div className="max-w-lg w-full bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] flex items-center justify-center shadow-2xs">
              <Mail className="w-7 h-7" />
            </div>
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-3 py-1 rounded-full">
              Verifica Email Richiesta
            </span>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">
              Conferma dalla tua email
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Abbiamo inviato un link di conferma a{" "}
              <strong className="text-[#1a2035]">{email.trim().toLowerCase()}</strong>. Apri
              l&apos;email e clicca su <strong>Conferma prenotazione</strong> per completare{" "}
              {holdResult.requiresSalonApproval
                ? "la richiesta al salone"
                : "l'appuntamento in agenda"}
              .
            </p>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 space-y-2.5 text-xs sm:text-sm text-slate-700">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 font-medium">Salone</span>
              <span className="font-bold text-[#1a2035] text-right">{data.salon.name}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 font-medium">Data e ora</span>
              <span className="font-bold text-[#1a2035] text-right tabular-nums">
                {formatDateFull(selectedDate)} · {selectedTime}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 font-medium">Operatore</span>
              <span className="font-bold text-[#1a3a8f] text-right">
                {holdResult.assignedStaff}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 font-medium">Servizi</span>
              <span className="font-bold text-[#1a2035] text-right">
                {selectedServices.map((s) => s.name).join(", ")}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between bg-amber-50 border border-amber-200/80 rounded-2xl px-4 py-3 text-xs sm:text-sm">
            <span className="text-amber-950 font-bold">Orario bloccato ancora per</span>
            <span className="font-mono font-bold text-amber-950 tabular-nums text-base">
              {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
            </span>
          </div>

          {holdResult.requiresSalonApproval && (
            <p className="text-xs text-slate-500 leading-relaxed">
              Dopo la verifica della tua email, il salone confermerà l&apos;orario richiesto e
              riceverai l&apos;email definitiva di conferma.
            </p>
          )}

          <p className="text-xs text-slate-400">
            Non vedi l&apos;email? Controlla anche la cartella Spam o Promozioni.
          </p>
        </div>
      </div>
    );
  }

  const stepsMeta = [
    { id: 1 as const, label: "Servizi" },
    { id: 2 as const, label: "Operatore" },
    { id: 3 as const, label: "Data e Ora" },
    { id: 4 as const, label: "I tuoi dati" },
  ];

  const maxServices = data.config.maxServicesPerBooking;

  return (
    <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans pb-28 lg:pb-12">
      {/* SforbiciaSmart Public Header */}
      <header className="bg-white border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f] shrink-0 shadow-2xs">
              <Scissors className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2 py-0.5 rounded-full">
                  <Globe className="w-3 h-3" />
                  Prenotazione Online 24/7
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-[#1a2035] tracking-tight truncate mt-0.5">
                {data.salon.name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-0.5">
                {data.salon.address && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                    <span>{data.salon.address}</span>
                  </span>
                )}
                {data.salon.phone && (
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                    <span>{data.salon.phone}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50 border border-slate-200/80 px-3 py-1.5 rounded-full self-start sm:self-center shrink-0">
            Fuso {data.config.timezone}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 sm:pt-8">
        {data.config.welcomeMessage && (
          <div className="mb-6 bg-white border border-slate-200/80 rounded-3xl px-5 py-4 text-xs sm:text-sm text-slate-600 leading-relaxed shadow-2xs">
            {data.config.welcomeMessage}
          </div>
        )}

        {/* Step Indicator */}
        <nav aria-label="Fasi prenotazione" className="mb-6">
          <div className="grid grid-cols-4 gap-2 bg-white border border-slate-200/80 rounded-3xl p-2 shadow-2xs">
            {stepsMeta.map((s) => {
              const isActive = step === s.id;
              const isDone = step > s.id;
              const isClickable =
                s.id < step ||
                (s.id === 2 && canProceedFromStep(1)) ||
                (s.id === 3 && canProceedFromStep(1) && canProceedFromStep(2)) ||
                (s.id === 4 &&
                  canProceedFromStep(1) &&
                  canProceedFromStep(2) &&
                  canProceedFromStep(3));

              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={!isClickable}
                  onClick={() => isClickable && setStep(s.id)}
                  className={`min-h-[44px] px-2 py-2 rounded-2xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    isActive
                      ? "bg-[#1a3a8f] text-white shadow-2xs"
                      : isDone
                      ? "bg-[#eef2ff] text-[#1a3a8f] hover:bg-[#e0e7ff] cursor-pointer"
                      : "text-slate-400 cursor-not-allowed"
                  }`}
                >
                  <span className="tabular-nums">
                    {isDone ? <Check className="w-3.5 h-3.5" /> : `${s.id}.`}
                  </span>
                  <span className="truncate">{s.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left / Main Step Canvas */}
          <div className="lg:col-span-8 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 space-y-5 shadow-2xs">
            {/* STEP 1: MULTI-SERVICE SELECTION */}
            {step === 1 && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                      Cosa vuoi fare?
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                      Seleziona uno o più servizi per la tua prenotazione
                      {maxServices > 0 ? ` (massimo ${maxServices})` : ""}.
                    </p>
                  </div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-3 py-1 rounded-full tabular-nums self-start sm:self-center">
                    {selectedServiceIds.length} selezionat
                    {selectedServiceIds.length === 1 ? "o" : "i"}
                  </span>
                </div>

                {data.services.length === 0 ? (
                  <p className="text-xs sm:text-sm text-slate-500 py-8 text-center">
                    Nessun servizio prenotabile online al momento.
                  </p>
                ) : (
                  <div className="space-y-6">
                    {servicesByCategory.map(([catName, items]) => (
                      <div key={catName} className="space-y-2.5">
                        <h3 className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {catName}
                        </h3>
                        <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden">
                          {items.map((service) => {
                            const selected = selectedServiceIds.includes(service.id);
                            const disabledByLimit =
                              !selected &&
                              maxServices > 0 &&
                              selectedServiceIds.length >= maxServices;
                            return (
                              <button
                                key={service.id}
                                type="button"
                                disabled={disabledByLimit}
                                onClick={() => toggleService(service.id)}
                                className={`w-full min-h-[56px] px-4 py-3.5 text-left flex items-center justify-between gap-4 transition-all ${
                                  selected
                                    ? "bg-[#eef2ff]/70"
                                    : disabledByLimit
                                    ? "bg-slate-50 opacity-50 cursor-not-allowed"
                                    : "bg-white hover:bg-slate-50/80 cursor-pointer"
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className={`w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                                      selected
                                        ? "bg-[#1a3a8f] border-[#1a3a8f] text-white"
                                        : "border-slate-300 bg-white"
                                    }`}
                                  >
                                    {selected && <Check className="w-3.5 h-3.5" />}
                                  </span>
                                  <span className="text-sm font-bold text-[#1a2035] truncate">
                                    {service.name}
                                  </span>
                                </div>
                                {data.config.showPrices && service.price !== null && (
                                  <span className="text-sm font-bold text-[#1a3a8f] tabular-nums shrink-0">
                                    € {service.price.toFixed(2).replace(".", ",")}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* STEP 2: STAFF SELECTION */}
            {step === 2 && (
              <>
                <div className="pb-4 border-b border-slate-100">
                  <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                    Con chi preferisci?
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Scegli il tuo operatore di fiducia oppure il primo disponibile.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {data.config.allowAnyStaff && (
                    <button
                      type="button"
                      onClick={() => setSelectedStaff("any")}
                      className={`min-h-[72px] p-4 rounded-2xl border text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                        selectedStaff === "any"
                          ? "border-[#1a3a8f] bg-[#eef2ff]/60 shadow-2xs"
                          : "border-slate-200/80 bg-white hover:bg-slate-50/80"
                      }`}
                    >
                      <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] flex items-center justify-center shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[#1a2035]">
                          Primo disponibile
                        </div>
                        <div className="text-xs text-slate-500">
                          Mostra tutti gli orari liberi del salone
                        </div>
                      </div>
                    </button>
                  )}

                  {data.staff.map((staffName) => {
                    const isSelected = selectedStaff === staffName;
                    return (
                      <button
                        key={staffName}
                        type="button"
                        onClick={() => setSelectedStaff(staffName)}
                        className={`min-h-[72px] p-4 rounded-2xl border text-left flex items-center gap-3.5 transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#1a3a8f] bg-[#eef2ff]/60 shadow-2xs"
                            : "border-slate-200/80 bg-white hover:bg-slate-50/80"
                        }`}
                      >
                        <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] font-bold text-sm flex items-center justify-center shrink-0">
                          {staffName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[#1a2035] truncate">
                            {staffName}
                          </div>
                          <div className="text-xs text-slate-500">
                            Solo gli orari realmente liberi
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* STEP 3: DATE & AVAILABLE SLOTS */}
            {step === 3 && (
              <>
                <div className="pb-4 border-b border-slate-100">
                  <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                    Scegli data e orario
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Mostriamo solo gli orari effettivamente liberi per{" "}
                    <strong className="text-[#1a2035]">
                      {selectedStaff === "any" ? "almeno un operatore" : selectedStaff}
                    </strong>
                    .
                  </p>
                </div>

                {/* Date Scroller + Native Date Picker Fallback */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="booking-date-input" className={labelBaseClass}>
                      Seleziona Giorno
                    </label>
                    <input
                      id="booking-date-input"
                      type="date"
                      value={selectedDate}
                      min={data.todayDateStr}
                      max={data.maxDateStr}
                      onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                      className="text-base sm:text-xs font-bold border border-slate-200/90 rounded-xl px-3 py-1.5 text-[#1a2035] bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f]"
                    />
                  </div>

                  <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
                    {data.calendarDays.slice(0, 21).map((dayItem) => {
                      const chip = formatDateChip(dayItem.date);
                      const isSel = selectedDate === dayItem.date;
                      return (
                        <button
                          key={dayItem.date}
                          type="button"
                          disabled={!dayItem.isOpen}
                          onClick={() => setSelectedDate(dayItem.date)}
                          className={`min-w-[66px] min-h-[72px] px-2.5 py-2 rounded-2xl border flex flex-col items-center justify-center shrink-0 transition-all ${
                            isSel
                              ? "bg-[#1a3a8f] border-[#1a3a8f] text-white shadow-2xs"
                              : dayItem.isOpen
                              ? "bg-white border-slate-200/80 text-[#1a2035] hover:bg-slate-50 cursor-pointer"
                              : "bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed"
                          }`}
                        >
                          <span className="text-[10px] font-bold uppercase tracking-wider">
                            {chip.weekday}
                          </span>
                          <span className="text-lg font-bold tabular-nums leading-tight mt-0.5">
                            {chip.day}
                          </span>
                          <span className="text-[10px] font-semibold capitalize">
                            {chip.month}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Available Time Slots */}
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <span className={labelBaseClass}>
                      Orari disponibili · {formatDateFull(selectedDate)}
                    </span>
                  </div>

                  {slotsLoading ? (
                    <div className="py-10 flex items-center justify-center gap-2.5 text-xs sm:text-sm font-semibold text-slate-500">
                      <Loader2 className="w-5 h-5 animate-spin text-[#1a3a8f]" />
                      <span>Verifica disponibilità in tempo reale...</span>
                    </div>
                  ) : slotsError ? (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 text-xs sm:text-sm font-semibold text-rose-700">
                      {slotsError}
                    </div>
                  ) : slots.length === 0 ? (
                    <div className="py-8 px-4 rounded-2xl bg-slate-50/80 border border-slate-200/70 text-center space-y-1">
                      <p className="text-sm font-bold text-[#1a2035]">
                        {isClosedDay
                          ? "Il salone è chiuso in questa data."
                          : "Nessun orario libero per questo giorno."}
                      </p>
                      <p className="text-xs text-slate-500">
                        Prova a selezionare un altro giorno
                        {selectedStaff !== "any" && data.config.allowAnyStaff
                          ? " oppure scegli 'Primo disponibile'."
                          : "."}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                      {slots.map((slot) => {
                        const isSel = selectedTime === slot.time;
                        return (
                          <button
                            key={slot.time}
                            type="button"
                            onClick={() => setSelectedTime(slot.time)}
                            className={`min-h-[46px] px-3 py-2.5 rounded-2xl border text-xs sm:text-sm font-bold tabular-nums transition-all cursor-pointer ${
                              isSel
                                ? "bg-[#1a3a8f] border-[#1a3a8f] text-white shadow-2xs"
                                : "bg-white border-slate-200/80 text-[#1a2035] hover:border-[#1a3a8f]/40 hover:bg-[#eef2ff]/40"
                            }`}
                          >
                            {slot.time}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* STEP 4: CUSTOMER DETAILS & PRIVACY */}
            {step === 4 && (
              <form id="public-booking-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="pb-4 border-b border-slate-100">
                  <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                    I tuoi dati
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Nessuna registrazione richiesta. Ti invieremo un&apos;email per confermare
                    l&apos;appuntamento.
                  </p>
                </div>

                {submitError && (
                  <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 text-xs sm:text-sm font-semibold text-rose-700 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* Honeypot anti-bot field (hidden from human users) */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="booking-website">Website</label>
                  <input
                    id="booking-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="bk-first-name" className={labelBaseClass}>
                      Nome *
                    </label>
                    <input
                      id="bk-first-name"
                      type="text"
                      required
                      maxLength={60}
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Es. Marco"
                      className={inputBaseClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="bk-last-name" className={labelBaseClass}>
                      Cognome *
                    </label>
                    <input
                      id="bk-last-name"
                      type="text"
                      required
                      maxLength={60}
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Es. Rossi"
                      className={inputBaseClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="bk-email" className={labelBaseClass}>
                      Email (per link di conferma) *
                    </label>
                    <input
                      id="bk-email"
                      type="email"
                      required
                      maxLength={128}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@esempio.it"
                      className={inputBaseClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="bk-phone" className={labelBaseClass}>
                      Numero di telefono *
                    </label>
                    <input
                      id="bk-phone"
                      type="tel"
                      required
                      maxLength={32}
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Es. 333 1234567"
                      className={inputBaseClass}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="bk-notes" className={labelBaseClass}>
                    Note per il salone (facoltativo)
                  </label>
                  <textarea
                    id="bk-notes"
                    rows={3}
                    maxLength={400}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Eventuali preferenze o richieste particolari..."
                    className="w-full px-3.5 py-2.5 text-base sm:text-xs font-semibold text-[#1a2035] border border-slate-200/90 rounded-2xl bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f] transition-all resize-none"
                  />
                </div>

                <label className="flex items-start gap-3 p-4 rounded-2xl bg-slate-50/80 border border-slate-200/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={privacyAccepted}
                    onChange={(e) => setPrivacyAccepted(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#1a3a8f] focus:ring-[#1a3a8f] shrink-0"
                  />
                  <span className="text-xs text-slate-600 leading-relaxed">
                    Ho preso visione dell&apos;informativa privacy e autorizzo{" "}
                    <strong className="text-[#1a2035]">{data.salon.name}</strong> (Titolare del
                    trattamento) a trattare i miei dati esclusivamente per gestire la prenotazione
                    (Art. 6.1.b GDPR), con supporto tecnico di SforbiciaSmart (Responsabile del
                    trattamento).
                    {data.config.privacyPolicyUrl && (
                      <>
                        {" "}
                        <a
                          href={data.config.privacyPolicyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#1a3a8f] underline font-bold"
                        >
                          Informativa del salone
                        </a>
                      </>
                    )}
                    {" · "}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#1a3a8f] underline font-bold"
                    >
                      Privacy SforbiciaSmart
                    </a>
                  </span>
                </label>

                <div className="hidden lg:flex items-center justify-between pt-3">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="min-h-[44px] px-4 py-2.5 rounded-2xl border border-slate-200/90 bg-white text-xs font-bold uppercase tracking-wider text-[#1a2035] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Indietro</span>
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !canProceedFromStep(4)}
                    className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-all shadow-2xs"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Invio email di conferma...</span>
                      </>
                    ) : (
                      <>
                        <Mail className="w-4 h-4" />
                        <span>Invia link di conferma email</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* Desktop Back / Next Footer for Steps 1–3 */}
            {step < 4 && (
              <div className="hidden lg:flex items-center justify-between pt-4 border-t border-slate-100">
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={() => setStep((step - 1) as 1 | 2 | 3)}
                    className="min-h-[44px] px-4 py-2.5 rounded-2xl border border-slate-200/90 bg-white text-xs font-bold uppercase tracking-wider text-[#1a2035] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Indietro</span>
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="button"
                  disabled={!canProceedFromStep(step)}
                  onClick={() => setStep((step + 1) as 2 | 3 | 4)}
                  className="min-h-[46px] px-6 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] disabled:opacity-40 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs"
                >
                  <span>Continua</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Live Summary Card */}
          <aside className="lg:col-span-4 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 space-y-4 lg:sticky lg:top-6 shadow-2xs">
            <h3 className="text-sm font-bold text-[#1a2035] uppercase tracking-wider pb-3 border-b border-slate-100">
              Riepilogo prenotazione
            </h3>

            <div className="space-y-3.5 text-xs sm:text-sm">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center shrink-0">
                  <Scissors className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Servizi
                  </div>
                  {selectedServices.length === 0 ? (
                    <div className="text-slate-400 font-medium mt-0.5">
                      Nessun servizio scelto
                    </div>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {selectedServices.map((s) => (
                        <li
                          key={s.id}
                          className="flex justify-between gap-2 text-[#1a2035] font-bold"
                        >
                          <span className="truncate">{s.name}</span>
                          {data.config.showPrices && s.price !== null && (
                            <span className="tabular-nums text-[#1a3a8f] shrink-0">
                              € {s.price.toFixed(2).replace(".", ",")}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Operatore
                  </div>
                  <div className="font-bold text-[#1a2035] mt-0.5">
                    {selectedStaff === "any" ? "Primo disponibile" : selectedStaff}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Data e ora
                  </div>
                  <div className="font-bold text-[#1a2035] tabular-nums mt-0.5">
                    {selectedDate && selectedTime
                      ? `${formatDateFull(selectedDate)} · ${selectedTime}`
                      : "Da selezionare"}
                  </div>
                </div>
              </div>

              {data.config.showPrices && selectedServices.length > 0 && (
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between font-bold text-[#1a2035]">
                  <span className="text-xs uppercase tracking-wider text-slate-500">
                    Totale stimato
                  </span>
                  <span className="tabular-nums text-base text-[#1a3a8f]">
                    € {totalPrice.toFixed(2).replace(".", ",")}
                  </span>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-500">
              <div className="flex items-start gap-2">
                <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1a3a8f]" />
                <span>
                  Lo slot viene riservato per {data.config.holdDurationMinutes} min fino al click
                  di conferma via email.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1a3a8f]" />
                <span>
                  {data.config.confirmationMode === "manual_approval"
                    ? "Dopo la verifica email il salone confermerà l'appuntamento."
                    : "Conferma immediata al click del link ricevuto via email."}
                </span>
              </div>
            </div>
          </aside>
        </div>
      </main>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/80 px-4 py-3 flex items-center gap-3 shadow-sm">
        {step > 1 && (
          <button
            type="button"
            onClick={() => setStep((step - 1) as 1 | 2 | 3)}
            className="min-h-[46px] px-3.5 rounded-2xl border border-slate-200/90 bg-white text-xs font-bold uppercase tracking-wider text-[#1a2035] flex items-center justify-center shrink-0"
            aria-label="Torna allo step precedente"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {step < 4 ? (
          <button
            type="button"
            disabled={!canProceedFromStep(step)}
            onClick={() => setStep((step + 1) as 2 | 3 | 4)}
            className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#1a3a8f] disabled:opacity-40 text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-2xs"
          >
            <span>Continua</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="submit"
            form="public-booking-form"
            disabled={submitting || !canProceedFromStep(4)}
            className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#1a3a8f] disabled:opacity-40 text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 shadow-2xs"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Invio in corso...</span>
              </>
            ) : (
              <>
                <Mail className="w-4 h-4" />
                <span>Invia conferma email</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
