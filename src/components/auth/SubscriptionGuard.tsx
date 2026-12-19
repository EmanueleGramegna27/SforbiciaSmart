import React, { useState, useEffect } from "react";
import { useBusiness } from "../../context/BusinessContext";
import { doc, setDoc } from "firebase/firestore";
import { db, auth } from "../../lib/firebase";
import { signOut, updateProfile } from "firebase/auth";
import { 
  Scissors, 
  CreditCard, 
  Lock, 
  AlertCircle, 
  Check, 
  Loader2, 
  LogOut, 
  ShieldCheck, 
  ArrowRight,
  User,
  Phone,
  Building2,
  Mail,
  FileText,
  CheckCircle,
  Sparkles
} from "lucide-react";
import { PLAN_LIMITS, hasReceptionistAccess, hasOperatorAccountAccess } from "../../lib/plans";
import { detectIsMobileApp } from "../../lib/platform";
import { usePaidPlansEnabled } from "../../lib/billingStatus";
import { authFetch } from "../../lib/api";
import { openExternalUrl } from "../../lib/navigation";
import { useNotification } from "../../context/NotificationContext";
import { BusinessSettings } from "../../types";
import { COUNTRY_PREFIXES, splitPhoneNumber } from "../../lib/validation";

// Local validation helpers for mandatory profile fields
function isValidPartitaIva(piva: string): boolean {
  if (!piva) return false;
  const cleaned = piva.replace(/\s+/g, "");
  return cleaned.length === 11 && /^\d+$/.test(cleaned);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidSDI(sdi: string): boolean {
  if (!sdi) return false;
  return /^[a-zA-Z0-9]{7}$/.test(sdi);
}

function isValidCAP(cap: string): boolean {
  if (!cap) return false;
  return /^\d{5}$/.test(cap);
}

function isValidCodiceFiscale(cf: string): boolean {
  if (!cf) return false;
  const cleaned = cf.replace(/\s+/g, "").toUpperCase();
  return cleaned.length === 16 || cleaned.length === 11;
}

export function isValidMobilePhone(prefix: string, body: string): boolean {
  if (!body) return false;
  const clean = body.replace(/[\s\-\.\(\)]/g, "");
  if (!clean || !/^\d+$/.test(clean)) return false;
  if (prefix === "+39") {
    // Numeri cellulari italiani: iniziano con 3 e sono di 9 o 10 cifre
    return /^3\d{8,9}$/.test(clean);
  }
  // Formato internazionale: tra 7 e 14 cifre
  return clean.length >= 7 && clean.length <= 14;
}

interface SubscriptionGuardProps {

  children: React.ReactNode;
}

export default function SubscriptionGuard({ children }: SubscriptionGuardProps) {
  const { user, ownerId, userRole, businessSettings, loading } = useBusiness();
  const { showError, showInfo } = useNotification();
  const { paidPlansEnabled } = usePaidPlansEnabled();
  const [isYearlyBilling, setIsYearlyBilling] = useState(false);
  const [purchasingPlan, setPurchasingPlan] = useState<string | null>(null);
  const [hasProcessedSuccessUrl, setHasProcessedSuccessUrl] = useState(false);
  const [mismatchError, setMismatchError] = useState<{ urlOwnerId: string; loggedInEmail: string } | null>(null);
  const [successOverlay, setSuccessOverlay] = useState(false);
  const [showStripeGuide, setShowStripeGuide] = useState(false);

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Logout error", err);
    }
  };

  // Form state for initial profile / phone setup
  const [localOwnerNome, setLocalOwnerNome] = useState("");
  const [localOwnerPhonePrefix, setLocalOwnerPhonePrefix] = useState("+39");
  const [localOwnerPhoneBody, setLocalOwnerPhoneBody] = useState("");

  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");

  useEffect(() => {
    if (businessSettings) {
      setLocalOwnerNome(businessSettings.ownerNome || user?.displayName || "");
      if (businessSettings.ownerTelefono) {
        const split = splitPhoneNumber(businessSettings.ownerTelefono);
        setLocalOwnerPhonePrefix(split.prefix || "+39");
        setLocalOwnerPhoneBody(split.number || "");
      }
    } else if (user?.displayName) {
      setLocalOwnerNome(user.displayName);
    }
  }, [businessSettings, user]);

  const isCurrentPhoneFormatValid = isValidMobilePhone(localOwnerPhonePrefix, localOwnerPhoneBody);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userRole !== "owner" || !ownerId || !user) return;

    setFormError("");
    setFormSuccess("");

    if (!localOwnerNome.trim()) {
      setFormError("Il Nome e Cognome del titolare è obbligatorio.");
      return;
    }
    const cleanPhoneBody = localOwnerPhoneBody.replace(/[\s\-\.\(\)]/g, "");
    if (cleanPhoneBody.length > 0 && !isCurrentPhoneFormatValid) {
      setFormError(
        localOwnerPhonePrefix === "+39"
          ? "Inserisci un numero di cellulare italiano valido (prefisso 3xx di 9 o 10 cifre, es: 333 1234567) oppure lascia il campo vuoto."
          : "Inserisci un numero di cellulare valido oppure lascia il campo vuoto."
      );
      return;
    }

    setFormSaving(true);

    try {
      const combinedPhone = cleanPhoneBody ? `${localOwnerPhonePrefix}${cleanPhoneBody}` : "";

      // Update business_settings preserving server-managed subscription fields on existing documents
      const updatedPayload: Partial<BusinessSettings> = {
        ownerId,
        partitaIvaPrincipale: businessSettings?.partitaIvaPrincipale || "",
        sedeLegale: businessSettings?.sedeLegale || "",
        ownerNome: localOwnerNome.trim(),
        ownerTelefono: combinedPhone,
        ragioneSociale: businessSettings?.ragioneSociale || "",
        codiceFiscale: businessSettings?.codiceFiscale || "",
        via: businessSettings?.via || "",
        citta: businessSettings?.citta || "",
        cap: businessSettings?.cap || "",
        provincia: businessSettings?.provincia || "",
        sdi: businessSettings?.sdi || "",
        pec: businessSettings?.pec || "",
        ...(!businessSettings ? { userPlan: "free", subscriptionStatus: "active" as const } : {}),
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, "business_settings", ownerId), updatedPayload, { merge: true });

      // Also sync user and team records
      try {
        await setDoc(doc(db, "users", user.uid), {
          uid: user.uid,
          name: localOwnerNome.trim(),
          phone: combinedPhone,
          email: (user.email || "").toLowerCase(),
          role: "admin",
          tenant_id: user.uid,
          updatedAt: new Date().toISOString()
        }, { merge: true });

        await setDoc(doc(db, "team", user.uid), {
          id: user.uid,
          name: localOwnerNome.trim(),
          phone: combinedPhone,
          email: (user.email || "").toLowerCase(),
          role: "Amministratore",
          salonIds: [],
          ownerId: user.uid
        }, { merge: true });

        if (!user.displayName) {
          await updateProfile(user, { displayName: localOwnerNome.trim() });
        }
      } catch (syncErr) {
        console.warn("User/team sync warning (non-fatal):", syncErr);
      }

      setFormSuccess("Profilo e contatto salvati con successo!");
    } catch (err: any) {
      console.error("Error saving profile details:", err);
      setFormError("Errore durante il salvataggio. Riprova.");
    } finally {
      setFormSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f0f2f5] flex flex-col items-center justify-center font-sans gap-3">
        <Loader2 className="w-10 h-10 animate-spin text-[#1a3a8f]" />
        <span className="text-sm font-semibold text-gray-500 uppercase tracking-widest animate-pulse">
          Verifica stato abbonamento...
        </span>
      </div>
    );
  }

  // If no user, let children handle it (or render nothing)
  if (!user) {
    return <>{children}</>;
  }

  if (successOverlay) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center font-sans p-4 text-center">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md w-full border border-slate-100 flex flex-col items-center gap-6">
          <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-500">
            <CheckCircle className="w-10 h-10" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-800">Abbonamento Attivato!</h2>
            <p className="text-sm text-slate-500">
              Il pagamento è andato a buon fine e il tuo piano è ora attivo.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium animate-pulse bg-slate-50 px-4 py-2 rounded-lg w-full justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
            <span>Questa finestra si chiuderà automaticamente...</span>
          </div>
          <button
            onClick={() => window.close()}
            className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 px-4 rounded-xl text-xs transition-all cursor-pointer"
          >
            Chiudi Finestra
          </button>
        </div>
      </div>
    );
  }

  if (mismatchError) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center font-sans p-4 text-center">
        <div className="bg-white p-8 rounded-2xl shadow-xl max-w-lg w-full border border-indigo-100 flex flex-col items-center gap-6">
          <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center text-emerald-500 animate-bounce">
            <CheckCircle className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-800 tracking-tight">Pagamento Completato & Abbonamento Attivo! 🎉</h2>
            <p className="text-xs text-emerald-600 bg-emerald-50 border border-emerald-100 px-3 py-1 rounded-full font-semibold inline-block">
              Abbonamento Aggiornato con Successo nel Database
            </p>
          </div>
          <div className="text-xs text-slate-600 text-left bg-slate-50 p-4 rounded-xl border border-slate-100 leading-relaxed space-y-2.5">
            <p>
              Abbiamo completato l'operazione su Stripe e <strong>attivato correttamente l'abbonamento</strong> sul nostro database sicuro per il salone associato all'ID:
              <strong className="block font-mono text-slate-800 bg-slate-100 p-1.5 rounded mt-1 text-center select-all">{mismatchError.urlOwnerId}</strong>
            </p>
            <p>
              Tuttavia, in questa scheda del browser sei attualmente connesso con un account diverso:
              <strong className="block font-mono text-slate-800 bg-slate-100 p-1.5 rounded mt-1 text-center select-all">{mismatchError.loggedInEmail}</strong>
            </p>
            <p className="text-[11px] text-slate-400 font-medium">
              Per motivi di sicurezza, protezione della privacy e conformità GDPR, il sistema locale impedisce che le impostazioni del salone pagante vengano visualizzate in una sessione di un account diverso. Disconnettiti da questa sessione ed esegui l'accesso con l'account proprietario corretto per iniziare subito ad utilizzare il tuo piano.
            </p>
          </div>

          <div className="space-y-2.5 w-full">
            <button
              onClick={handleLogout}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 transition-all cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Scollegati ed Accedi con l'Account Corretto</span>
            </button>
            <button
              onClick={() => {
                setMismatchError(null);
                // Clear search parameters
                window.history.replaceState({}, document.title, window.location.pathname);
              }}
              className="w-full bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-2.5 px-4 rounded-xl text-xs transition-all cursor-pointer"
            >
              Rimani in Questo Account (Torna alla Dashboard)
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Extract subscription values (Gratis base plan never expires)
  const plan = businessSettings?.userPlan || "free";
  const isBlocked = false;
  const showLastDayBanner = false;

  // Listen for message events (useful for when payment success happens in a new tab/window)
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === "STRIPE_SUCCESS") {
        const { sessionId, ownerId: successOwnerId } = event.data;
        if (successOwnerId && successOwnerId === ownerId && userRole === "owner") {
          setHasProcessedSuccessUrl(true);
          if (sessionId && String(sessionId).startsWith("cs_")) {
            try {
              await authFetch("/api/stripe/confirm-session", {
                method: "POST",
                body: JSON.stringify({ sessionId }),
              });
            } catch (err) {
              console.error("[SubscriptionGuard] Error verifying checkout session via postMessage:", err);
            }
          }
        }
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [ownerId, userRole]);

  // Listen for Stripe/Simulator return success query params
  useEffect(() => {
    if (hasProcessedSuccessUrl) return;

    const params = new URLSearchParams(window.location.search);
    const checkoutSuccess = params.get("checkout_success") === "true";

    if (checkoutSuccess && ownerId && userRole === "owner") {
      const planKey = params.get("plan_key");
      const sessionId = params.get("session_id");
      const subscriptionId = params.get("subscription_id");
      const urlOwnerId = params.get("ownerId");
      const isNewTab = window.self === window.top;
      const hasOpener = window.opener !== null;

      if (planKey || sessionId) {
        setHasProcessedSuccessUrl(true);
        // Clear search parameters immediately to keep URL clean and prevent multiple trigger loops
        window.history.replaceState({}, document.title, window.location.pathname);

        // Security / Safety validation: does the ownerId from the payment redirect match the current session's ownerId?
        if (urlOwnerId && urlOwnerId !== ownerId) {
          console.error("[SubscriptionGuard] Session Mismatch Detected!", { urlOwnerId, ownerId });

          if (isNewTab && hasOpener) {
            try {
              window.opener.postMessage({
                type: "STRIPE_SUCCESS",
                planKey,
                sessionId,
                subscriptionId,
                ownerId: urlOwnerId
              }, window.location.origin);

              setSuccessOverlay(true);
              setTimeout(() => {
                window.close();
              }, 3000);
              return;
            } catch (postErr) {
              console.error("[SubscriptionGuard] Failed to send postMessage to opener:", postErr);
            }
          }

          setMismatchError({
            urlOwnerId,
            loggedInEmail: user.email || ""
          });
          return;
        }

        // Verify real Stripe Checkout Session on backend (webhook also handles async activation)
        const verifyCheckoutOnServer = async () => {
          try {
            if (sessionId && sessionId.startsWith("cs_")) {
              await authFetch("/api/stripe/confirm-session", {
                method: "POST",
                body: JSON.stringify({ sessionId }),
              });
            }

            if (isNewTab && hasOpener) {
              try {
                window.opener.postMessage({
                  type: "STRIPE_SUCCESS",
                  planKey,
                  sessionId,
                  subscriptionId,
                  ownerId
                }, window.location.origin);
                setSuccessOverlay(true);
                setTimeout(() => {
                  window.close();
                }, 3000);
              } catch (postErr) {
                console.error("[SubscriptionGuard] Failed to notify opener on normal match:", postErr);
              }
            }
          } catch (err) {
            console.error("Error confirming checkout session on server:", err);
          }
        };
        verifyCheckoutOnServer();
      }
    }
  }, [ownerId, userRole, businessSettings, hasProcessedSuccessUrl, user.email]);

  const handleSelectPlan = async (planKey: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    if (userRole !== "owner" || !ownerId) return;
    if (planKey !== "free" && !paidPlansEnabled) {
      showInfo(
        "I piani Pro ed Elite AI sono attualmente in preparazione durante la fase di lancio gratuito. Il Piano Gratis resta completamente attivo.",
        "Piani a pagamento in arrivo"
      );
      return;
    }

    setPurchasingPlan(planKey);
    try {
      const isYearly = isYearlyBilling;

      // Richiede la sessione di checkout Stripe al backend (Price ID risolto lato server)
      const response = await authFetch("/api/stripe/create-checkout-session", {
        method: "POST",
        body: JSON.stringify({
          planKey,
          billingCycle: isYearly ? "yearly" : "monthly",
          ownerId,
          customerEmail: user?.email,
          stripeCustomerId: businessSettings?.stripeCustomerId || undefined
        })
      });
      const data = await response.json();
      
      if (data.success && data.switchedInPlace) {
        showInfo(
          data.message || "Piano aggiornato immediatamente sul tuo abbonamento attivo.",
          "Piano Aggiornato"
        );
      } else if (data.success && data.url) {
        // Apriamo l'URL di checkout esterno (Stripe Hosted Checkout) in una nuova scheda sicura
        openExternalUrl(data.url);
        showInfo(
          "Se la pagina di pagamento non si apre automaticamente, usa il link diretto qui sotto.",
          "Checkout Stripe pronto",
          { label: "Apri Checkout Stripe", href: data.url }
        );
      } else {
        throw new Error(data.error || "Impossibile completare la richiesta di checkout");
      }
    } catch (err: any) {
      console.error("Error starting Stripe checkout:", err);
      showError("Errore durante l'avvio del pagamento: " + (err.message || err));
    } finally {
      setPurchasingPlan(null);
    }
  };


  // Apple App Store Guideline 5.1.1(v): Personal information such as phone number ("Numero cellulare")
  // must be optional and never block the user from accessing the app after registration or Sign in with Apple.
  const isPhoneMissing = false;

  if (isPhoneMissing && userRole === "owner") {

    return (
      <div className="fixed inset-0 z-[9999] bg-slate-50 flex flex-col font-sans text-gray-900 overflow-y-auto animate-pageFade">
        {/* Header bar with Logout */}
        <header className="bg-white border-b border-gray-200 px-6 py-4 pt-safe flex items-center justify-between shadow-sm sticky top-0 z-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-[#1a3a8f] border border-blue-100">
              <Scissors className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-bold tracking-tight text-[#1a3a8f]">
                SforbiciaSmart
              </h1>
              <span className="text-[9px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded uppercase tracking-wider">
                Configurazione Profilo Gestore
              </span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-gray-600 hover:text-rose-600 border border-gray-200 hover:border-rose-100 rounded-xl transition-all bg-white hover:bg-rose-50/50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Disconnetti</span>
          </button>
        </header>

        {/* Form Container */}
        <main className="flex-1 max-w-xl mx-auto px-4 py-10 w-full flex flex-col gap-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 bg-indigo-50 border border-indigo-100 text-[#1a3a8f] rounded-2xl flex items-center justify-center mx-auto shadow-sm">
              <Phone className="w-6 h-6" />
            </div>
            <h2 className="font-serif text-2xl font-bold text-[#1a2035] tracking-tight">
              Completa il tuo Profilo Gestore
            </h2>
            <p className="text-gray-500 text-xs md:text-sm max-w-md mx-auto leading-relaxed">
              Benvenuto! Conferma il tuo nome per attivare il profilo e iniziare subito a gestire i tuoi saloni.
            </p>
          </div>

          <form onSubmit={handleSaveProfile} className="bg-white border border-gray-100 rounded-3xl p-6 md:p-8 shadow-xl space-y-8">
            {formError && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-100 text-red-700 text-xs font-semibold flex items-center gap-2.5 animate-pulse">
                <AlertCircle className="w-4.5 h-4.5 shrink-0 text-red-600" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="p-4 rounded-xl bg-green-50 border border-green-100 text-green-700 text-xs font-semibold flex items-center gap-2.5">
                <CheckCircle className="w-4.5 h-4.5 shrink-0 text-green-600" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* Email (Readonly from Google/Auth) */}
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">
                Email Account
              </label>
              <div className="relative flex items-center">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  disabled
                  value={user?.email || ""}
                  className="w-full bg-gray-100/80 border border-gray-200 rounded-xl pl-10 pr-24 py-2.5 text-xs text-gray-600 font-medium outline-none cursor-not-allowed"
                />
                <span className="absolute right-3 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                  <Check className="w-3 h-3" />
                  Verificata
                </span>
              </div>
            </div>

            {/* Nome e Cognome */}
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">
                Nome e Cognome Titolare *
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                  <User className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  required
                  placeholder="Es: Mario Rossi"
                  value={localOwnerNome}
                  onChange={(e) => setLocalOwnerNome(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-gray-900 font-medium outline-none focus:border-[#1a3a8f] transition-all"
                />
              </div>
            </div>

            {/* Numero di Telefono (Facoltativo) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500">
                  Numero di Cellulare Titolare (Facoltativo)
                </label>
                {isCurrentPhoneFormatValid ? (
                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100 flex items-center gap-1">
                    <CheckCircle className="w-3 h-3" />
                    Formato cellulare valido
                  </span>
                ) : localOwnerPhoneBody.replace(/\s+/g, "").length > 0 ? (
                  <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-100">
                    {localOwnerPhonePrefix === "+39" ? "Deve iniziare con 3 (9-10 cifre)" : "Numero incompleto"}
                  </span>
                ) : null}
              </div>
              <div className="flex gap-2">
                <select
                  value={localOwnerPhonePrefix}
                  onChange={(e) => setLocalOwnerPhonePrefix(e.target.value)}
                  className="bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-2.5 text-xs text-[#1a2035] font-semibold outline-none focus:border-[#1a3a8f] cursor-pointer"
                >
                  {COUNTRY_PREFIXES.map((cp) => (
                    <option key={cp.code} value={cp.code}>
                      {cp.label}
                    </option>
                  ))}
                </select>
                <div className="relative flex-1">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                    <Phone className="w-4 h-4" />
                  </span>
                  <input
                    type="tel"
                    placeholder="333 1234567 (opzionale)"
                    value={localOwnerPhoneBody}
                    onChange={(e) => setLocalOwnerPhoneBody(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-gray-900 font-medium outline-none focus:border-[#1a3a8f] transition-all"
                  />
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-gray-400">
                Utilizzato per le comunicazioni del salone, sicurezza dell'account e notifiche di sistema.
              </p>
            </div>

            {/* Form Actions */}
            <div className="pt-4 border-t border-gray-100 flex justify-end">
              <button
                type="submit"
                disabled={formSaving}
                className="w-full bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-xl py-3 text-xs font-bold shadow-md shadow-blue-900/15 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 mt-2"
              >
                {formSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Salvataggio in corso...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-4 h-4" />
                    Conferma e Inizia ad Usare SforbiciaSmart
                  </>
                )}
              </button>
            </div>
          </form>
        </main>
      </div>
    );
  }

  // SCENARIO BLOCCO OWNER
  if (isBlocked && userRole === "owner") {
    const isMobileApp = detectIsMobileApp();

    if (isMobileApp) {
      return (
        <div className="fixed inset-0 z-[9999] bg-slate-50 flex flex-col font-sans text-gray-900 overflow-y-auto">
          {/* Header bar with Logout */}
          <header className="bg-white border-b border-gray-200 px-6 py-4 pt-safe flex items-center justify-between shadow-sm sticky top-0 z-50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
                <Scissors className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-serif text-xl font-bold tracking-tight text-gray-900">
                  SforbiciaSmart
                </h1>
                <span className="text-[9px] font-bold text-rose-600 bg-rose-50 border border-rose-100 px-2 py-0.5 rounded uppercase tracking-wider">
                  Stato Account
                </span>
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-gray-600 hover:text-rose-600 border border-gray-200 hover:border-rose-100 rounded-xl transition-all bg-white hover:bg-rose-50/50 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Disconnetti</span>
            </button>
          </header>

          {/* Main callout */}
          <main className="flex-1 max-w-xl mx-auto px-6 py-12 flex flex-col items-center justify-center text-center space-y-6 w-full">
            <div className="w-20 h-20 bg-rose-50 border border-rose-100 text-rose-600 rounded-3xl flex items-center justify-center shadow-lg">
              <Lock className="w-10 h-10" />
            </div>

            <div className="space-y-3">
              <h2 className="font-serif text-2xl md:text-3xl font-bold text-gray-900 tracking-tight">
                Account non attivo
              </h2>
              <p className="text-gray-600 text-sm leading-relaxed font-medium px-4">
                Il profilo associato a <span className="font-mono font-bold text-gray-800">{user?.email}</span> non dispone attualmente di un accesso operativo attivo.
              </p>
            </div>

            <div className="bg-white border border-slate-200 p-5 rounded-2xl w-full text-xs text-slate-600 leading-relaxed text-left space-y-2 shadow-2xs">
              <p className="font-bold text-sm text-slate-900">
                Supporto Account Cloud
              </p>
              <p>
                I dati del tuo salone sono al sicuro nel tuo account cloud. Se pensi ci sia un errore o desideri assistenza sul tuo profilo, contatta il supporto SforbiciaSmart oppure accedi con un altro account.
              </p>
            </div>
          </main>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-[9999] bg-slate-50 flex flex-col font-sans text-gray-900 overflow-y-auto">

        {/* Header bar with Logout */}
        <header className="bg-white border-b border-gray-200 px-6 py-4 pt-safe flex items-center justify-between shadow-sm sticky top-0 z-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-[#1a3a8f]">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-bold tracking-tight text-[#1a3a8f]">
                SforbiciaSmart
              </h1>
              <span className="text-[9px] font-bold text-rose-600 bg-rose-50 border border-rose-100 px-2 py-0.5 rounded uppercase tracking-wider">
                Servizio Sospeso
              </span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-gray-600 hover:text-rose-600 border border-gray-200 hover:border-rose-100 rounded-xl transition-all bg-white hover:bg-rose-50/50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Disconnetti</span>
          </button>
        </header>

        {/* Content Section */}
        <main className="flex-1 max-w-6xl mx-auto px-4 py-12 flex flex-col items-center justify-start lg:justify-center space-y-12 w-full">
          {/* Main callout */}
          <div className="text-center space-y-4 max-w-2xl">
            <div className="w-16 h-16 bg-rose-100 border border-rose-200 text-rose-600 rounded-2xl flex items-center justify-center mx-auto shadow-md">
              <Lock className="w-8 h-8" />
            </div>
            <h2 className="font-serif text-3xl md:text-4xl font-bold text-[#1a2035] tracking-tight">
              Il tuo periodo di prova è terminato
            </h2>
            <p className="text-gray-500 text-sm md:text-base leading-relaxed">
              Grazie per aver provato <strong>SforbiciaSmart</strong>. Il tuo periodo di prova gratuito di 14 giorni è scaduto.{" "}
              {detectIsMobileApp()
                ? "Per continuare ad accedere alla tua agenda e ai dati dei tuoi clienti, prosegui con il Piano Gratis."
                : "Per continuare ad accedere alla tua agenda, ai dati dei clienti e a tutti gli strumenti di gestione del tuo salone, seleziona uno dei piani seguenti ed attiva il tuo abbonamento."}
            </p>
          </div>

          {detectIsMobileApp() ? (
            <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-xl w-full text-center space-y-5 shadow-md">
              <p className="text-sm text-slate-700 leading-relaxed">
                Puoi proseguire gratuitamente sul <strong>Piano Gratis</strong>. Le eventuali variazioni del profilo account si sincronizzano automaticamente in cloud.
              </p>
              <button
                onClick={(e) => handleSelectPlan("free", e)}
                disabled={purchasingPlan !== null}
                className="w-full py-3.5 px-4 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all bg-[#1a3a8f] hover:bg-[#152f73] text-white shadow-md disabled:opacity-50"
              >
                {purchasingPlan === "free" ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>Attivazione...</span>
                  </>
                ) : (
                  <>
                    <span>Continua con Piano Gratis</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              {/* Billing Switcher */}
              <div className="flex items-center justify-center gap-4 bg-gray-100 p-1.5 rounded-2xl border border-gray-200 shadow-inner">
                <button
                  onClick={() => setIsYearlyBilling(false)}
                  className={`px-5 py-2 rounded-xl text-xs font-bold transition-all ${
                    !isYearlyBilling
                      ? "bg-white text-[#1a3a8f] shadow-sm"
                      : "text-gray-500 hover:text-gray-800"
                  }`}
                >
                  Fatturazione Mensile
                </button>
                <button
                  onClick={() => setIsYearlyBilling(true)}
                  className={`px-5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    isYearlyBilling
                      ? "bg-white text-[#1a3a8f] shadow-sm"
                      : "text-gray-500 hover:text-gray-800"
                  }`}
                >
                  <span>Fatturazione Annuale</span>
                  <span className="bg-emerald-500 text-white text-[9px] px-1.5 py-0.5 rounded-full font-extrabold uppercase">
                    Fino a -12%
                  </span>
                </button>
              </div>

              {/* Plan Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 w-full">
                {["free", "pro", "elite_ai"].map((key) => {
                  const limit = PLAN_LIMITS[key];
                  const isPro = key === "pro";
                  const isElite = key === "elite_ai";
                  const price = isYearlyBilling ? limit.priceYearly : limit.priceMonthly;
                  const description = 
                    key === "free" 
                      ? "1 salone, max 2 collaboratori, clienti e agenda illimitati, Performance mese corrente (con banner partner)." 
                      : key === "pro" 
                      ? "Fino a 3 sedi, Prenotazioni Online 24/7 (Link & QR), Prenotazione Vocale AI, team illimitato (Receptionist & Operatore), Utile Netto & Spese, Provvigioni e zero pubblicità." 
                      : "Sedi illimitate, tutto il piano Pro + Cruscotto Analista del Salone, Recensioni Google, Recupero Inattivi WA, AI Up-selling e Look AI (150 crediti/m).";
                  const yearlyTotal = limit.yearlyTotal;

                  return (
                    <div 
                      key={key} 
                      className={`bg-white border rounded-3xl p-6 md:p-8 flex flex-col justify-between transition-all relative ${
                        isElite 
                          ? "border-amber-400 ring-4 ring-amber-400/15 shadow-xl" 
                          : isPro
                          ? "border-[#1a3a8f]/80 ring-2 ring-[#1a3a8f]/10 shadow-lg"
                          : "border-gray-200 hover:border-gray-300 shadow-md"
                      }`}
                    >
                      {isElite && (
                        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 bg-amber-600 text-white text-[10px] font-extrabold tracking-widest uppercase px-4 py-1.5 rounded-full shadow-md flex items-center gap-1 whitespace-nowrap">
                          <Sparkles className="w-3 h-3 text-amber-200" />
                          PIÙ SCELTO
                        </span>
                      )}

                      <div className="space-y-6">
                        <div>
                          <h3 className="text-xl font-bold text-[#1a2035] tracking-tight flex items-center gap-2">
                            {limit.name}
                            {key !== "free" && (
                              <span className="text-[10px] font-bold tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/80 uppercase">
                                Zero Ads
                              </span>
                            )}
                          </h3>
                          <p className="text-slate-500 text-xs mt-1.5 leading-relaxed">
                            {description}
                          </p>
                        </div>

                        <div className="border-b border-slate-100 pb-6">
                          <div className="flex items-baseline">
                            <span className="text-4xl font-extrabold text-[#1a2035] tracking-tight tabular-nums">
                              €{price}
                            </span>
                            <span className="text-slate-400 text-xs font-semibold ml-1">
                              / mese
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-500 font-medium mt-1">
                            {key === "free"
                              ? "Sempre gratuito"
                              : isYearlyBilling 
                              ? `Fatturato annualmente (€${yearlyTotal}/anno)` 
                              : "Fatturato mese per mese"}
                          </p>
                        </div>

                        <ul className="space-y-3 text-xs text-slate-600">
                          <li className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Sedi: <strong>{limit.maxSalons === Infinity ? "Illimitate" : `Massimo ${limit.maxSalons}`}</strong></span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Collaboratori: <strong>{limit.maxStaff === Infinity ? "Illimitati + Receptionist & Operatore" : `Massimo ${limit.maxStaff}`}</strong></span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                            <span>Clienti, Agenda, Servizi &amp; Magazzino: <strong>Illimitati</strong></span>
                          </li>
                          <li className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                            {limit.maxReportsPerMonth === Infinity ? (
                              <span>Excel: <strong>Import &amp; Export Illimitati</strong></span>
                            ) : (
                              <span>Export Excel: <strong>{limit.maxReportsPerMonth}/mese per sezione</strong></span>
                            )}
                          </li>
                          {key !== "free" && (
                            <li className="flex items-start gap-2.5">
                              <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                              <span className="font-semibold text-[#1a2035]">Prenotazioni Online 24/7 (Link &amp; QR), Vocale AI, Cronologia Schede Tecniche, Utile Netto &amp; Spese, Provvigioni, Promemoria 24h &amp; Waitlist WA</span>
                            </li>
                          )}
                          {isElite && (
                            <li className="flex items-start gap-2.5 text-amber-900 font-semibold bg-amber-50/80 p-2 rounded-xl border border-amber-200">
                              <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                              <span>Analista del Salone, Recensioni Google, Compleanni, Inattivi WA, AI Up-selling &amp; Look AI (150 crediti/mese)</span>
                            </li>
                          )}
                        </ul>
                      </div>

                      <div className="pt-8">
                        {key !== "free" && !paidPlansEnabled ? (
                          <div className="w-full py-3.5 px-4 rounded-2xl text-xs font-bold uppercase tracking-wider text-center bg-slate-100 border border-slate-200 text-slate-500">
                            In arrivo a breve
                          </div>
                        ) : (
                          <button
                            onClick={(e) => handleSelectPlan(key, e)}
                            disabled={purchasingPlan !== null}
                            className={`w-full py-3.5 px-4 rounded-2xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-all ${
                              isElite
                                ? "bg-amber-600 hover:bg-amber-700 text-white shadow-2xs"
                                : isPro
                                ? "bg-[#1a3a8f] hover:bg-[#132c6e] text-white shadow-2xs"
                                : "bg-slate-800 hover:bg-slate-700 text-white"
                            } disabled:opacity-50`}
                          >
                            {purchasingPlan === key ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin text-white" />
                                <span>Attivazione...</span>
                              </>
                            ) : (
                              <>
                                <span>Attiva {limit.name}</span>
                                <ArrowRight className="w-4 h-4" />
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Secure checkout notice */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-[10px] text-slate-400 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>
              {detectIsMobileApp() || !paidPlansEnabled
                ? "SforbiciaSmart Cloud — Infrastruttura cloud sicura e cifrata."
                : "SforbiciaSmart Cloud — Pagamenti sicuri certificati Stripe."}
            </span>
          </div>
        </main>
      </div>
    );
  }

  // SCENARIO PAUSA RECEPTIONIST / OPERATORE QUANDO IL TITOLARE PASSA AL PIANO GRATIS
  const isStaffPausedByPlan =
    Boolean(businessSettings) &&
    ((userRole === "receptionist" && !hasReceptionistAccess(businessSettings?.userPlan)) ||
      (userRole === "operator" && !hasOperatorAccountAccess(businessSettings?.userPlan)));

  if (isStaffPausedByPlan) {
    const isOperatorUser = userRole === "operator";
    const roleLabel = isOperatorUser ? "Operatore" : "Receptionist";

    return (
      <div className="fixed inset-0 z-[9999] bg-[#f0f2f5] flex flex-col font-sans text-[#1a2035] overflow-y-auto">
        <header className="bg-white border-b border-slate-200/80 px-6 py-4 pt-safe flex items-center justify-between shadow-2xs sticky top-0 z-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#1a2035]">
                SforbiciaSmart
              </h1>
              <span className="text-[9px] font-bold text-amber-800 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Accesso in Pausa
              </span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-rose-600 border border-slate-200/90 hover:border-rose-200 rounded-2xl transition-all bg-white hover:bg-rose-50/50 cursor-pointer shadow-2xs"
          >
            <LogOut className="w-4 h-4" />
            <span>Disconnetti</span>
          </button>
        </header>

        <main className="flex-1 max-w-xl mx-auto px-6 py-12 flex flex-col items-center justify-start md:justify-center text-center space-y-6 w-full">
          <div className="bg-white border border-slate-200/80 rounded-3xl p-8 sm:p-10 shadow-2xs w-full space-y-6">
            <div className="w-16 h-16 bg-amber-50 border border-amber-200/80 text-amber-600 rounded-2xl flex items-center justify-center shadow-2xs mx-auto">
              <Lock className="w-8 h-8" />
            </div>

            <div className="space-y-2.5">
              <h2 className="text-2xl md:text-3xl font-bold text-[#1a2035] tracking-tight">
                Account {roleLabel} in Pausa
              </h2>
              <p className="text-slate-500 text-xs sm:text-sm leading-relaxed">
                Il salone è attualmente sul <strong className="text-[#1a2035]">Piano Gratis</strong>, che non include gli account {roleLabel} dedicati.
              </p>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 p-5 rounded-2xl w-full text-xs text-slate-600 leading-relaxed text-left space-y-2">
              <p className="font-bold text-[#1a2035]">Come riattivare l'accesso:</p>
              <p>
                {detectIsMobileApp()
                  ? "1. Contatta il Titolare del salone per ripristinare un piano abilitato sull'account principale."
                  : "1. Contatta il Titolare del salone e chiedi di riattivare il piano Pro o Elite AI dalla sua area Profilo & Piani."}
              </p>
              <p>2. Tutti i dati del tuo profilo e le autorizzazioni assegnate restano salvati al sicuro senza alcuna perdita.</p>
              <p>3. Non appena il piano verrà riattivato, questa schermata si sbloccherà automaticamente in tempo reale.</p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // SCENARIO BLOCCO STAFF (Operatore / Receptionist)
  if (isBlocked && (userRole === "operator" || userRole === "receptionist")) {
    return (
      <div className="fixed inset-0 z-[9999] bg-[#f0f2f5] flex flex-col font-sans text-[#1a2035] overflow-y-auto">
        {/* Header bar with Logout */}
        <header className="bg-white border-b border-slate-200/80 px-6 py-4 pt-safe flex items-center justify-between shadow-2xs sticky top-0 z-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#1a2035]">
                SforbiciaSmart
              </h1>
              <span className="text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Sospeso
              </span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-600 hover:text-rose-600 border border-slate-200/90 hover:border-rose-200 rounded-2xl transition-all bg-white hover:bg-rose-50/50 cursor-pointer shadow-2xs"
          >
            <LogOut className="w-4 h-4" />
            <span>Disconnetti</span>
          </button>
        </header>

        {/* Locked Screen */}
        <main className="flex-1 max-w-xl mx-auto px-6 py-12 flex flex-col items-center justify-start md:justify-center text-center space-y-6 w-full">
          <div className="bg-white border border-slate-200/80 rounded-3xl p-8 sm:p-10 shadow-2xs w-full space-y-6">
            <div className="w-16 h-16 bg-rose-50 border border-rose-200/80 text-rose-600 rounded-2xl flex items-center justify-center shadow-2xs mx-auto animate-pulse">
              <Lock className="w-8 h-8" />
            </div>
            
            <div className="space-y-2.5">
              <h2 className="text-2xl md:text-3xl font-bold text-[#1a2035] tracking-tight">
                Servizio Sospeso
              </h2>
              <p className="text-slate-500 text-xs sm:text-sm leading-relaxed">
                Il servizio del salone è momentaneamente sospeso. Contatta il proprietario per riattivare l'accesso.
              </p>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 p-5 rounded-2xl w-full text-xs text-slate-600 leading-relaxed text-left space-y-2">
              <p className="font-bold text-[#1a2035]">Cosa fare ora?</p>
              <p>1. Avvisa il titolare o gestore del salone che l'accesso al salone è sospeso.</p>
              <p>
                {detectIsMobileApp()
                  ? "2. Chiedigli di accedere con le proprie credenziali da proprietario per verificare lo stato dell'account."
                  : "2. Chiedigli di accedere con le proprie credenziali da proprietario (Owner) per riattivare uno dei piani disponibili."}
              </p>
              <p>3. Non appena il proprietario avrà completato la riattivazione, la tua interfaccia si sbloccherà automaticamente in tempo reale.</p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Not blocked: Render the application content
  return (
    <div className="flex flex-col h-full w-screen overflow-hidden">
      {showLastDayBanner && (
        <div className="bg-gradient-to-r from-amber-500 to-rose-500 text-white font-bold py-3 px-4 text-center text-xs md:text-sm shadow-sm flex items-center justify-center gap-2 shrink-0 animate-fadeIn z-[9999]">
          <AlertCircle className="w-4.5 h-4.5 shrink-0 animate-bounce" />
          <span>⚠️ Attenzione! Oggi è l'ultimo giorno di prova gratuita. Attiva un piano per non bloccare il salone!</span>
        </div>
      )}
      <div className="flex-1 overflow-hidden">
        {children}
      </div>
    </div>
  );
}
