import React, { useState } from "react";
import { ShieldAlert, Mail, RefreshCw, CheckCircle2, AlertCircle, LogOut } from "lucide-react";
import { useBusiness } from "../../context/BusinessContext";
import { auth } from "../../lib/firebase";

export default function EmailVerificationLockScreen() {
  const { user, sendVerificationEmail } = useBusiness();
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleSendEmail = async () => {
    setSending(true);
    setFeedback(null);
    try {
      const result = await sendVerificationEmail();
      if (result.success) {
        setFeedback({
          type: "success",
          text: result.message || "Email di verifica inviata! Controlla la tua casella di posta (incluso Spam).",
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

  const handleCheckAgain = async () => {
    setChecking(true);
    try {
      if (auth.currentUser) {
        await auth.currentUser.reload();
      }
      window.location.reload();
    } catch (err) {
      console.error("Reload auth error:", err);
      window.location.reload();
    }
  };

  const handleLogout = async () => {
    try {
      await auth.signOut();
    } catch (err) {
      console.error("Logout error:", err);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 sm:p-6 text-slate-100 font-sans">
      <div className="w-full max-w-lg bg-slate-800/90 border border-slate-700/80 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6 animate-fadeIn">
        {/* Header Icon */}
        <div className="text-center space-y-3">
          <div className="w-16 h-16 rounded-3xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center mx-auto shadow-inner">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold uppercase tracking-wider">
            Periodo di prova di 3 giorni scaduto
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Verifica il tuo Account per Continuare
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed max-w-md mx-auto">
            Sono trascorsi 3 giorni dalla registrazione del tuo salone. Per proteggere i tuoi dati e riattivare l'accesso completo al gestionale, conferma il tuo indirizzo email.
          </p>
        </div>

        {/* Email Box */}
        <div className="bg-slate-900/80 border border-slate-700/70 rounded-2xl p-4 text-center space-y-1">
          <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
            Indirizzo Email dell'Account
          </span>
          <div className="text-sm sm:text-base font-bold text-white break-all">
            {user?.email}
          </div>
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-semibold flex items-center gap-2.5 ${
              feedback.type === "success"
                ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                : "bg-rose-950/60 border-rose-500/40 text-rose-300"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="space-y-3 pt-2">
          <button
            onClick={handleSendEmail}
            disabled={sending}
            className="w-full bg-[#1a3a8f] hover:bg-[#152f73] disabled:opacity-50 text-white rounded-2xl py-3.5 px-4 text-sm font-bold transition shadow-lg shadow-[#1a3a8f]/30 flex items-center justify-center gap-2 cursor-pointer"
          >
            {sending ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Invio email in corso...</span>
              </>
            ) : (
              <>
                <Mail className="w-4 h-4 text-amber-300" />
                <span>Invia Nuova Email di Verifica</span>
              </>
            )}
          </button>

          <button
            onClick={handleCheckAgain}
            disabled={checking}
            className="w-full bg-slate-700/80 hover:bg-slate-700 text-white rounded-2xl py-3 px-4 text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2 cursor-pointer border border-slate-600/70"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
            <span>Ho già cliccato sul link / Ricarica</span>
          </button>
        </div>

        {/* Footer with Logout */}
        <div className="pt-4 border-t border-slate-700/60 flex items-center justify-between text-xs text-slate-400">
          <span>Vuoi accedere con un altro profilo?</span>
          <button
            onClick={handleLogout}
            className="text-rose-400 hover:text-rose-300 font-bold flex items-center gap-1 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Esci (Logout)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
