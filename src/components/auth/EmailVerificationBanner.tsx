import React, { useState } from "react";
import { Mail, AlertCircle, CheckCircle2, ArrowRight, X, Clock, RefreshCw } from "lucide-react";
import { useBusiness } from "../../context/BusinessContext";

interface EmailVerificationBannerProps {
  onGoToProfile?: () => void;
}

export default function EmailVerificationBanner({ onGoToProfile }: EmailVerificationBannerProps) {
  const { isEmailVerified, verificationDaysRemaining, isVerificationGracePeriodExpired, sendVerificationEmail, user } = useBusiness();
  const [dismissed, setDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // If already verified, or dismissed for this session, or grace period has expired (handled by full lock screen), do not render
  if (isEmailVerified || dismissed || isVerificationGracePeriodExpired) {
    return null;
  }

  const handleSend = async () => {
    setSending(true);
    setFeedback(null);
    try {
      const result = await sendVerificationEmail();
      if (result.success) {
        setFeedback({
          type: "success",
          text: result.message || "Email inviata! Controlla la tua casella di posta.",
        });
      } else {
        setFeedback({
          type: "error",
          text: result.message || "Impossibile inviare l'email. Riprova tra poco.",
        });
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Errore di connessione. Riprova tra poco.",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-gradient-to-r from-amber-500 via-amber-600 to-orange-600 text-white px-3.5 sm:px-6 py-2.5 sm:py-3 shadow-sm border-b border-amber-600/30 animate-fadeIn shrink-0">
      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3 text-xs sm:text-sm">
        {/* Top / Left section: Icon + Text + Mobile Dismiss Button */}
        <div className="flex items-start sm:items-center justify-between gap-2.5 min-w-0 flex-1">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
              <Mail className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-bold flex items-center gap-1.5 sm:gap-2 flex-wrap leading-tight">
                <span className="text-xs sm:text-sm">Verifica il tuo account per mantenerlo attivo</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/25 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>
                    {verificationDaysRemaining === 1 ? "Ultimo giorno" : `${verificationDaysRemaining} giorni rimasti`}
                  </span>
                </span>
              </div>
              <p className="text-amber-50 text-[11px] sm:text-xs leading-snug break-words">
                Abbiamo inviato un link di attivazione a <strong className="font-mono break-all">{user?.email}</strong>. Controlla la posta o richiedi una nuova email.
              </p>
            </div>
          </div>

          {/* Mobile/Tablet top-right close button */}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Chiudi avviso"
            className="lg:hidden p-1.5 -mr-1 -mt-0.5 rounded-xl hover:bg-white/20 text-white/90 hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Bottom / Right section: Actions & Feedback */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto justify-stretch sm:justify-end shrink-0 pt-0.5 lg:pt-0">
          {feedback ? (
            <div
              className={`w-full sm:w-auto text-[11px] sm:text-xs px-3 py-1.5 rounded-xl font-bold flex items-center justify-center sm:justify-start gap-1.5 shadow-2xs ${
                feedback.type === "success" ? "bg-white text-emerald-700" : "bg-white text-rose-700"
              }`}
            >
              {feedback.type === "success" ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="leading-tight">{feedback.text}</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={sending}
              className="flex-1 sm:flex-initial justify-center px-3.5 py-1.5 rounded-xl bg-white text-amber-900 hover:bg-amber-50 font-bold text-xs transition shadow-2xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {sending ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Invio in corso...</span>
                </>
              ) : (
                <>
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  <span>Invia Email</span>
                </>
              )}
            </button>
          )}

          {onGoToProfile && (
            <button
              type="button"
              onClick={onGoToProfile}
              className="flex-1 sm:flex-initial justify-center px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs transition flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Vai al Profilo</span>
              <ArrowRight className="w-3 h-3 shrink-0" />
            </button>
          )}

          {/* Desktop close button */}
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Chiudi avviso"
            className="hidden lg:inline-flex p-1.5 rounded-xl hover:bg-white/20 text-white/80 hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
