import React, { useState, useEffect, useRef } from "react";
import { 
  auth, 
  db 
} from "../lib/firebase";
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  signInWithCustomToken,
  updateProfile,
  sendPasswordResetEmail,
  signOut
} from "firebase/auth";
import { 
  doc, 
  setDoc,
  getDoc
} from "firebase/firestore";
import { 
  Scissors, 
  Mail, 
  Lock, 
  ArrowRight, 
  Loader2, 
  AlertCircle, 
  Shield, 
  User, 
  Phone,
  Store, 
  CheckCircle2, 
  ArrowLeft, 
  X, 
  Printer,
  Download,
  KeyRound,
  RefreshCw
} from "lucide-react";
import { z } from "zod";
import { COUNTRY_PREFIXES } from "../lib/validation";
import { authFetch, resolveApiUrl } from "../lib/api";
import { exportPdfFile } from "../lib/fileExport";
import {
  signInWithAppleAccount,
  signInWithGoogleAccount,
  isUserCancelledAuthError,
  SocialSignInResult,
} from "../lib/socialAuth";
import { isValidMobilePhone } from "./auth/SubscriptionGuard";
import { LEGAL_CONFIG } from "../lib/legalConfig";
import { detectIsMobileApp } from "../lib/platform";

const COMMON_EMAIL_TYPO_DOMAINS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.it": "gmail.com",
  "hotmial.com": "hotmail.com",
  "hotmail.co": "hotmail.com",
  "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com",
  "outlook.co": "outlook.com",
  "icloud.co": "icloud.com",
  "icloud.con": "icloud.com",
  "libero.i": "libero.it",
  "libero.co": "libero.it",
  "libero.com": "libero.it",
  "yaho.com": "yahoo.com",
  "yahoo.co": "yahoo.com",
  "virgilo.it": "virgilio.it",
  "virgilio.i": "virgilio.it",
  "tiscal.it": "tiscali.it",
  "tiscali.i": "tiscali.it",
  "alice.i": "alice.it",
  "tim.i": "tim.it",
};

function suggestEmailCorrection(rawEmail: string): string | null {
  const cleaned = rawEmail.trim().toLowerCase();
  const atIndex = cleaned.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === cleaned.length - 1) return null;
  const localPart = cleaned.slice(0, atIndex);
  const domainPart = cleaned.slice(atIndex + 1);
  const correctedDomain = COMMON_EMAIL_TYPO_DOMAINS[domainPart];
  if (!correctedDomain) return null;
  return `${localPart}@${correctedDomain}`;
}

// Zod validation schemas
const loginSchema = z.object({
  email: z.string().email("Inserisci un indirizzo email valido"),
  password: z.string().min(6, "La password deve contenere almeno 6 caratteri"),
});

const registerSchema = z.object({
  firstName: z.string().min(2, "Il nome deve contenere almeno 2 caratteri"),
  lastName: z.string().min(2, "Il cognome deve contenere almeno 2 caratteri"),
  phone: z.string().optional(),
  email: z.string().email("Inserisci un indirizzo email valido"),
  password: z.string().min(6, "La password deve contenere almeno 6 caratteri"),
});

interface LoginScreenProps {
  initialMode?: "login" | "register";
  onBackToLanding?: () => void;
}

export default function LoginScreen({ initialMode = "login", onBackToLanding }: LoginScreenProps = {}) {
  const isNativeApp = detectIsMobileApp();
  const openLegalPage = (path: "/privacy" | "/termini" | "/dpa") => {
    window.history.pushState({}, "", path);
    window.dispatchEvent(new Event("sforbicia:navigate"));
  };
  // GDPR Erasure Certificate state
  const [gdprCertificate, setGdprCertificate] = useState<{
    userId: string;
    userEmail: string;
    timestamp: string;
    hash: string;
    stripeCustomerId: string;
    stripeSubscriptionId: string;
    collections: string[];
  } | null>(() => {
    try {
      const stored = localStorage.getItem("gdpr_erasure_certificate");
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [isRegister, setIsRegister] = useState(!isNativeApp && initialMode === "register");
  const [authMethod, setAuthMethod] = useState<"password" | "otp">("password");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phonePrefix, setPhonePrefix] = useState("+39");
  const [phoneBody, setPhoneBody] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedLegal, setAcceptedLegal] = useState(false);

  // Email OTP (6-digit passwordless login for pre-existing accounts)
  const [otpStep, setOtpStep] = useState<"email" | "code">("email");
  const [otpCode, setOtpCode] = useState("");
  const [otpHoneypot, setOtpHoneypot] = useState("");
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpInfoMessage, setOtpInfoMessage] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const otpVerifyingRef = useRef(false);
  const otpInputRef = useRef<HTMLInputElement | null>(null);
  
  const [loading, setLoading] = useState(false);
  const [errorCode, setErrorCode] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  // Forgot Password modal states
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState("");
  const [forgotError, setForgotError] = useState("");

  const emailSuggestion = suggestEmailCorrection(email);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  useEffect(() => {
    if (authMethod === "otp" && otpStep === "code") {
      window.setTimeout(() => {
        otpInputRef.current?.focus();
      }, 120);
    }
  }, [authMethod, otpStep]);

  const switchToOtpMode = (prefillEmail?: string) => {
    setIsRegister(false);
    setAuthMethod("otp");
    setOtpStep("email");
    setOtpCode("");
    setOtpInfoMessage("");
    setErrorCode("");
    setErrorMessage("");
    setValidationErrors({});
    if (typeof prefillEmail === "string") {
      setEmail(prefillEmail.trim().toLowerCase());
    }
  };

  const requestEmailOtp = async (emailOverride?: string) => {
    const cleanEmail = (emailOverride ?? email).trim().toLowerCase();
    setErrorCode("");
    setErrorMessage("");
    setValidationErrors({});

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setValidationErrors({ email: "Inserisci un indirizzo email valido." });
      setErrorMessage("Inserisci l'indirizzo email del tuo account per ricevere il codice.");
      return;
    }

    setEmail(cleanEmail);
    setOtpSending(true);
    try {
      const response = await fetch(resolveApiUrl("/api/auth/email-otp/request"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          website: otpHoneypot,
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (typeof data?.retryAfterSec === "number" && data.retryAfterSec > 0) {
          setOtpCooldown(data.retryAfterSec);
        }
        if (data?.code === "auth/account-not-registered" || data?.code === "ACCOUNT_NOT_FOUND") {
          setErrorCode("auth/account-not-registered");
          setErrorMessage(
            isNativeApp
              ? "Nessun account registrato trovato per questa email. Verifica di aver scritto l'indirizzo esatto del tuo account."
              : 'Nessun account registrato trovato per questa email. Verifica l\'indirizzo oppure clicca su "Crea un account gestore" qui sotto.'
          );
          return;
        }
        setErrorCode(data?.code || `otp/http-${response.status}`);
        setErrorMessage(
          data?.error || "Impossibile inviare il codice in questo momento. Riprova tra qualche secondo."
        );
        return;
      }

      setAuthMethod("otp");
      setOtpStep("code");
      setOtpCode("");
      const nextCooldown =
        typeof data?.cooldownSec === "number"
          ? data.cooldownSec
          : typeof data?.retryAfterSec === "number"
          ? data.retryAfterSec
          : 60;
      setOtpCooldown(nextCooldown);
      setOtpInfoMessage(
        `Abbiamo inviato un codice a 6 cifre a ${cleanEmail}. È valido per 10 minuti (controlla anche Spam o Promozioni).`
      );
    } catch (err: any) {
      console.error("Email OTP request error:", err);
      setErrorCode("auth/network-request-failed");
      setErrorMessage("Connessione internet assente o instabile. Controlla la rete e riprova.");
    } finally {
      setOtpSending(false);
    }
  };

  const verifyEmailOtp = async (codeOverride?: string) => {
    if (otpVerifyingRef.current) return;
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = (codeOverride ?? otpCode).replace(/\D/g, "").slice(0, 6);

    if (!cleanEmail) {
      setOtpStep("email");
      setErrorMessage("Inserisci nuovamente il tuo indirizzo email.");
      return;
    }
    if (cleanCode.length !== 6) {
      setErrorCode("otp/invalid-length");
      setErrorMessage("Inserisci tutte le 6 cifre del codice ricevuto via email.");
      return;
    }

    otpVerifyingRef.current = true;
    setOtpVerifying(true);
    setErrorCode("");
    setErrorMessage("");

    try {
      const response = await fetch(resolveApiUrl("/api/auth/email-otp/verify"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          code: cleanCode,
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data?.customToken) {
        setErrorCode(data?.code || `otp/http-${response.status}`);
        setErrorMessage(data?.error || "Codice non valido o scaduto. Riprova o richiedi un nuovo codice.");
        if (data?.code === "OTP_LOCKED" || data?.code === "OTP_EXPIRED") {
          setOtpCode("");
        }
        return;
      }

      try {
        localStorage.setItem("sm_has_session", "1");
      } catch {
        // Ignore storage errors
      }
      await signInWithCustomToken(auth, data.customToken);
    } catch (err: any) {
      console.error("Email OTP verify error:", err);
      setErrorCode(err?.code || "otp/verify-error");
      setErrorMessage(
        err?.code === "auth/network-request-failed"
          ? "Connessione internet assente o instabile. Controlla la rete e riprova."
          : "Errore durante la verifica del codice. Riprova tra qualche istante."
      );
    } finally {
      otpVerifyingRef.current = false;
      setOtpVerifying(false);
    }
  };

  const handleOtpCodeInputChange = (rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, "").slice(0, 6);
    setOtpCode(digitsOnly);
    if (errorMessage) {
      setErrorCode("");
      setErrorMessage("");
    }
    if (digitsOnly.length === 6) {
      void verifyEmailOtp(digitsOnly);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = forgotEmail.trim().toLowerCase();
    if (!targetEmail) {
      setForgotError("Inserisci un indirizzo email valido.");
      return;
    }

    setForgotLoading(true);
    setForgotSuccess("");
    setForgotError("");

    try {
      auth.languageCode = "it";
      await sendPasswordResetEmail(auth, targetEmail);
      setForgotSuccess("Email di ripristino inviata con successo! Controlla la tua casella di posta (e la cartella Spam) e clicca sul link per impostare la nuova password.");
      setForgotEmail("");
    } catch (err: any) {
      console.error("Firebase sendPasswordResetEmail error:", err);
      if (err?.code === "auth/invalid-email") {
        setForgotError("L'indirizzo email inserito non è formalmente valido.");
      } else if (err?.code === "auth/user-not-found") {
        setForgotError("Nessun account trovato con questo indirizzo email.");
      } else if (err?.code === "auth/too-many-requests") {
        setForgotError("Hai effettuato troppi tentativi ravvicinati. Attendi qualche minuto prima di riprovare.");
      } else {
        setForgotError("Impossibile inviare l'email di ripristino. Verifica l'indirizzo e riprova.");
      }
    } finally {
      setForgotLoading(false);
    }
  };

  const provisionSocialOwnerProfile = async (res: SocialSignInResult) => {
    const authUser = res.credential.user;
    if (!authUser) return;

    const userDocRef = doc(db, "users", authUser.uid);
    const userSnap = await getDoc(userDocRef);

    // Apple transmits display name only on the very first sign-in: persist it immediately
    const resolvedName = res.displayNameHint || authUser.displayName || "Titolare";
    const resolvedEmail = (res.emailHint || authUser.email || "").toLowerCase();
    const resolvedPhone = authUser.phoneNumber || "";

    if (!authUser.displayName && resolvedName && resolvedName !== "Titolare") {
      try {
        await updateProfile(authUser, { displayName: resolvedName });
      } catch {
        // Non-blocking profile displayName sync
      }
    }

    if (!userSnap.exists()) {
      const canProvisionNewAccount = !isNativeApp && isRegister;
      if (!canProvisionNewAccount) {
        // Login mode and Native App strictly allow sign-in ONLY for pre-existing accounts.
        // Do NOT create any owner/workspace documents here.
        return;
      }

      const verified = Boolean(authUser.emailVerified || res.provider === "apple");

      const nowIso = new Date().toISOString();

      // 1. Create users/{uid} document
      await setDoc(userDocRef, {
        uid: authUser.uid,
        name: resolvedName,
        email: resolvedEmail,
        phone: resolvedPhone,
        role: "admin",
        tenant_id: authUser.uid,
        emailVerified: verified,
        ...(verified ? { emailVerifiedAt: nowIso } : {}),
        legalConsentAcceptedAt: nowIso,
        legalConsentVersion: LEGAL_CONFIG.legalVersion,
        createdAt: nowIso,
      });

      // 2. Create team/{uid} document
      await setDoc(doc(db, "team", authUser.uid), {
        id: authUser.uid,
        name: resolvedName,
        role: "Amministratore",
        phone: resolvedPhone,
        email: resolvedEmail,
        salonIds: [],
        ownerId: authUser.uid,
      });

      // 3. Create initial business_settings/{uid} on active Gratis plan
      await setDoc(doc(db, "business_settings", authUser.uid), {
        ownerId: authUser.uid,
        ownerNome: resolvedName,
        ownerTelefono: resolvedPhone,
        partitaIvaPrincipale: "",
        sedeLegale: "",
        userPlan: "free",
        subscriptionStatus: "active",
        updatedAt: new Date().toISOString(),
      });

      // 4. Send Welcome email via authenticated Zoho Mail API (works also with Apple Private Relay)
      if (resolvedEmail) {
        try {
          await authFetch("/api/auth/send-welcome-email", {
            method: "POST",
            body: JSON.stringify({ name: resolvedName }),
          });
        } catch (welcomeErr) {
          console.error(`Failed to send welcome email on ${res.provider} sign-up:`, welcomeErr);
        }
      }
    }
  };

  const formatSocialAuthError = (err: any, providerLabel: "Apple" | "Google"): string => {
    const code = String(err?.code || "");
    if (code === "auth/native-registration-disabled") {
      return "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati.";
    }
    if (code === "auth/account-not-registered") {
      return isNativeApp
        ? "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati."
        : 'Nessun account registrato trovato per questo indirizzo email. Clicca su "Crea un account gestore" qui sotto per registrarti.';
    }
    if (code === "auth/account-exists-with-different-credential") {
      return "Esiste già un account registrato con questa email usando un altro metodo di accesso (es. Email e Password o un altro provider). Accedi con il metodo originale.";
    }
    if (code === "auth/popup-blocked") {
      return `Il browser ha bloccato la finestra di accesso ${providerLabel}. Consenti i popup per questo sito e riprova.`;
    }
    if (code === "auth/operation-not-allowed") {
      return `L'accesso con ${providerLabel} non è al momento attivo. Riprova tra qualche istante o usa Email e Password.`;
    }
    if (code === "auth/disallowed-useragent" || code === "auth/operation-not-supported-in-this-environment") {
      return `L'accesso rapido con ${providerLabel} richiede l'app aggiornata o il browser di sistema. Puoi comunque accedere subito con Email e Password qui sotto.`;
    }
    if (code === "auth/network-request-failed") {
      return "Connessione internet assente o instabile. Controlla la rete e riprova.";
    }
    return err?.message || `Si è verificato un errore durante l'accesso con ${providerLabel}. Riprova.`;
  };

  const handleAppleSignIn = async () => {
    setLoading(true);
    setErrorCode("");
    setErrorMessage("");
    setValidationErrors({});
    try {
      const allowRegistration = !isNativeApp && isRegister;
      const res = await signInWithAppleAccount({ allowRegistration });
      if (allowRegistration) {
        await provisionSocialOwnerProfile(res);
      }
    } catch (err: any) {
      if (!isUserCancelledAuthError(err)) {
        console.error("Apple Auth error:", err);
        setErrorCode(err?.code || "auth/apple-error");
        setErrorMessage(formatSocialAuthError(err, "Apple"));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorCode("");
    setErrorMessage("");
    setValidationErrors({});
    try {
      const allowRegistration = !isNativeApp && isRegister;
      const res = await signInWithGoogleAccount({ allowRegistration });
      if (allowRegistration) {
        await provisionSocialOwnerProfile(res);
      }
    } catch (err: any) {
      if (!isUserCancelledAuthError(err)) {
        console.error("Google Auth error:", err);
        setErrorCode(err?.code || "auth/google-error");
        setErrorMessage(formatSocialAuthError(err, "Google"));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorCode("");
    setErrorMessage("");
    setValidationErrors({});

    const emailClean = email.trim().toLowerCase();
    const passwordClean = password.trim();
    const cleanPhoneBody = phoneBody.replace(/\s+/g, "");
    const fullPhone = cleanPhoneBody ? `${phonePrefix}${cleanPhoneBody}` : "";

    const effectiveRegister = !isNativeApp && isRegister;

    // Validate inputs with Zod
    if (effectiveRegister) {
      const result = registerSchema.safeParse({
        firstName,
        lastName,
        phone: cleanPhoneBody,
        email: emailClean,
        password: passwordClean,
      });

      if (!result.success) {
        const errors: Record<string, string> = {};
        result.error.issues.forEach(issue => {
          const path = issue.path[0] as string;
          errors[path] = issue.message;
        });
        setValidationErrors(errors);
        setErrorMessage("Verifica i campi evidenziati nel modulo.");
        setLoading(false);
        return;
      }

      if (cleanPhoneBody.length > 0 && !isValidMobilePhone(phonePrefix, cleanPhoneBody)) {
        setValidationErrors({
          phone: phonePrefix === "+39"
            ? "Inserisci un numero di cellulare italiano valido (prefisso 3xx di 9-10 cifre) oppure lascia il campo vuoto"
            : "Inserisci un numero di cellulare valido oppure lascia il campo vuoto"
        });
        setErrorMessage("Verifica il numero di cellulare inserito.");
        setLoading(false);
        return;
      }

      if (!acceptedLegal) {
        setValidationErrors({
          acceptedLegal: "Devi accettare i Termini di Servizio, il DPA e prendere visione della Privacy Policy per procedere.",
        });
        setErrorMessage("Conferma l'accettazione dei Termini di Servizio, del DPA e della Privacy Policy per completare la registrazione.");
        setLoading(false);
        return;
      }
    } else {
      const result = loginSchema.safeParse({ email: emailClean, password: passwordClean });
      if (!result.success) {
        const errors: Record<string, string> = {};
        result.error.issues.forEach(issue => {
          const path = issue.path[0] as string;
          errors[path] = issue.message;
        });
        setValidationErrors(errors);
        setErrorMessage("Email o password non validi.");
        setLoading(false);
        return;
      }
    }

    try {
      if (effectiveRegister) {
        const userCredential = await createUserWithEmailAndPassword(auth, emailClean, passwordClean);
        const user = userCredential.user;
        
        if (user) {
          const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
          await updateProfile(user, {
            displayName: fullName || undefined
          });

          const nowIso = new Date().toISOString();

          // 1. Write document inside the `/users/{userId}` collection
          await setDoc(doc(db, "users", user.uid), {
            uid: user.uid,
            name: fullName,
            email: emailClean,
            phone: fullPhone,
            role: "admin",
            tenant_id: user.uid,
            legalConsentAcceptedAt: nowIso,
            legalConsentVersion: LEGAL_CONFIG.legalVersion,
            createdAt: nowIso
          });

          // 2. Write document inside the `/team/{memberId}` collection
          await setDoc(doc(db, "team", user.uid), {
            id: user.uid,
            name: fullName,
            role: "Amministratore",
            phone: fullPhone,
            email: emailClean,
            salonIds: [],
            ownerId: user.uid
          });

          // 3. Write initial document inside `/business_settings/{ownerId}` on active Gratis plan
          await setDoc(doc(db, "business_settings", user.uid), {
            ownerId: user.uid,
            ownerNome: fullName,
            ownerTelefono: fullPhone,
            partitaIvaPrincipale: "",
            sedeLegale: "",
            userPlan: "free",
            subscriptionStatus: "active",
            updatedAt: new Date().toISOString()
          });

          // Send "Welcome/Completamento Registrazione" email via authenticated Zoho Mail API
          try {
            await authFetch("/api/auth/send-welcome-email", {
              method: "POST",
              body: JSON.stringify({
                name: fullName
              }),
            });
            console.log("Welcome email request sent successfully.");
          } catch (welcomeErr) {
            console.error("Failed to send welcome email request:", welcomeErr);
          }
        }
      } else {
        await signInWithEmailAndPassword(auth, emailClean, passwordClean);
      }
    } catch (err: any) {
      console.error("Authentication process error:", err);
      setErrorCode(err.code || "auth/unknown");
      
      // Traditional human-friendly translations for Firebase errors
      switch (err.code) {
        case "auth/invalid-credential":
        case "auth/wrong-password":
        case "auth/user-not-found":
          setErrorMessage(
            isNativeApp
              ? "Email o password non corretti. Verifica le tue credenziali e riprova."
              : "Email o password non corretti. Verifica le tue credenziali e riprova, oppure registrati come nuovo gestore."
          );
          break;
        case "auth/too-many-requests":
          setErrorMessage("Troppi tentativi di accesso non riusciti. L'accesso da questo dispositivo è temporaneamente bloccato per motivi di sicurezza.");
          break;
        case "auth/email-already-in-use":
          setErrorMessage("Questo indirizzo Email è già registrato.");
          break;
        case "auth/weak-password":
          setErrorMessage("La password deve contenere almeno 6 caratteri.");
          break;
        case "auth/invalid-email":
          setErrorMessage("Inserisci un indirizzo Email valido.");
          break;
        case "auth/operation-not-allowed":
          setErrorMessage("Metodo di accesso temporaneamente non disponibile. Riprova tra qualche istante o contatta il supporto.");
          break;
        default:
          setErrorMessage(err.message || "Si è verificato un errore, riprova.");
      }
    } finally {
      setLoading(false);
    }
  };

  if (gdprCertificate) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center py-10 px-4 font-sans print:bg-white print:py-0">
        <style dangerouslySetInnerHTML={{__html: `
          @media print {
            body { background: white; color: black; }
            .no-print { display: none !important; }
            .print-full { width: 100% !important; max-width: 100% !important; border: none !important; box-shadow: none !important; padding: 0 !important; }
          }
        `}} />
        
        <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-3xl p-8 md:p-12 shadow-2xl relative print-full print:border-none print:shadow-none animate-fadeIn">
          {/* Top Stamp / Badge */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-6 border-b border-slate-100 pb-8 mb-8">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 flex items-center justify-center text-emerald-600 shadow-sm print:bg-transparent">
                <Shield className="w-6 h-6 text-emerald-600" />
              </div>
              <div>
                <h2 className="font-serif text-lg font-extrabold text-slate-900 leading-tight">
                  SforbiciaSmart Privacy
                </h2>
                <p className="text-[10px] text-emerald-600 font-extrabold uppercase tracking-wider">
                  Adempimento Normativo GDPR
                </p>
              </div>
            </div>
            
            <div className="bg-emerald-50/50 border border-emerald-100 px-4 py-2 rounded-2xl flex items-center gap-2 text-emerald-800 text-xs font-bold uppercase tracking-wide shrink-0 print:border-slate-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse print:hidden" />
              <span>Diritto all'Oblio Eseguito</span>
            </div>
          </div>

          <div className="space-y-6">
            <div className="text-center sm:text-left">
              <h1 className="font-serif text-2xl font-extrabold text-slate-900 tracking-tight">
                Certificato di Avvenuta Cancellazione Dati
              </h1>
              <p className="text-xs text-slate-400 mt-1 font-mono uppercase tracking-widest">
                Articolo 17 Regolamento UE 2016/679 (GDPR)
              </p>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Si certifica con la presente che la richiesta di rimozione totale, definitiva e irreversibile di tutte le informazioni relative all'account registrato e ai saloni ad esso associati è stata completata ed eseguita con successo in data odierna.
            </p>

            {/* Core Certificate Details Box */}
            <div className="bg-slate-50 border border-slate-200/60 rounded-2xl p-6 space-y-3.5 text-xs font-medium text-slate-700 print:bg-white print:border-slate-300">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 border-b border-slate-200/40 pb-2.5">
                <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">Identificativo Proprietario (SaaS Owner)</span>
                <span className="font-mono bg-slate-100 text-slate-800 px-2 py-0.5 rounded font-bold print:bg-transparent print:p-0">{gdprCertificate.userId}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 border-b border-slate-200/40 pb-2.5">
                <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">Email di Riferimento Account</span>
                <span className="font-semibold text-slate-900 break-all">{gdprCertificate.userEmail}</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 border-b border-slate-200/40 pb-2.5">
                <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">Data e Ora Adempimento (UTC)</span>
                <span className="font-semibold text-slate-900">{new Date(gdprCertificate.timestamp).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "long", timeStyle: "medium" })}</span>
              </div>
              {!detectIsMobileApp() && (
                <>
                  <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 border-b border-slate-200/40 pb-2.5">
                    <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">ID Sottoscrizione Stripe Disattivata</span>
                    <span className="font-mono text-slate-900 break-all">{gdprCertificate.stripeSubscriptionId}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1 border-b border-slate-200/40 pb-2.5">
                    <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">ID Cliente Stripe Cancellato</span>
                    <span className="font-mono text-slate-900 break-all">{gdprCertificate.stripeCustomerId}</span>
                  </div>
                </>
              )}
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1">
                <span className="text-slate-400 uppercase font-bold tracking-wider text-[10px]">Codice Legal-Hash Certificato</span>
                <span className="font-mono text-emerald-600 bg-emerald-50 border border-emerald-100 px-2.5 py-0.5 rounded font-bold print:bg-transparent print:border-none print:p-0">{gdprCertificate.hash}</span>
              </div>
            </div>

            {/* List of deleted datasets */}
            <div className="space-y-3">
              <h3 className="font-serif text-sm font-bold text-slate-800 uppercase tracking-wide">
                Registri e Data Store Cancellati Permanentemente:
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 font-semibold">
                {gdprCertificate.collections.map((col, index) => (
                  <div key={index} className="flex items-center gap-2 bg-slate-50/50 border border-slate-100 px-3 py-2 rounded-xl print:bg-transparent print:border-none print:p-0">
                    <div className="w-4 h-4 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0 print:bg-transparent">
                      <span className="text-[10px]">✓</span>
                    </div>
                    <span className="truncate">{col}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-amber-50/50 border border-amber-200/60 rounded-2xl p-5 space-y-2 mt-2 text-xs text-amber-800 leading-relaxed print:hidden">
              <h4 className="font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1">
                <span>⚠️</span> Nota per il Titolare
              </h4>
              <p>
                In conformità con il Diritto all'Oblio, tutte le tue credenziali di accesso sono state distrutte ed è stata inviata una conferma formale anche alla tua casella di posta. Ti consigliamo di <strong>stampare questa schermata o salvarla come PDF</strong> per il tuo registro interno di adempimento GDPR. Una volta premuto "Chiudi", questo certificato temporaneo non sarà più recuperabile dai nostri sistemi in quanto non conserviamo più alcuna traccia del tuo account.
              </p>
            </div>

            {/* Print and Close controls */}
            <div className="flex flex-col sm:flex-row items-center gap-3 justify-end pt-4 no-print">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const { jsPDF } = await import("jspdf");
                    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
                    const formattedDate = new Date(gdprCertificate.timestamp).toLocaleString("it-IT", {
                      timeZone: "Europe/Rome",
                      dateStyle: "long",
                      timeStyle: "medium",
                    });

                    // Header bar
                    pdf.setFillColor(26, 58, 143);
                    pdf.rect(0, 0, 210, 32, "F");

                    pdf.setTextColor(255, 255, 255);
                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(17);
                    pdf.text("SforbiciaSmart Privacy - Certificato GDPR", 16, 15);
                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(9.5);
                    pdf.text("Adempimento Articolo 17 Regolamento UE 2016/679 (Diritto all'Oblio)", 16, 23);

                    // Title & Intro
                    pdf.setTextColor(15, 23, 42);
                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(14);
                    pdf.text("Certificato di Avvenuta Cancellazione Dati", 16, 46);

                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(9.5);
                    pdf.setTextColor(71, 85, 105);
                    const introLines = pdf.splitTextToSize(
                      "Si certifica con la presente che la richiesta di rimozione totale, definitiva e irreversibile di tutte le informazioni relative all'account registrato e ai saloni ad esso associati e' stata completata ed eseguita con successo.",
                      178
                    );
                    pdf.text(introLines, 16, 54);

                    // Details Box
                    pdf.setFillColor(248, 250, 252);
                    pdf.setDrawColor(226, 232, 240);
                    pdf.roundedRect(16, 66, 178, 56, 3, 3, "FD");

                    const details: Array<[string, string]> = [
                      ["Identificativo Proprietario (SaaS Owner):", gdprCertificate.userId || "N/A"],
                      ["Email di Riferimento Account:", gdprCertificate.userEmail || "N/A"],
                      ["Data e Ora Adempimento:", formattedDate],
                      ...(!detectIsMobileApp()
                        ? ([
                            ["ID Sottoscrizione Stripe Disattivata:", gdprCertificate.stripeSubscriptionId || "N/A"],
                            ["ID Cliente Stripe Cancellato:", gdprCertificate.stripeCustomerId || "N/A"],
                          ] as Array<[string, string]>)
                        : []),
                      ["Codice Legal-Hash Certificato:", gdprCertificate.hash || "N/A"],
                    ];

                    let yPos = 75;
                    details.forEach(([label, val]) => {
                      pdf.setFont("helvetica", "bold");
                      pdf.setFontSize(8.5);
                      pdf.setTextColor(100, 116, 139);
                      pdf.text(label, 22, yPos);

                      pdf.setFont("helvetica", "bold");
                      pdf.setFontSize(9);
                      pdf.setTextColor(15, 23, 42);
                      pdf.text(String(val), 92, yPos);
                      yPos += 8.2;
                    });

                    // Deleted Collections List
                    yPos = 134;
                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(10.5);
                    pdf.setTextColor(15, 23, 42);
                    pdf.text("Registri e Data Store Cancellati Permanentemente:", 16, yPos);

                    yPos += 8;
                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(8.5);
                    pdf.setTextColor(51, 65, 85);

                    gdprCertificate.collections.forEach((col, idx) => {
                      const colX = idx % 2 === 0 ? 18 : 110;
                      if (idx % 2 === 0 && idx > 0) {
                        yPos += 7;
                      }
                      pdf.setTextColor(5, 150, 105);
                      pdf.setFont("helvetica", "bold");
                      pdf.text("[OK]", colX, yPos);
                      pdf.setTextColor(51, 65, 85);
                      pdf.setFont("helvetica", "normal");
                      pdf.text(String(col), colX + 9, yPos);
                    });

                    // Footer Notice
                    yPos += 16;
                    pdf.setFillColor(254, 243, 199);
                    pdf.setDrawColor(253, 230, 138);
                    pdf.roundedRect(16, yPos, 178, 24, 3, 3, "FD");
                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(8.5);
                    pdf.setTextColor(146, 64, 14);
                    pdf.text("Nota per il Titolare (Adempimento GDPR)", 22, yPos + 7);
                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(8);
                    const noteLines = pdf.splitTextToSize(
                      "Conserva questo documento PDF per il tuo registro interno di adempimento GDPR. Tutte le credenziali di accesso e i dati operativi sono stati rimossi in modo definitivo dai sistemi SforbiciaSmart.",
                      166
                    );
                    pdf.text(noteLines, 22, yPos + 13);

                    // Bottom Seal
                    pdf.setFont("helvetica", "bold");
                    pdf.setFontSize(8);
                    pdf.setTextColor(148, 163, 184);
                    pdf.text("SforbiciaSmart GDPR Compliance Seal - 2026", 105, 285, { align: "center" });

                    const cleanHash = (gdprCertificate.hash || "GDPR").replace(/[^a-zA-Z0-9_-]/g, "");
                    void exportPdfFile(pdf, `Certificato_GDPR_SforbiciaSmart_${cleanHash}.pdf`);
                  } catch (pdfErr) {
                    console.error("Errore generazione PDF GDPR:", pdfErr);
                    window.print();
                  }
                }}
                className="w-full sm:w-auto bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-xl px-6 py-3.5 text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-blue-950/10"
              >
                <Download className="w-4 h-4" />
                Scarica PDF Certificato
              </button>
              
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem("gdpr_erasure_certificate");
                  setGdprCertificate(null);
                }}
                className="w-full sm:w-auto bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 rounded-xl px-6 py-3.5 text-xs font-bold transition-all cursor-pointer text-center"
              >
                Chiudi e Torna al Login
              </button>
            </div>

            <div className="text-center pt-4 border-t border-slate-100">
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                SforbiciaSmart GDPR Compliance Seal • 2026
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#f0f2f5] flex items-center justify-center py-8 px-4 pt-safe pb-safe relative overflow-x-hidden font-sans">
      {/* Lightweight Decorative Radial Glows (GPU-friendly for iOS Safari) */}
      <div
        aria-hidden="true"
        className="absolute -top-40 -left-40 w-96 h-96 rounded-full pointer-events-none"
        style={{ background: "radial-gradient(circle, rgba(238,242,255,0.95) 0%, rgba(238,242,255,0) 70%)" }}
      />
      <div
        aria-hidden="true"
        className="absolute -bottom-40 -right-40 w-[420px] h-[420px] rounded-full pointer-events-none"
        style={{ background: "radial-gradient(circle, rgba(219,234,254,0.85) 0%, rgba(219,234,254,0) 70%)" }}
      />

      {/* Auth Card wrapper */}
      <div className="w-full max-w-md bg-white border border-gray-100/80 rounded-3xl p-6 md:p-8 shadow-xl shadow-gray-200/50 relative z-10 animate-fadeIn my-auto">
        
        {/* Top Navigation Row: Back to Landing Page / Back to Login */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          {onBackToLanding && (
            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#1a3a8f] transition-all bg-slate-100 hover:bg-[#eef2ff] px-3.5 py-1.5 rounded-xl cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Sito Web SforbiciaSmart
            </button>
          )}
          {!isNativeApp && isRegister && (
            <button
              type="button"
              onClick={() => {
                setIsRegister(false);
                setErrorCode("");
                setErrorMessage("");
                setValidationErrors({});
              }}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1a3a8f] hover:text-[#152f73] transition-all bg-[#eef2ff]/50 hover:bg-[#eef2ff] px-3.5 py-1.5 rounded-xl border border-blue-100/30 cursor-pointer shadow-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Torna al Login
            </button>
          )}
        </div>

        {/* Brand Header */}
        <div className="flex flex-col items-center mb-4">
          <div className="w-12 h-12 rounded-2xl bg-[#eef2ff] flex items-center justify-center text-[#1a3a8f] mb-2 shadow-sm">
            <Scissors className="w-6 h-6" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-[#1a2035] tracking-tight text-center">
            SforbiciaSmart
          </h1>
          <p className="text-gray-500 text-xs mt-1 text-center font-medium px-2">
            {!isNativeApp && isRegister
              ? "Crea il tuo account ed entra nel workspace"
              : isNativeApp
              ? "Accedi al tuo account per entrare nell'area operativa"
              : "Gestisci i tuoi saloni con semplicità ed efficienza"}
          </p>
        </div>

        {/* Global Error Callout */}
        {errorMessage && (
          <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-100 text-red-700 text-xs font-semibold flex items-start gap-2.5 animate-fadeIn">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="font-bold">Attenzione</p>
              <p className="font-medium mt-0.5 text-red-600/90 leading-relaxed">{errorMessage}</p>
              {(!isRegister || isNativeApp) &&
                authMethod === "password" &&
                (errorCode === "auth/invalid-credential" ||
                  errorCode === "auth/wrong-password" ||
                  errorCode === "auth/user-not-found") && (
                  <button
                    type="button"
                    disabled={otpSending}
                    onClick={() => {
                      const clean = email.trim().toLowerCase();
                      if (clean && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
                        void requestEmailOtp(clean);
                      } else {
                        switchToOtpMode(clean);
                      }
                    }}
                    className="mt-2.5 inline-flex items-center gap-1.5 bg-white hover:bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/20 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-2xs"
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    Non hai la password? Ricevi il codice via email
                  </button>
                )}
            </div>
          </div>
        )}

        {/* Guided resolution for operation-not-allowed */}
        {errorCode === "auth/operation-not-allowed" && (
          <div className="mb-5 p-4 rounded-2xl bg-blue-50/70 border border-blue-200 text-blue-900 text-xs animate-fadeIn">
            <div className="flex items-center gap-2 mb-2 font-bold text-[#1a3a8f]">
              <Shield className="w-4 h-4 shrink-0 text-[#1a3a8f]" />
              <span>Accesso temporaneamente non disponibile</span>
            </div>
            <p className="text-gray-700 font-medium leading-relaxed">
              Il metodo di accesso selezionato non è al momento attivo. Riprova più tardi o usa il Codice via Email.
            </p>
          </div>
        )}

        {/* Guided resolution for too-many-requests */}
        {errorCode === "auth/too-many-requests" && (
          <div className="mb-5 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs animate-fadeIn">
            <div className="flex items-center gap-2 mb-2 font-bold text-[#b45309]">
              <AlertCircle className="w-4 h-4 shrink-0 text-[#b45309]" />
              <span>Accesso Temporaneamente Bloccato</span>
            </div>
            
            <p className="mb-2 text-gray-700 font-medium leading-relaxed">
              Ci sono stati troppi tentativi consecutivi di accesso non riusciti per questo account.
            </p>

            <div className="bg-white/80 border border-amber-200/50 rounded-xl p-3 text-[11px] leading-relaxed">
              <span className="font-extrabold text-[#b45309] block mb-1">💡 Soluzione Alternativa Istantanea:</span>
              <p className="text-gray-600 font-semibold leading-normal">
                {isNativeApp ? (
                  <>
                    Puoi accedere subito usando il{" "}
                    <button
                      type="button"
                      onClick={() => switchToOtpMode(email)}
                      className="text-[#1a3a8f] font-extrabold underline cursor-pointer"
                    >
                      Codice via Email (6 cifre)
                    </button>{" "}
                    oppure reimpostando la password.
                  </>
                ) : (
                  <>
                    Puoi accedere subito usando <strong className="text-black font-extrabold">"Accedi con Apple"</strong>,{" "}
                    <strong className="text-[#1a3a8f] font-extrabold">"Accedi con Google"</strong>, il{" "}
                    <button
                      type="button"
                      onClick={() => switchToOtpMode(email)}
                      className="text-[#1a3a8f] font-extrabold underline cursor-pointer"
                    >
                      Codice via Email
                    </button>{" "}
                    oppure reimpostando la password.
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {/* Social Sign-In Buttons: Web ONLY (Apple Guideline 3.1.1 prohibits social sign-up/registration paths inside native iOS B2B app) */}
        {!isNativeApp && (
          <>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleAppleSignIn}
                disabled={loading || otpSending || otpVerifying}
                className="w-full flex items-center justify-center gap-2.5 border-2 border-black bg-black hover:bg-neutral-900 active:scale-[0.98] text-white font-bold text-xs rounded-xl py-2.5 shadow-xs hover:shadow-md transition-all cursor-pointer outline-none disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                </svg>
                Accedi con Apple
              </button>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading || otpSending || otpVerifying}
                className="w-full flex items-center justify-center gap-2.5 border-2 border-[#1a3a8f]/10 bg-white hover:bg-[#eef2ff]/30 active:scale-[0.98] text-[#1a2035] font-bold text-xs rounded-xl py-2.5 shadow-xs hover:shadow-md hover:border-[#1a3a8f]/30 transition-all cursor-pointer outline-none disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 12-4.53z" fill="#EA4335"/>
                </svg>
                Accedi con Google
              </button>
              {isRegister && (
                <p className="text-[10px] text-gray-400 text-center leading-relaxed px-1 pt-0.5">
                  Registrandoti con Apple o Google confermi di accettare i{" "}
                  <button
                    type="button"
                    onClick={() => openLegalPage("/termini")}
                    className="text-[#1a3a8f] font-semibold hover:underline cursor-pointer"
                  >
                    Termini
                  </button>
                  , il{" "}
                  <button
                    type="button"
                    onClick={() => openLegalPage("/dpa")}
                    className="text-[#1a3a8f] font-semibold hover:underline cursor-pointer"
                  >
                    DPA
                  </button>{" "}
                  e la{" "}
                  <button
                    type="button"
                    onClick={() => openLegalPage("/privacy")}
                    className="text-[#1a3a8f] font-semibold hover:underline cursor-pointer"
                  >
                    Privacy Policy
                  </button>
                  .
                </p>
              )}
            </div>

            {/* Divider */}
            <div className="relative my-4 flex items-center justify-center">
              <div className="absolute inset-x-0 h-[1px] bg-gray-100" />
              <span className="relative bg-white px-3 text-[9px] font-bold text-gray-400 uppercase tracking-widest">
                Oppure credenziali email
              </span>
            </div>
          </>
        )}

        {/* Login Method Switcher (Email+Password vs 6-Digit Email Code) */}
        {(!isRegister || isNativeApp) && (
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-4" role="tablist" aria-label="Metodo di accesso">
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === "password"}
              onClick={() => {
                setAuthMethod("password");
                setErrorCode("");
                setErrorMessage("");
                setValidationErrors({});
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                authMethod === "password"
                  ? "bg-white text-[#1a3a8f] shadow-xs"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Email e Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === "otp"}
              onClick={() => {
                setAuthMethod("otp");
                setErrorCode("");
                setErrorMessage("");
                setValidationErrors({});
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                authMethod === "otp"
                  ? "bg-white text-[#1a3a8f] shadow-xs"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              Codice via Email
            </button>
          </div>
        )}

        {/* Passwordless 6-Digit Email OTP Login Form */}
        {(!isRegister || isNativeApp) && authMethod === "otp" ? (
          <div className="space-y-3.5 animate-fadeIn">
            {otpStep === "email" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void requestEmailOtp();
                }}
                className="space-y-3"
              >
                <p className="text-[11px] text-slate-500 leading-relaxed bg-slate-50 border border-slate-100 rounded-xl px-3.5 py-2.5">
                  Inserisci l&apos;email del tuo account: riceverai un <strong className="text-slate-700">codice monouso a 6 cifre</strong> per accedere subito senza password.
                </p>

                {/* Anti-bot hidden honeypot */}
                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={otpHoneypot}
                  onChange={(e) => setOtpHoneypot(e.target.value)}
                  className="hidden"
                />

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">
                    Indirizzo Email
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                      <Mail className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="email"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoComplete="email"
                      placeholder={isNativeApp ? "nome@email.it" : "nome@salone.it"}
                      value={email}
                      onChange={(e) => setEmail(e.target.value.replace(/\s+/g, ""))}
                      className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                        validationErrors.email ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                      }`}
                    />
                  </div>
                  {emailSuggestion && (
                    <button
                      type="button"
                      onClick={() => setEmail(emailSuggestion)}
                      className="mt-1.5 text-[11px] font-semibold text-[#1a3a8f] bg-[#eef2ff] hover:bg-blue-100 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                    >
                      Intendevi <span className="underline font-bold">{emailSuggestion}</span>? Tocca per correggere
                    </button>
                  )}
                  {validationErrors.email && (
                    <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.email}</span>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={otpSending || otpCooldown > 0}
                  className="w-full bg-[#1a3a8f] hover:bg-[#152f73] active:scale-[0.98] disabled:opacity-60 text-white rounded-xl py-2.5 text-xs font-semibold shadow-md shadow-blue-900/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {otpSending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Invio codice in corso...
                    </>
                  ) : otpCooldown > 0 ? (
                    <>Attendi {otpCooldown}s per riprovare</>
                  ) : (
                    <>
                      Invia codice a 6 cifre
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void verifyEmailOtp();
                }}
                className="space-y-3.5"
              >
                {otpInfoMessage && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-800 text-[11px] font-medium flex items-start gap-2.5 leading-relaxed">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{otpInfoMessage}</span>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                      Codice a 6 cifre
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpStep("email");
                        setOtpCode("");
                        setOtpInfoMessage("");
                        setErrorCode("");
                        setErrorMessage("");
                      }}
                      className="text-[11px] font-semibold text-[#1a3a8f] hover:underline cursor-pointer"
                    >
                      Cambia email
                    </button>
                  </div>
                  <input
                    ref={otpInputRef}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={otpCode}
                    onChange={(e) => handleOtpCodeInputChange(e.target.value)}
                    disabled={otpVerifying}
                    className="w-full bg-gray-50 border border-gray-200 focus:border-[#1a3a8f] rounded-xl px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.45em] text-[#1a2035] outline-none transition-all disabled:opacity-60"
                  />
                </div>

                <button
                  type="submit"
                  disabled={otpVerifying || otpCode.length !== 6}
                  className="w-full bg-[#1a3a8f] hover:bg-[#152f73] active:scale-[0.98] disabled:opacity-60 text-white rounded-xl py-2.5 text-xs font-semibold shadow-md shadow-blue-900/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {otpVerifying ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Verifica in corso...
                    </>
                  ) : (
                    <>
                      Verifica e Accedi
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between pt-1 text-[11px]">
                  <span className="text-slate-400 font-medium">Non hai ricevuto l&apos;email?</span>
                  <button
                    type="button"
                    disabled={otpSending || otpCooldown > 0}
                    onClick={() => void requestEmailOtp()}
                    className="inline-flex items-center gap-1 font-bold text-[#1a3a8f] hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${otpSending ? "animate-spin" : ""}`} />
                    {otpCooldown > 0 ? `Invia nuovo codice (${otpCooldown}s)` : "Invia nuovo codice"}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
        /* Email/Password Auth Form */
        <form onSubmit={handleSubmit} className="space-y-3">
          {!isNativeApp && isRegister && (
            <>
              {/* Names row */}
              <div className="grid grid-cols-2 gap-3 animate-fadeIn">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">
                    Nome
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                      <User className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="text"
                      required
                      placeholder="Mario"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                        validationErrors.firstName ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                      }`}
                    />
                  </div>
                  {validationErrors.firstName && (
                    <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.firstName}</span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">
                    Cognome
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                      <User className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="text"
                      required
                      placeholder="Rossi"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                        validationErrors.lastName ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                      }`}
                    />
                  </div>
                  {validationErrors.lastName && (
                    <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.lastName}</span>
                  )}
                </div>
              </div>

              {/* Phone number with country prefix (Optional per Apple Guideline 5.1.1(v)) */}
              <div className="space-y-1 animate-fadeIn">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">
                  Numero di Telefono / Cellulare (Facoltativo)
                </label>
                <div className="flex gap-2">
                  <select
                    value={phonePrefix}
                    onChange={(e) => setPhonePrefix(e.target.value)}
                    className="bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-semibold outline-none focus:border-[#1a3a8f] cursor-pointer"
                  >
                    {COUNTRY_PREFIXES.map((cp) => (
                      <option key={cp.code} value={cp.code}>
                        {cp.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                      <Phone className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="tel"
                      placeholder="333 1234567 (opzionale)"
                      value={phoneBody}
                      onChange={(e) => setPhoneBody(e.target.value)}
                      className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                        validationErrors.phone ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                      }`}
                    />
                  </div>
                </div>
                {validationErrors.phone && (
                  <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.phone}</span>
                )}
              </div>
            </>
          )}

          {/* Email input */}
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1">
              Indirizzo Email
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                <Mail className="w-3.5 h-3.5" />
              </span>
              <input
                type="email"
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="email"
                placeholder={isNativeApp ? "nome@email.it" : "nome@salone.it"}
                value={email}
                onChange={(e) => setEmail(e.target.value.replace(/\s+/g, ""))}
                className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                  validationErrors.email ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                }`}
              />
            </div>
            {emailSuggestion && (
              <button
                type="button"
                onClick={() => setEmail(emailSuggestion)}
                className="mt-1.5 text-[11px] font-semibold text-[#1a3a8f] bg-[#eef2ff] hover:bg-blue-100 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
              >
                Intendevi <span className="underline font-bold">{emailSuggestion}</span>? Tocca per correggere
              </button>
            )}
            {validationErrors.email && (
              <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.email}</span>
            )}
          </div>

          {/* Password input */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                Password
              </label>
              {(!isRegister || isNativeApp) && (
                <button
                  type="button"
                  onClick={() => {
                    setForgotSuccess("");
                    setForgotError("");
                    setShowForgotModal(true);
                  }}
                  className="text-[10px] font-semibold text-[#1a3a8f] hover:underline cursor-pointer focus:outline-none"
                >
                  Password dimenticata?
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                <Lock className="w-3.5 h-3.5" />
              </span>
              <input
                type="password"
                required
                placeholder="Almeno 6 caratteri"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`w-full bg-gray-50 border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none transition-all ${
                  validationErrors.password ? "border-red-300 focus:border-red-500" : "border-gray-200 focus:border-[#1a3a8f]"
                }`}
              />
            </div>
            {validationErrors.password && (
              <span className="text-[10px] text-red-500 font-bold mt-1 block">{validationErrors.password}</span>
            )}
          </div>

          {!isNativeApp && isRegister && (
            <div className="pt-1 space-y-1 animate-fadeIn">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedLegal}
                  onChange={(e) => {
                    setAcceptedLegal(e.target.checked);
                    if (e.target.checked && validationErrors.acceptedLegal) {
                      setValidationErrors((prev) => {
                        const next = { ...prev };
                        delete next.acceptedLegal;
                        return next;
                      });
                    }
                  }}
                  className="mt-0.5 w-4 h-4 rounded border-gray-300 text-[#1a3a8f] focus:ring-[#1a3a8f] cursor-pointer shrink-0 accent-[#1a3a8f]"
                />
                <span className="text-[11px] text-gray-600 leading-relaxed">
                  Dichiaro di accettare i{" "}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      openLegalPage("/termini");
                    }}
                    className="text-[#1a3a8f] font-bold hover:underline cursor-pointer"
                  >
                    Termini di Servizio
                  </button>{" "}
                  e l&apos;
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      openLegalPage("/dpa");
                    }}
                    className="text-[#1a3a8f] font-bold hover:underline cursor-pointer"
                  >
                    Accordo DPA (Art. 28 GDPR)
                  </button>
                  , e confermo di aver letto l&apos;
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      openLegalPage("/privacy");
                    }}
                    className="text-[#1a3a8f] font-bold hover:underline cursor-pointer"
                  >
                    Informativa Privacy
                  </button>
                  . *
                </span>
              </label>
              {validationErrors.acceptedLegal && (
                <span className="text-[10px] text-red-500 font-bold block pl-6">
                  {validationErrors.acceptedLegal}
                </span>
              )}
            </div>
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#1a3a8f] hover:bg-[#152f73] active:scale-[0.98] text-white rounded-xl py-2.5 text-xs font-semibold shadow-md shadow-blue-900/20 flex items-center justify-center gap-2 transition-all cursor-pointer mt-4"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Elaborazione...
              </>
            ) : (
              <>
                {!isNativeApp && isRegister ? "Registrati ora" : "Accedi adesso"}
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>

          {(!isRegister || isNativeApp) && (
            <button
              type="button"
              onClick={() => switchToOtpMode(email)}
              className="w-full bg-slate-50 hover:bg-[#eef2ff] border border-slate-200 hover:border-[#1a3a8f]/30 text-[#1a2035] hover:text-[#1a3a8f] rounded-xl py-2.5 text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#1a3a8f]" />
              Entra senza password (Codice via Email)
            </button>
          )}
        </form>
        )}

        {/* Toggle Mode (Web Only — Apple Guideline 3.1.1 prohibits business account registration inside the native app) */}
        <div className="mt-5 pt-4 border-t border-gray-100 flex flex-col items-center gap-1">
          {!isNativeApp && (
            <>
              <p className="text-[11px] text-gray-500 font-medium">
                {isRegister ? "Hai già un account gestore?" : "Nuovo gestore? Registra il tuo negozio"}
              </p>
              <button
                type="button"
                onClick={() => {
                  const nextRegister = !isRegister;
                  setIsRegister(nextRegister);
                  if (nextRegister) {
                    setAuthMethod("password");
                  }
                  setErrorCode("");
                  setErrorMessage("");
                  setValidationErrors({});
                }}
                className="text-[11px] font-bold text-[#1a3a8f] hover:text-[#152f73] underline-offset-4 hover:underline transition-all cursor-pointer"
              >
                {isRegister ? "Ritorna alla schermata di login" : "Crea un account gestore"}
              </button>
            </>
          )}
          <div className={`${!isNativeApp ? "mt-3 pt-2.5 border-t border-gray-100" : ""} w-full flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-gray-400 font-medium`}>
            <button
              type="button"
              onClick={() => openLegalPage("/privacy")}
              className="hover:text-[#1a3a8f] underline-offset-2 hover:underline cursor-pointer"
            >
              Privacy Policy
            </button>
            <span aria-hidden="true">•</span>
            <button
              type="button"
              onClick={() => openLegalPage("/termini")}
              className="hover:text-[#1a3a8f] underline-offset-2 hover:underline cursor-pointer"
            >
              Termini di Servizio
            </button>
            <span aria-hidden="true">•</span>
            <button
              type="button"
              onClick={() => openLegalPage("/dpa")}
              className="hover:text-[#1a3a8f] underline-offset-2 hover:underline cursor-pointer"
            >
              DPA (Art. 28)
            </button>
          </div>
        </div>

        {/* FORGOT PASSWORD MODAL */}
        {showForgotModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn">
            <div className="bg-white rounded-2xl border border-gray-100 max-w-md w-full shadow-2xl p-6 md:p-8 animate-scaleUp relative">
              
              <button
                type="button"
                onClick={() => setShowForgotModal(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-all p-1.5 hover:bg-gray-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="mb-5 text-center">
                <div className="w-12 h-12 rounded-full bg-blue-50 text-[#1a3a8f] flex items-center justify-center mx-auto mb-3">
                  <Shield className="w-6 h-6" />
                </div>
                <h3 className="font-serif text-lg font-bold text-[#1a2035]">
                  Recupero Password
                </h3>
                <p className="text-xs text-gray-500 mt-1 max-w-xs mx-auto">
                  Inserisci la tua email e ti invieremo un link per reimpostare la tua password in sicurezza tramite Zoho Mail.
                </p>
              </div>

              <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
                {forgotSuccess && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-800 text-xs font-semibold flex items-start gap-2.5">
                    <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{forgotSuccess}</span>
                  </div>
                )}

                {forgotError && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-100 text-red-800 text-xs font-semibold flex items-start gap-2.5">
                    <AlertCircle className="w-4.5 h-4.5 text-red-500 shrink-0 mt-0.5" />
                    <span>{forgotError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                    Indirizzo Email dell'Account
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-gray-400">
                      <Mail className="w-3.5 h-3.5" />
                    </span>
                    <input
                      type="email"
                      required
                      placeholder="es: nome@esempio.com"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-[#1a2035] font-medium outline-none focus:border-[#1a3a8f] transition-all"
                    />
                  </div>
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowForgotModal(false)}
                    className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl py-2.5 text-xs font-semibold transition-all cursor-pointer"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="flex-1 bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-xl py-2.5 text-xs font-semibold shadow-md shadow-blue-900/15 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    {forgotLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Invio...
                      </>
                    ) : (
                      <>
                        <span>Invia Link</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </form>

            </div>
          </div>
        )}

      </div>
    </div>
  );
}
