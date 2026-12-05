import React, { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, ArrowRight, Loader2 } from "lucide-react";

interface EmailVerificationHandlerProps {
  token: string;
  onDone: () => void;
}

export default function EmailVerificationHandler({ token, onDone }: EmailVerificationHandlerProps) {
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState<string>("Verifica dell'account in corso...");

  useEffect(() => {
    let isMounted = true;

    async function verify() {
      try {
        const response = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });

        const data = await response.json();
        if (!isMounted) return;

        if (data.success && data.uid) {
          setStatus("success");
          setMessage(data.message || "Account verificato con successo! Ora hai accesso completo a tutte le funzionalità.");
        } else {
          setStatus("error");
          setMessage(data.error || "Impossibile verificare l'account. Il link potrebbe essere scaduto o non valido.");
        }
      } catch (err: any) {
        if (!isMounted) return;
        console.error("Verification error:", err);
        setStatus("error");
        setMessage("Errore durante il salvataggio della verifica dell'account. Riprova tra poco.");
      }
    }

    verify();

    return () => {
      isMounted = false;
    };
  }, [token]);

  const handleContinue = () => {
    // Clean URL parameter without reloading page
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("verify_token");
      window.history.replaceState({}, document.title, url.toString());
    } catch {
      // ignore
    }
    onDone();
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 sm:p-6 text-slate-100 font-sans">
      <div className="w-full max-w-md bg-slate-800/90 border border-slate-700/80 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6 text-center animate-fadeIn">
        {status === "loading" && (
          <div className="py-8 space-y-4">
            <Loader2 className="w-12 h-12 text-[#1a3a8f] animate-spin mx-auto" />
            <h3 className="text-xl font-bold text-white">Verifica in corso...</h3>
            <p className="text-xs sm:text-sm text-slate-400">Stiamo convalidando il tuo indirizzo email in sicurezza.</p>
          </div>
        )}

        {status === "success" && (
          <div className="space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-2xl font-extrabold text-white">Account Verificato!</h3>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{message}</p>
            <div className="pt-2">
              <button
                onClick={handleContinue}
                className="w-full bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-2xl py-3.5 px-4 text-sm font-bold transition shadow-lg shadow-[#1a3a8f]/30 flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Entra in SforbiciaSmart</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center mx-auto shadow-inner">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-extrabold text-white">Verifica Non Riuscita</h3>
            <p className="text-xs sm:text-sm text-rose-300 leading-relaxed">{message}</p>
            <div className="pt-2">
              <button
                onClick={handleContinue}
                className="w-full bg-slate-700 hover:bg-slate-600 text-white rounded-2xl py-3 px-4 text-xs sm:text-sm font-bold transition cursor-pointer"
              >
                Torna all'Applicazione
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
