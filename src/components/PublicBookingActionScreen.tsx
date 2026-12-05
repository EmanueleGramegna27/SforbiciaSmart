import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Phone,
  Scissors,
  XCircle,
} from "lucide-react";

interface PublicBookingActionScreenProps {
  mode: "confirm" | "cancel";
}

function formatItalianDate(dateStr?: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || "";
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

export default function PublicBookingActionScreen({ mode }: PublicBookingActionScreenProps) {
  const [token] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get("token") || "";
    } catch {
      return "";
    }
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrySlug, setRetrySlug] = useState<string>("");

  // Confirm mode state
  const [confirmResult, setConfirmResult] = useState<{
    mode: "auto" | "manual_approval";
    alreadyProcessed?: boolean;
    booking: {
      salonName: string;
      salonAddress?: string;
      salonPhone?: string;
      date: string;
      time: string;
      serviceNames: string[];
      staffName: string;
      cancelDeadlineHours?: number;
    };
  } | null>(null);

  // Cancel mode state
  const [cancelInfo, setCancelInfo] = useState<{
    alreadyCancelled: boolean;
    canCancel: boolean;
    cancelDeadlineHours: number;
    booking: {
      salonName: string;
      salonPhone?: string;
      slug?: string;
      date: string;
      time: string;
      serviceNames: string[];
      staffName: string;
    };
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelledSuccess, setCancelledSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError("Link non valido o incompleto.");
      return;
    }

    let active = true;

    if (mode === "confirm") {
      document.title = "Conferma prenotazione — SforbiciaSmart";
      const runConfirm = async () => {
        setLoading(true);
        setError(null);
        try {
          const res = await fetch("/api/public/booking/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          });
          const json = await res.json().catch(() => ({}));
          if (!active) return;
          if (!res.ok || !json?.success) {
            setError(json?.error || "Impossibile confermare la prenotazione.");
            if (json?.slug) setRetrySlug(String(json.slug));
            return;
          }
          setConfirmResult({
            mode: json.mode === "manual_approval" ? "manual_approval" : "auto",
            alreadyProcessed: Boolean(json.alreadyProcessed),
            booking: json.booking,
          });
        } catch {
          if (active) setError("Errore di connessione durante la conferma. Riprova.");
        } finally {
          if (active) setLoading(false);
        }
      };
      void runConfirm();
    } else {
      document.title = "Annulla prenotazione — SforbiciaSmart";
      const loadCancelInfo = async () => {
        setLoading(true);
        setError(null);
        try {
          const res = await fetch(
            `/api/public/booking/cancel-info?token=${encodeURIComponent(token)}`
          );
          const json = await res.json().catch(() => ({}));
          if (!active) return;
          if (!res.ok || !json?.success) {
            setError(json?.error || "Prenotazione non trovata.");
            return;
          }
          setCancelInfo(json);
          if (json.alreadyCancelled) {
            setCancelledSuccess(true);
          }
        } catch {
          if (active) setError("Errore di connessione. Riprova tra qualche istante.");
        } finally {
          if (active) setLoading(false);
        }
      };
      void loadCancelInfo();
    }

    return () => {
      active = false;
    };
  }, [mode, token]);

  const handleConfirmCancel = async () => {
    if (!token || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch("/api/public/booking/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setError(json?.error || "Impossibile annullare la prenotazione.");
        return;
      }
      setCancelledSuccess(true);
    } catch {
      setError("Errore di rete durante la disdetta.");
    } finally {
      setCancelling(false);
    }
  };

  const goToSalonBooking = (targetSlug: string) => {
    if (!targetSlug) return;
    window.history.pushState({}, "", `/prenota/${targetSlug}`);
    window.dispatchEvent(new Event("sforbicia:navigate"));
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] flex flex-col items-center justify-center p-6 font-sans gap-3">
        <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-center shadow-2xs">
          <Loader2 className="w-7 h-7 animate-spin text-[#1a3a8f]" />
        </div>
        <p className="text-xs sm:text-sm font-bold text-[#1a2035]">
          {mode === "confirm"
            ? "Verifica e conferma della prenotazione in corso..."
            : "Caricamento dettagli prenotazione..."}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] flex items-center justify-center p-4 sm:p-6 font-sans">
      <div className="max-w-lg w-full bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm">
        {/* Brand Top Bar */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
              <Scissors className="w-4 h-4" />
            </div>
            <span className="text-sm font-bold text-[#1a2035] tracking-tight">
              SforbiciaSmart
            </span>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/10 px-2.5 py-0.5 rounded-full">
            Prenotazioni Online
          </span>
        </div>

        {/* ERROR STATE */}
        {error && !confirmResult && !cancelInfo && (
          <div className="text-center space-y-4 py-2">
            <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-[#1a2035] tracking-tight">
              {mode === "confirm" ? "Conferma non riuscita" : "Operazione non disponibile"}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{error}</p>
            {retrySlug && (
              <button
                type="button"
                onClick={() => goToSalonBooking(retrySlug)}
                className="min-h-[46px] px-5 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white text-xs font-bold uppercase tracking-wider cursor-pointer transition-all shadow-2xs"
              >
                Prenota un altro orario
              </button>
            )}
          </div>
        )}

        {/* CONFIRM SUCCESS */}
        {mode === "confirm" && confirmResult && (
          <div className="space-y-5">
            <div
              className={`w-14 h-14 rounded-2xl border flex items-center justify-center ${
                confirmResult.mode === "manual_approval"
                  ? "bg-amber-50 border-amber-200/80 text-amber-700"
                  : "bg-emerald-50 border-emerald-200/80 text-emerald-700"
              }`}
            >
              {confirmResult.mode === "manual_approval" ? (
                <Clock className="w-7 h-7" />
              ) : (
                <CheckCircle2 className="w-7 h-7" />
              )}
            </div>

            <div className="space-y-1.5">
              <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">
                {confirmResult.mode === "manual_approval"
                  ? "Richiesta inviata al salone"
                  : "Prenotazione confermata"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {confirmResult.mode === "manual_approval"
                  ? `La tua email è stata verificata. ${confirmResult.booking.salonName} verificherà la richiesta e ti invierà l'email definitiva di conferma.`
                  : `Il tuo appuntamento da ${confirmResult.booking.salonName} è registrato in agenda. Ti abbiamo inviato un'email di riepilogo.`}
              </p>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 space-y-2.5 text-xs sm:text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 font-medium">Salone</span>
                <span className="font-bold text-[#1a2035] text-right">
                  {confirmResult.booking.salonName}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 font-medium">Data e ora</span>
                <span className="font-bold text-[#1a2035] text-right tabular-nums">
                  {formatItalianDate(confirmResult.booking.date)} · {confirmResult.booking.time}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 font-medium">Operatore</span>
                <span className="font-bold text-[#1a3a8f] text-right">
                  {confirmResult.booking.staffName}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 font-medium">Servizi</span>
                <span className="font-bold text-[#1a2035] text-right">
                  {confirmResult.booking.serviceNames.join(", ")}
                </span>
              </div>
              {confirmResult.booking.salonAddress && (
                <div className="pt-2 border-t border-slate-200/70 flex items-center gap-2 text-xs text-slate-600">
                  <MapPin className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                  <span>{confirmResult.booking.salonAddress}</span>
                </div>
              )}
              {confirmResult.booking.salonPhone && (
                <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
                  <Phone className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                  <span>{confirmResult.booking.salonPhone}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* CANCEL FLOW */}
        {mode === "cancel" && cancelInfo && (
          <div className="space-y-5">
            {cancelledSuccess ? (
              <div className="space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200/80 text-slate-700 flex items-center justify-center">
                  <XCircle className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">
                    Prenotazione annullata
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Il tuo appuntamento del{" "}
                    <strong className="text-[#1a2035]">
                      {formatItalianDate(cancelInfo.booking.date)}
                    </strong>{" "}
                    alle{" "}
                    <strong className="tabular-nums text-[#1a2035]">
                      {cancelInfo.booking.time}
                    </strong>{" "}
                    presso <strong className="text-[#1a2035]">{cancelInfo.booking.salonName}</strong>{" "}
                    è stato annullato e lo slot è stato liberato.
                  </p>
                </div>
                {cancelInfo.booking.slug && (
                  <button
                    type="button"
                    onClick={() => goToSalonBooking(cancelInfo.booking.slug!)}
                    className="min-h-[46px] px-5 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white text-xs font-bold uppercase tracking-wider cursor-pointer transition-all shadow-2xs"
                  >
                    Prenota un nuovo orario
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center">
                  <Calendar className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">
                    Vuoi annullare la prenotazione?
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600">
                    Verifica i dettagli qui sotto prima di procedere con la disdetta.
                  </p>
                </div>

                {error && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-xs sm:text-sm font-semibold text-rose-700">
                    {error}
                  </div>
                )}

                <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 space-y-2.5 text-xs sm:text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500 font-medium">Salone</span>
                    <span className="font-bold text-[#1a2035] text-right">
                      {cancelInfo.booking.salonName}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500 font-medium">Data e ora</span>
                    <span className="font-bold text-[#1a2035] text-right tabular-nums">
                      {formatItalianDate(cancelInfo.booking.date)} · {cancelInfo.booking.time}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500 font-medium">Operatore</span>
                    <span className="font-bold text-[#1a3a8f] text-right">
                      {cancelInfo.booking.staffName}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500 font-medium">Servizi</span>
                    <span className="font-bold text-[#1a2035] text-right">
                      {cancelInfo.booking.serviceNames.join(", ")}
                    </span>
                  </div>
                </div>

                {cancelInfo.canCancel ? (
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={handleConfirmCancel}
                    className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all shadow-2xs"
                  >
                    {cancelling ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Annullamento in corso...</span>
                      </>
                    ) : (
                      <span>Conferma disdetta prenotazione</span>
                    )}
                  </button>
                ) : (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200/80 text-xs sm:text-sm text-amber-950 space-y-1.5">
                    <p className="font-bold">Disdetta online non più disponibile</p>
                    <p className="text-xs leading-relaxed text-amber-900">
                      {cancelInfo.cancelDeadlineHours > 0
                        ? `La disdetta autonoma è consentita fino a ${cancelInfo.cancelDeadlineHours} ore prima dell'appuntamento.`
                        : "La disdetta online non è abilitata per questo salone."}{" "}
                      {cancelInfo.booking.salonPhone
                        ? `Contatta direttamente il salone al numero ${cancelInfo.booking.salonPhone}.`
                        : "Contatta direttamente il salone."}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
