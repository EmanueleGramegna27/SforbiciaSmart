import React, { useEffect, useState } from "react";
import { Lock, CheckCircle2, AlertTriangle, ArrowRight, Loader2 } from "lucide-react";
import { verifyPasswordResetCode, confirmPasswordReset } from "firebase/auth";
import { auth } from "../../lib/firebase";

interface PasswordResetHandlerProps {
  oobCode: string;
  onDone: () => void;
}

export default function PasswordResetHandler({ oobCode, onDone }: PasswordResetHandlerProps) {
  const [status, setStatus] = useState<"verifying" | "ready" | "success" | "error">("verifying");
  const [accountEmail, setAccountEmail] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");

  useEffect(() => {
    let isMounted = true;

    async function checkCode() {
      try {
        const email = await verifyPasswordResetCode(auth, oobCode);
        if (!isMounted) return;
        setAccountEmail(email);
        setStatus("ready");
      } catch (err: any) {
        if (!isMounted) return;
        console.error("Invalid or expired password reset code:", err);
        setStatus("error");
        setErrorMessage("Il link di ripristino password è scaduto o è già stato utilizzato. Richiedine uno nuovo dalla schermata di accesso.");
      }
    }

    checkCode();

    return () => {
      isMounted = false;
    };
  }, [oobCode]);

  const cleanUrlAndExit = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("oobCode");
      url.searchParams.delete("mode");
      url.searchParams.delete("apiKey");
      url.searchParams.delete("lang");
      window.history.replaceState({}, document.title, url.toString());
    } catch {
      // ignore
    }
    onDone();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    if (newPassword.length < 6) {
      setErrorMessage("La nuova password deve contenere almeno 6 caratteri.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("Le password inserite non coincidono.");
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setStatus("success");
    } catch (err: any) {
      console.error("Error confirming password reset:", err);
      if (err?.code === "auth/weak-password") {
        setErrorMessage("La password scelta è troppo debole. Usa almeno 6 caratteri.");
      } else if (err?.code === "auth/expired-action-code" || err?.code === "auth/invalid-action-code") {
        setErrorMessage("Il codice di ripristino è scaduto o non è più valido. Richiedi una nuova email.");
      } else {
        setErrorMessage("Impossibile aggiornare la password. Riprova.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 sm:p-6 text-slate-100 font-sans">
      <div className="w-full max-w-md bg-slate-800/90 border border-slate-700/80 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6 animate-fadeIn">
        {status === "verifying" && (
          <div className="py-8 space-y-4 text-center">
            <Loader2 className="w-12 h-12 text-[#1a3a8f] animate-spin mx-auto" />
            <h3 className="text-xl font-bold text-white">Verifica codice di sicurezza...</h3>
            <p className="text-xs sm:text-sm text-slate-400">Stiamo convalidando la tua richiesta di reimpostazione password.</p>
          </div>
        )}

        {status === "ready" && (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-[#1a3a8f]/20 text-blue-400 border border-blue-500/30 flex items-center justify-center mx-auto">
                <Lock className="w-7 h-7" />
              </div>
              <h3 className="text-xl sm:text-2xl font-extrabold text-white">Imposta Nuova Password</h3>
              {accountEmail && (
                <p className="text-xs sm:text-sm text-slate-300">
                  Account: <span className="font-bold text-white">{accountEmail}</span>
                </p>
              )}
            </div>

            {errorMessage && (
              <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  Nuova Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimo 6 caratteri"
                  className="w-full bg-slate-900/90 border border-slate-700 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  Conferma Nuova Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ripeti la nuova password"
                  className="w-full bg-slate-900/90 border border-slate-700 rounded-2xl px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-[#1a3a8f] hover:bg-[#152f73] disabled:opacity-60 text-white rounded-2xl py-3.5 px-4 text-sm font-bold transition shadow-lg shadow-[#1a3a8f]/30 flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Salvataggio in corso...</span>
                </>
              ) : (
                <>
                  <span>Salva Nuova Password</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {status === "success" && (
          <div className="space-y-4 text-center">
            <div className="w-16 h-16 rounded-3xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-2xl font-extrabold text-white">Password Aggiornata!</h3>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              La tua password è stata modificata con successo. Ora puoi accedere al tuo account con la nuova password.
            </p>
            <div className="pt-2">
              <button
                onClick={cleanUrlAndExit}
                className="w-full bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-2xl py-3.5 px-4 text-sm font-bold transition shadow-lg shadow-[#1a3a8f]/30 flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Vai al Login</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="space-y-4 text-center">
            <div className="w-16 h-16 rounded-3xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center mx-auto shadow-inner">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-extrabold text-white">Link Scaduto o Non Valido</h3>
            <p className="text-xs sm:text-sm text-rose-300 leading-relaxed">{errorMessage}</p>
            <div className="pt-2">
              <button
                onClick={cleanUrlAndExit}
                className="w-full bg-slate-700 hover:bg-slate-600 text-white rounded-2xl py-3 px-4 text-xs sm:text-sm font-bold transition cursor-pointer"
              >
                Torna al Login
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
