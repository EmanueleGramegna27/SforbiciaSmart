import React, { useState, useEffect } from "react";
import {
  CheckCircle2,
  XCircle,
  Sparkles,
  Scissors,
  Calendar,
  User,
  Timer,
  MapPin,
} from "lucide-react";

interface WaitlistClaimScreenProps {
  token: string;
  entryId?: string | null;
}

export default function WaitlistClaimScreen({ token, entryId }: WaitlistClaimScreenProps) {
  const [loading, setLoading] = useState(true);
  const [offer, setOffer] = useState<any | null>(null);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [confirmedData, setConfirmedData] = useState<any | null>(null);
  const [declined, setDeclined] = useState(false);

  // Fetch offer details strictly via backend API (protects collection privacy & checks per-staff conflicts)
  useEffect(() => {
    let active = true;

    async function loadOffer() {
      try {
        const res = await fetch(`/api/waitlist/offer/${encodeURIComponent(token)}`);
        const resData = await res.json();
        if (!active) return;

        if (resData.success && resData.offer) {
          const o = resData.offer;
          setOffer({
            ...o,
            currentAppointmentDate: o.linkedAppointmentDate || null,
            currentAppointmentTime: o.linkedAppointmentTime || null,
          });
          setRemainingSeconds(o.remainingSeconds || 0);
          if ((o.remainingSeconds || 0) <= 0) {
            setErrorReason("EXPIRED");
          }
        } else {
          setErrorReason(resData.reason || "NOT_FOUND");
        }
      } catch (err) {
        console.error("Failed to fetch waitlist offer:", err);
        if (active) setErrorReason("ERROR");
      } finally {
        if (active) setLoading(false);
      }
    }

    loadOffer();

    return () => {
      active = false;
    };
  }, [token, entryId]);

  // Live timer tick
  useEffect(() => {
    if (remainingSeconds <= 0) {
      if (offer && !confirmedData && !declined) {
        setErrorReason("EXPIRED");
      }
      return;
    }

    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          setErrorReason("EXPIRED");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [remainingSeconds, offer, confirmedData, declined]);

  // Handle atomic Claim via backend Firestore transaction
  const handleClaim = async () => {
    if (!token) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/waitlist/claim/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (data.success && data.appointment) {
        setConfirmedData(data);
      } else {
        setErrorReason(data.reason || "ERROR");
      }
    } catch (err: any) {
      console.error("Error claiming slot:", err);
      setErrorReason("ERROR");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Decline via backend API
  const handleDecline = async () => {
    if (!token) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/waitlist/decline/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (data.success) {
        setDeclined(true);
      } else {
        setErrorReason("ERROR");
      }
    } catch (err) {
      console.error("Error declining slot:", err);
      setErrorReason("ERROR");
    } finally {
      setSubmitting(false);
    }
  };

  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;

  // 1. Loading State
  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-8 max-w-md w-full text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 border-3 border-[#1a3a8f] border-t-transparent rounded-full animate-spin mx-auto" />
          <h2 className="text-lg font-bold text-[#1a2035] tracking-tight">
            Caricamento disponibilità...
          </h2>
          <p className="text-slate-500 text-xs leading-relaxed">
            Stiamo verificando lo slot in tempo reale con il salone.
          </p>
        </div>
      </div>
    );
  }

  // 2. Confirmed Success State
  if (confirmedData) {
    const appt = confirmedData.appointment;
    const freed = confirmedData.freedFutureSlot;

    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 max-w-md w-full text-center space-y-6 shadow-sm animate-fadeIn">
          <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/80 flex items-center justify-center mx-auto shadow-2xs">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full">
              Conferma Immediata
            </span>
            <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">
              Posto Confermato!
            </h1>
            <p className="text-slate-500 text-xs">
              Ti aspettiamo da{" "}
              <strong className="text-[#1a2035]">
                {confirmedData.salonName || offer?.salonName}
              </strong>
            </p>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 text-left space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium">Trattamento</span>
              <span className="font-bold text-[#1a2035]">{appt.serviceName}</span>
            </div>
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium">Giorno &amp; Ora</span>
              <span className="font-bold font-mono text-emerald-700 text-sm tabular-nums">
                {appt.date} • ore {appt.time}
              </span>
            </div>
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium">Operatore</span>
              <span className="font-bold text-[#1a3a8f]">
                {appt.staffName || "Staff Salone"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Prezzo Listino</span>
              <span className="font-mono font-bold text-[#1a2035] tabular-nums">
                €{appt.price?.toFixed(2)}
              </span>
            </div>
          </div>

          {freed && (
            <div className="bg-[#eef2ff]/80 border border-[#1a3a8f]/15 rounded-2xl p-3.5 text-left text-xs text-slate-700">
              <p className="font-bold text-[#1a3a8f]">💡 Vecchio appuntamento liberato:</p>
              <p className="mt-0.5 leading-relaxed">
                La tua precedente prenotazione del{" "}
                <strong className="text-[#1a2035]">
                  {freed.date} ore {freed.time}
                </strong>{" "}
                è stata automaticamente annullata per fare spazio al nuovo orario.
              </p>
            </div>
          )}

          <div className="pt-1 text-xs text-slate-400 space-y-2">
            <p>A presto! In caso di ritardo o necessità contatta direttamente il salone.</p>
            <p className="text-[10px]">
              Gestito con{" "}
              <a
                href="https://sforbiciasmart.app"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#1a3a8f] hover:underline"
              >
                SforbiciaSmart
              </a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 3. Declined State
  if (declined) {
    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-8 max-w-md w-full text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200/80 flex items-center justify-center mx-auto text-slate-500">
            <XCircle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-[#1a2035] tracking-tight">Offerta Rifiutata</h2>
          <p className="text-slate-600 text-xs sm:text-sm leading-relaxed">
            Nessun problema! Se avevi già un appuntamento prenotato in precedenza, rimane{" "}
            <strong className="text-[#1a2035]">valido e confermato al 100%</strong>.
          </p>
        </div>
      </div>
    );
  }

  // 4. Unavailable / Already Claimed / Expired State
  if (errorReason) {
    const isAlreadyClaimed = errorReason === "ALREADY_CLAIMED";
    const isSlotTaken = errorReason === "SLOT_TAKEN";
    const isExpired = errorReason === "EXPIRED";
    const isDeclined = errorReason === "DECLINED_OR_CANCELLED";

    const title = isAlreadyClaimed
      ? "Posto Già Confermato"
      : isSlotTaken
      ? "Posto Appena Occupato"
      : isExpired
      ? "Tempo Scaduto (15 min)"
      : isDeclined
      ? "Proposta Non Più Attiva"
      : "Posto Non Più Disponibile";

    const description = isAlreadyClaimed
      ? "Questo orario è già stato confermato e assegnato."
      : isSlotTaken
      ? "Un altro cliente ha confermato questo orario per lo stesso operatore pochi istanti fa."
      : isExpired
      ? "Sono trascorsi i 15 minuti di tempo limite per confermare questa proposta."
      : isDeclined
      ? "Questa proposta di anticipo è stata rifiutata o annullata."
      : "Questa richiesta in lista d'attesa è stata rimossa dal salone oppure il link non è più valido.";

    return (
      <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-8 max-w-md w-full text-center space-y-5 shadow-sm">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center mx-auto shadow-2xs">
            <Timer className="w-8 h-8" />
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-50 border border-amber-200/80 px-2.5 py-0.5 rounded-full">
              Avviso Disponibilità
            </span>
            <h1 className="text-2xl font-bold text-[#1a2035] tracking-tight">{title}</h1>
          </div>
          <p className="text-slate-600 text-xs sm:text-sm leading-relaxed">{description}</p>
          <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 text-xs text-slate-600 text-left space-y-1">
            <p className="font-bold text-[#1a2035]">
              🛡️ Il tuo appuntamento originale è al sicuro
            </p>
            <p className="text-[11px] leading-relaxed">
              Se avevi già fissato una prenotazione per i prossimi giorni, essa rimane valida e
              confermata senza alcuna variazione.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 5. Active Offer Screen with 15-Minute Countdown & One-Click Claim
  return (
    <div className="min-h-[100dvh] bg-[#f0f2f5] text-[#1a2035] font-sans flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200/80 rounded-3xl max-w-md w-full overflow-hidden shadow-sm flex flex-col animate-scaleUp">
        {/* Salon Branding Header */}
        <div className="bg-[#1a3a8f] px-6 py-6 text-center space-y-1.5 relative">
          <div className="inline-flex items-center gap-1.5 bg-white/15 text-white px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-3 h-3 text-amber-300" />
            <span>Posto Liberato per Te</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">{offer.salonName}</h1>
          {offer.salonAddress && (
            <p className="text-xs text-white/85 font-medium inline-flex items-center justify-center gap-1">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{offer.salonAddress}</span>
            </p>
          )}
        </div>

        {/* Live Timer Banner */}
        <div className="bg-amber-50 border-b border-amber-200/80 text-amber-950 px-6 py-2.5 flex items-center justify-between font-bold text-xs">
          <div className="flex items-center gap-1.5">
            <Timer className="w-4 h-4 text-amber-700 animate-spin" />
            <span>Tempo rimanente per confermare:</span>
          </div>
          <span className="font-mono text-sm tracking-wider font-bold bg-[#1a2035] text-amber-300 px-2.5 py-0.5 rounded-xl tabular-nums">
            {mins}:{secs < 10 ? `0${secs}` : secs}
          </span>
        </div>

        {/* Slot Details Body */}
        <div className="p-6 space-y-4 text-xs">
          <div className="text-center space-y-1">
            <p className="text-slate-600 text-xs sm:text-sm">
              Ciao <strong className="text-[#1a2035]">{offer.customerName}</strong>,
            </p>
            <p className="text-slate-500 text-xs leading-relaxed">
              si è appena liberato un orario compatibile con la tua richiesta in lista
              d&apos;attesa:
            </p>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Trattamento
              </span>
              <span className="font-bold text-[#1a2035] text-sm">{offer.serviceName}</span>
            </div>

            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Data &amp; Ora
              </span>
              <span className="font-bold font-mono text-[#1a3a8f] text-sm tabular-nums">
                {offer.date} • ore {offer.time}
              </span>
            </div>

            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Operatore
              </span>
              <span className="font-bold text-[#1a2035]">{offer.staffName}</span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Durata Trattamento</span>
              <span className="font-bold text-[#1a2035] tabular-nums">
                {offer.serviceDuration || 30} min
              </span>
            </div>
          </div>

          {/* Anticipo Notice if linked appointment exists */}
          {offer.currentAppointmentDate && (
            <div className="bg-[#eef2ff]/80 border border-[#1a3a8f]/15 rounded-2xl p-3.5 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-[#1a3a8f] flex items-center gap-1">
                <span>🔄 Anticipo Automatico</span>
              </p>
              <p className="leading-relaxed">
                Confermando questo posto, la tua prenotazione del{" "}
                <strong className="text-[#1a2035]">
                  {offer.currentAppointmentDate} ore {offer.currentAppointmentTime}
                </strong>{" "}
                verrà automaticamente sostituita e liberata.
              </p>
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-2">
            <button
              type="button"
              onClick={handleClaim}
              disabled={submitting}
              className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-bold py-3.5 px-4 rounded-2xl uppercase tracking-wider text-xs flex items-center justify-center gap-2 cursor-pointer shadow-2xs transition-all disabled:opacity-50"
            >
              {submitting ? (
                <span>Conferma in corso...</span>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-white" />
                  <span>Sì, Confermo e Prenoto Questo Posto</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDecline}
              disabled={submitting}
              className="w-full bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-600 hover:text-[#1a2035] border border-slate-200/90 font-bold py-3 px-4 rounded-2xl uppercase tracking-wider text-[11px] transition-all cursor-pointer disabled:opacity-50"
            >
              No, non posso (mantieni il mio appuntamento)
            </button>
          </div>

          <div className="text-center space-y-1.5 pt-1">
            <p className="text-[10px] font-medium text-slate-400">
              Primo cliente che clicca si aggiudica lo slot • Sicuro e protetto
            </p>
            <p className="text-[10px] text-slate-400">
              Lista d&apos;Attesa Intelligente powered by{" "}
              <a
                href="https://sforbiciasmart.app"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#1a3a8f] hover:underline"
              >
                SforbiciaSmart
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
