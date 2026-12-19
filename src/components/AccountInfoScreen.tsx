import React, { useEffect, useState } from "react";
import { useBusiness } from "../context/BusinessContext";
import { doc, setDoc, getDoc, onSnapshot, collection, query, where, DocumentData, getDocs, writeBatch, deleteDoc } from "firebase/firestore";
import { db, auth, handleFirestoreError, OperationType } from "../lib/firebase";
import { updatePassword, reauthenticateWithCredential, linkWithCredential, EmailAuthProvider, signOut, deleteUser } from "firebase/auth";
import { 
  FileText, 
  Building, 
  Save, 
  Loader2, 
  CheckCircle, 
  AlertCircle,
  Mail,
  UserCheck,
  Calendar,
  Phone,
  User,
  CreditCard,
  ExternalLink,
  Check,
  Lock,
  Building2,
  Inbox,
  ArrowRight,
  Sparkles,
  Trash2,
  BellRing,
  RefreshCw,
  ShieldCheck,
  KeyRound
} from "lucide-react";
import EmailRemindersPanel from "./EmailRemindersPanel";
import { BusinessSettings } from "../types";
import { PLAN_LIMITS, isElitePlan, normalizePlanKey, hasLookStudioAccess, getPlanLimits } from "../lib/plans";
import { authFetch } from "../lib/api";
import { openExternalUrl } from "../lib/navigation";
import { useNotification } from "../context/NotificationContext";
import { COUNTRY_PREFIXES, splitPhoneNumber, isValidPartitaIva } from "../lib/validation";
import { detectIsMobileApp } from "../lib/platform";
import { usePaidPlansEnabled } from "../lib/billingStatus";
import {
  reauthenticateAppleForDeletion,
  reauthenticateGoogleForDeletion,
  isUserCancelledAuthError,
} from "../lib/socialAuth";
export { isValidPartitaIva, detectIsMobileApp };

// Simple email/PEC validation helper
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Simple SDI validation helper (7 alphanumeric characters)
function isValidSDI(sdi: string): boolean {
  if (!sdi) return true; // Optional field
  return /^[a-zA-Z0-9]{7}$/.test(sdi);
}

// Simple CAP validation helper (5 digits)
function isValidCAP(cap: string): boolean {
  if (!cap) return true; // Optional field
  return /^\d{5}$/.test(cap);
}

export function isValidCodiceFiscale(cf: string): boolean {
  if (!cf) return false;
  const cleaned = cf.replace(/\s+/g, "").toUpperCase();
  return cleaned.length === 16 || cleaned.length === 11;
}

export default function AccountInfoScreen() {
  const { 
    user, 
    userRole, 
    ownerId, 
    salons, 
    allSalons,
    isEmailVerified, 
    verificationDaysRemaining, 
    sendVerificationEmail 
  } = useBusiness();
  const { showWarning, showInfo, showSuccess, showError, confirm } = useNotification();
  const isNativeApp = detectIsMobileApp();
  const { paidPlansEnabled } = usePaidPlansEnabled();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<"profilo" | "fatturazione" | "automazioni" | "abbonamento">("profilo");
  const [copiedTenantId, setCopiedTenantId] = useState(false);
  const [hasPasswordProvider, setHasPasswordProvider] = useState<boolean>(() =>
    Boolean(auth.currentUser?.providerData.some((p) => p.providerId === "password"))
  );

  // Purpose-isolated 6-digit Email OTP state for native non-password account deletion
  const [deleteOtpCode, setDeleteOtpCode] = useState("");
  const [deleteOtpSent, setDeleteOtpSent] = useState(false);
  const [deleteOtpLoading, setDeleteOtpLoading] = useState(false);
  const [deleteOtpCooldown, setDeleteOtpCooldown] = useState(0);
  const [deleteOtpInfo, setDeleteOtpInfo] = useState("");

  useEffect(() => {
    setHasPasswordProvider(
      Boolean(auth.currentUser?.providerData.some((p) => p.providerId === "password"))
    );
  }, [user]);

  useEffect(() => {
    if (deleteOtpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setDeleteOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deleteOtpCooldown]);

  const handleRequestDeleteOtp = async () => {
    setDeleteError("");
    setDeleteOtpInfo("");
    setDeleteOtpLoading(true);
    try {
      const resp = await authFetch("/api/account/delete-otp/request", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) {
        if (typeof data?.retryAfterSec === "number" && data.retryAfterSec > 0) {
          setDeleteOtpCooldown(data.retryAfterSec);
        }
        setDeleteError(data?.error || "Impossibile inviare il codice di conferma via email. Riprova tra poco.");
        return;
      }
      setDeleteOtpSent(true);
      setDeleteOtpCooldown(typeof data?.cooldownSec === "number" ? data.cooldownSec : 60);
      setDeleteOtpInfo(
        `Codice a 6 cifre inviato a ${auth.currentUser?.email || "la tua email"} (valido 10 minuti). Controlla anche Spam.`
      );
    } catch {
      setDeleteError("Errore di connessione durante l'invio del codice di conferma. Riprova.");
    } finally {
      setDeleteOtpLoading(false);
    }
  };
  
  // Email Verification States
  const [verificationSending, setVerificationSending] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState<{ success: boolean; message: string } | null>(null);

  const handleSendVerificationEmail = async () => {
    setVerificationSending(true);
    setVerificationFeedback(null);
    try {
      const result = await sendVerificationEmail();
      if (result.success) {
        setVerificationFeedback({
          success: true,
          message: result.message || "Email di verifica inviata! Controlla la tua casella di posta (incluso Spam).",
        });
      } else {
        setVerificationFeedback({
          success: false,
          message: result.message || "Impossibile inviare l'email. Riprova tra poco.",
        });
      }
    } catch {
      setVerificationFeedback({
        success: false,
        message: "Errore durante l'invio. Verifica la connessione e riprova.",
      });
    } finally {
      setVerificationSending(false);
    }
  };
  
  // Tab Profilo States
  const [ownerNome, setOwnerNome] = useState("");
  const [ownerTelefono, setOwnerTelefono] = useState("");
  const [ownerPhonePrefix, setOwnerPhonePrefix] = useState("+39");
  const [ownerPhoneBody, setOwnerPhoneBody] = useState("");

  // Tab Dati di Fatturazione States
  const [ragioneSociale, setRagioneSociale] = useState("");
  const [partitaIva, setPartitaIva] = useState("");
  const [codiceFiscale, setCodiceFiscale] = useState("");
  const [via, setVia] = useState("");
  const [citta, setCitta] = useState("");
  const [cap, setCap] = useState("");
  const [provincia, setProvincia] = useState("");
  const [sdi, setSdi] = useState("");
  const [pec, setPec] = useState("");

  // SaaS Subscription States
  const [userPlan, setUserPlan] = useState("free");
  const [subscriptionStatus, setSubscriptionStatus] = useState("trialing");
  const [trialStartDate, setTrialStartDate] = useState("");
  const [trialEndDate, setTrialEndDate] = useState("");
  const [stripeCustomerId, setStripeCustomerId] = useState("");
  const [stripeSubscriptionId, setStripeSubscriptionId] = useState("");
  const [activeBillingCycle, setActiveBillingCycle] = useState<"monthly" | "yearly" | "">("");
  const [cancelAtPeriodEnd, setCancelAtPeriodEnd] = useState(false);
  const [currentPeriodEnd, setCurrentPeriodEnd] = useState("");
  const [isYearlyBilling, setIsYearlyBilling] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [syncingStripe, setSyncingStripe] = useState(false);

  // Password Change States
  const [currentPasswordForChange, setCurrentPasswordForChange] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordChangeLoading, setPasswordChangeLoading] = useState(false);
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState("");
  const [passwordChangeError, setPasswordChangeError] = useState("");
  
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // GDPR Account Deletion States
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [churnReason, setChurnReason] = useState("");

  // Platform Owner-only Store Reviewer Demo provisioning states
  const isPlatformOwner = (user?.email || "").trim().toLowerCase() === "emanuelegramegna27@gmail.com";
  const [reviewerPassword, setReviewerPassword] = useState("");
  const [reviewerProvisioning, setReviewerProvisioning] = useState(false);
  const [reviewerFeedback, setReviewerFeedback] = useState<{ success: boolean; message: string } | null>(null);

  const handleProvisionReviewerDemo = async () => {
    setReviewerFeedback(null);
    if (reviewerPassword.trim() && reviewerPassword.trim().length < 8) {
      setReviewerFeedback({ success: false, message: "La password deve contenere almeno 8 caratteri." });
      return;
    }
    setReviewerProvisioning(true);
    try {
      const resp = await authFetch("/api/admin/seed-reviewer-demo", {
        method: "POST",
        body: JSON.stringify({
          password: reviewerPassword.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || "Errore durante l'attivazione dell'account demo revisori.");
      }
      setReviewerFeedback({
        success: true,
        message: `${data.message} Email: ${data.demoEmail || "reviewer@sforbiciasmart.app"}`,
      });
    } catch (err: any) {
      setReviewerFeedback({
        success: false,
        message: err?.message || "Impossibile configurare l'account demo revisori.",
      });
    } finally {
      setReviewerProvisioning(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (userRole !== "owner") {
      setDeleteError("Solo il Proprietario dell'account può richiedere l'eliminazione dei dati.");
      return;
    }
    if (!ownerId) {
      setDeleteError("Nessun identificativo utente trovato.");
      return;
    }
    if (deleteConfirmText !== "ELIMINA DEFINITIVAMENTE") {
      setDeleteError("Testo di conferma non corretto. Digita 'ELIMINA DEFINITIVAMENTE' per procedere.");
      return;
    }

    const providers = auth.currentUser?.providerData || [];
    const isEmailUser = providers.some(p => p.providerId === "password");
    const isAppleUser = providers.some(p => p.providerId === "apple.com");
    const isGoogleUser = providers.some(p => p.providerId === "google.com");
    const useNativeEmailOtpDelete = isNativeApp && !isEmailUser;
    const cleanDeleteOtp = deleteOtpCode.replace(/\D/g, "").slice(0, 6);

    if (isEmailUser && !deletePassword) {
      setDeleteError("Inserisci la tua password attuale per autorizzare la cancellazione sicura dell'account.");
      return;
    }

    if (useNativeEmailOtpDelete && cleanDeleteOtp.length !== 6) {
      setDeleteError("Richiedi e inserisci il codice di conferma a 6 cifre inviato alla tua email per autorizzare l'eliminazione.");
      return;
    }

    setDeletingAccount(true);
    setDeleteError("");

    let appleAuthorizationCode: string | undefined;
    let appleRedirectUri: string | undefined;
    let appleClientType: "ios" | "web" = isNativeApp ? "ios" : "web";

    try {
      // 1. Riautenticazione preventiva lato client (Email/Password, oppure Email OTP su app nativa, oppure Apple/Google solo su Web)
      if (auth.currentUser && isEmailUser) {
        try {
          const credential = EmailAuthProvider.credential(auth.currentUser.email || "", deletePassword);
          await reauthenticateWithCredential(auth.currentUser, credential);
          console.log("[GDPR] Riautenticazione client-side eseguita con successo.");
        } catch (reauthErr: any) {
          console.error("Errore durante la riautenticazione:", reauthErr);
          let userFriendlyMsg = "La password inserita non è corretta. Riprova.";
          if (reauthErr.code === "auth/wrong-password") {
            userFriendlyMsg = "Password errata. Riprova per favore.";
          } else if (reauthErr.message) {
            userFriendlyMsg = `Errore di verifica password: ${reauthErr.message}`;
          }
          throw new Error(userFriendlyMsg);
        }
      } else if (useNativeEmailOtpDelete) {
        // Su iOS/Android nativo la conferma identità avviene via OTP email purpose-isolated lato server (nessun redirect OAuth esterno)
        console.log("[GDPR] Conferma eliminazione account nativo tramite OTP email a 6 cifre.");
      } else if (auth.currentUser && isAppleUser) {
        try {
          const appleReauth = await reauthenticateAppleForDeletion();
          appleAuthorizationCode = appleReauth.authorizationCode;
          appleRedirectUri = appleReauth.redirectUri;
          appleClientType = appleReauth.clientType;
          console.log("[GDPR] Riautenticazione Apple completata per revoca token e cancellazione.");
        } catch (appleReauthErr: any) {
          if (isUserCancelledAuthError(appleReauthErr)) {
            throw new Error("Conferma con Apple annullata. Nessun dato è stato eliminato.");
          }
          console.error("Errore durante la riautenticazione Apple:", appleReauthErr);
          throw new Error("Impossibile verificare l'identità con Apple prima della cancellazione. Riprova.");
        }
      } else if (auth.currentUser && isGoogleUser) {
        try {
          await reauthenticateGoogleForDeletion();
          console.log("[GDPR] Riautenticazione Google completata.");
        } catch (googleReauthErr: any) {
          if (isUserCancelledAuthError(googleReauthErr)) {
            throw new Error("Conferma con Google annullata. Nessun dato è stato eliminato.");
          }
          console.warn("[GDPR] Riautenticazione Google non completata, proseguo con verifica sessione:", googleReauthErr);
        }
      }

      // 2. Chiamata immediata al backend: registra eventuale micro-sondaggio, elimina in parallelo tutte le 16 collezioni Firestore,
      // cancella Stripe, revoca il token Apple (su Web), rimuove Receptionist + Titolare da Auth e invia email GDPR.
      if (churnReason.trim()) {
        await authFetch("/api/feedback/churn", {
          method: "POST",
          body: JSON.stringify({
            actionType: "account_delete",
            reason: churnReason.trim(),
            previousPlan: userPlan,
          }),
        }).catch(() => {});
      }
      const userEmail = auth.currentUser?.email || "";
      const response = await authFetch("/api/account/delete", {
        method: "POST",
        body: JSON.stringify({ 
          userId: ownerId, 
          email: userEmail, 
          stripeCustomerId,
          stripeSubscriptionId,
          ...(useNativeEmailOtpDelete
            ? {
                deleteOtpCode: cleanDeleteOtp,
                requireOtpVerification: true,
              }
            : {}),
          ...(!isNativeApp && isAppleUser
            ? {
                isAppleUser: true,
                appleAuthorizationCode,
                appleRedirectUri,
                appleClientType,
              }
            : {}),
        })
      });

      const data = await response.json();
      if (!data.success) {
        throw new Error(data.error || "Impossibile completare l'eliminazione dei dati aziendali dal database.");
      }

      // 2.5. Fallback client-side IN PARALLELO solo se il backend non aveva accesso diretto a Firestore (es. ambiente dev senza Service Account)
      if (!data.backendFirestoreCleaned) {
        console.log("[GDPR Client Fallback] Avvio rimozione parallela dati da Firestore...");
        const deleteDocsInChunks = async (docs: { ref: any; id: string }[], label: string) => {
          const CHUNK_SIZE = 400;
          for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
            const chunk = docs.slice(i, i + CHUNK_SIZE);
            try {
              const batch = writeBatch(db);
              chunk.forEach((docSnap) => batch.delete(docSnap.ref));
              await batch.commit();
            } catch (batchErr) {
              console.warn(`[GDPR Client] Batch fallito per ${label} (chunk ${i}), provo eliminazione individuale:`, batchErr);
              await Promise.all(
                chunk.map((docSnap) =>
                  deleteDoc(docSnap.ref).catch((singleErr) => {
                    console.error(`[GDPR Client] Impossibile eliminare doc ${docSnap.id} in ${label}:`, singleErr);
                  })
                )
              );
            }
          }
        };

        const collectionsToClean = [
          "salons",
          "team",
          "customers",
          "services",
          "inventory",
          "appointments",
          "custom_prices",
          "reports_history",
          "campaigns",
          "product_sales",
          "categories",
          "reserved_slots",
          "salon_expenses",
          "waitlist",
          "winback_promos",
          "technical_sheets"
        ];

        await Promise.all([
          ...collectionsToClean.map(async (colName) => {
            try {
              const q = query(collection(db, colName), where("ownerId", "==", ownerId));
              const snapshot = await getDocs(q);
              if (!snapshot.empty) {
                await deleteDocsInChunks(snapshot.docs, colName);
              }
            } catch (colErr) {
              console.error(`[GDPR Client] Errore nella rimozione della collezione ${colName}:`, colErr);
            }
          }),
          (async () => {
            try {
              const qUsers = query(collection(db, "users"), where("tenant_id", "==", ownerId));
              const snapshotUsers = await getDocs(qUsers);
              if (!snapshotUsers.empty) {
                await deleteDocsInChunks(snapshotUsers.docs, "users");
              }
            } catch (usersErr) {
              console.error("[GDPR Client] Errore nella rimozione degli utenti secondari:", usersErr);
            }
          })(),
          deleteDoc(doc(db, "users", ownerId)).catch((ownerUserErr) => {
            console.error("[GDPR Client] Errore non bloccante nella rimozione del proprietario da 'users':", ownerUserErr);
          }),
          deleteDoc(doc(db, "business_settings", ownerId)).catch((settingsErr) => {
            console.error("[GDPR Client] Errore non bloccante nella rimozione di business_settings:", settingsErr);
          }),
        ]);
      }

      // Salva il Certificato di Erasure GDPR in localStorage per mostrarlo nella schermata di Login
      const gdprReceipt = {
        userId: ownerId,
        userEmail: userEmail || "proprietario@sforbiciasmart.app",
        timestamp: new Date().toISOString(),
        hash: "SM-GDPR-" + Math.random().toString(36).substring(2, 10).toUpperCase() + "-" + Date.now().toString().slice(-4),
        stripeCustomerId: stripeCustomerId || "Nessuno (nessun pagamento effettuato)",
        stripeSubscriptionId: stripeSubscriptionId || "Nessun abbonamento attivo",
        collections: [
          "salons (Sedi e Saloni)",
          "team (Staff e Collaboratori)",
          "customers (PII dei Clienti)",
          "services (Trattamenti e Listini)",
          "inventory (Magazzino Prodotti)",
          "appointments (Agenda e Storico Appuntamenti)",
          "custom_prices (Listini Personalizzati)",
          "reports_history (Report di Cassa)",
          "campaigns (Marketing)",
          "product_sales (Registri di Cassa Vendite)",
          "categories (Gruppi Listino)",
          "reserved_slots (Orari Chiusura)",
          "salon_expenses (Spese e Costi Gestione)",
          "waitlist (Lista d'Attesa & Magic Link)",
          "winback_promos (Promozioni Recupero Clienti)",
          "technical_sheets (Cronologia Schede Tecniche)",
          "online_booking_configs (Configurazioni Prenotazioni Online)",
          "online_booking_requests (Richieste Prenotazioni Online)",
          "business_settings (Fatturazione Elettronica & Profilo)",
          "users (Accessi Multi-Tenant, Account Receptionist e Operatore)",
          ...(detectIsMobileApp() ? [] : ["stripe (Record di pagamento e abbonamenti)"]),
          ...(isAppleUser ? ["apple.com (Revoca collegamento Sign in with Apple)"] : []),
        ]
      };
      localStorage.setItem("gdpr_erasure_certificate", JSON.stringify(gdprReceipt));

      // 3. Elimina definitivamente l'utente da Firebase Authentication lato client (se non già rimosso dal backend)
      if (auth.currentUser) {
        try {
          await deleteUser(auth.currentUser);
          console.log("Account utente rimosso da Firebase Authentication con successo.");
        } catch (authErr: any) {
          if (authErr?.code !== "auth/user-not-found" && authErr?.code !== "auth/user-token-expired") {
            console.error("Errore durante l'eliminazione dell'account da Firebase Authentication:", authErr);
            throw new Error(`I tuoi dati sono stati rimossi, ma non è stato possibile rimuovere le credenziali di accesso: ${authErr.message || authErr}`);
          }
        }
      }

      // 4. Logout definitivo
      await signOut(auth).catch(() => {});
    } catch (err: any) {
      console.error("Errore durante l'eliminazione dell'account:", err);
      setDeleteError(err.message || "Si è verificato un errore durante la procedura di rimozione dei dati.");
    } finally {
      setDeletingAccount(false);
    }
  };

  // Guard: non-owner staff (receptionist/operator) cannot access billing or subscription tabs
  useEffect(() => {
    if (userRole !== "owner" && activeTab !== "profilo") {
      setActiveTab("profilo");
    }
  }, [userRole, activeTab]);

  useEffect(() => {
    if (!ownerId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg("");

    // Read business settings using onSnapshot for live reactivity
    const docRef = doc(db, "business_settings", ownerId);
    const unsubscribe = onSnapshot(docRef, (snap) => {
      if (snap.exists()) {
        const data = snap.data() as BusinessSettings;
        setPartitaIva(data.partitaIvaPrincipale || "");
        setCodiceFiscale(data.codiceFiscale || "");
        if (userRole === "owner") {
          setOwnerNome(data.ownerNome || "");
          setOwnerTelefono(data.ownerTelefono || "");
          const parsed = splitPhoneNumber(data.ownerTelefono || "");
          setOwnerPhonePrefix(parsed.prefix);
          setOwnerPhoneBody(parsed.number);
        }
        setRagioneSociale(data.ragioneSociale || "");
        setVia(data.via || "");
        setCitta(data.citta || "");
        setCap(data.cap || "");
        setProvincia(data.provincia || "");
        setSdi(data.sdi || "");
        setPec(data.pec || "");
        setUserPlan(normalizePlanKey(data.userPlan));
        setSubscriptionStatus(data.subscriptionStatus || "trialing");
        setTrialStartDate(data.trialStartDate || "");
        setTrialEndDate(data.trialEndDate || "");
        setStripeCustomerId(data.stripeCustomerId || "");
        setStripeSubscriptionId(data.stripeSubscriptionId || "");
        setActiveBillingCycle(data.billingCycle === "yearly" ? "yearly" : data.billingCycle === "monthly" ? "monthly" : "");
        setCancelAtPeriodEnd(Boolean(data.cancelAtPeriodEnd));
        setCurrentPeriodEnd(data.currentPeriodEnd || "");
      }
      setLoading(false);
    }, (err) => {
      console.error("Error loading business settings:", err);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [ownerId, userRole]);

  // Auto-open Abbonamento tab & live-sync Stripe state when returning from Stripe Customer Portal
  useEffect(() => {
    if (userRole !== "owner" || !ownerId) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const isPortalReturn = params.get("portal_return") === "true";
      if (isPortalReturn) {
        setActiveTab("abbonamento");
        window.history.replaceState({}, document.title, window.location.pathname);
        (async () => {
          setSyncingStripe(true);
          try {
            const resp = await authFetch("/api/stripe/sync-subscription", { method: "POST" });
            const data = await resp.json();
            if (resp.ok && data.success && data.synced) {
              setUserPlan(data.userPlan || "free");
              setSubscriptionStatus(data.subscriptionStatus || "active");
              setStripeCustomerId(data.stripeCustomerId || "");
              setStripeSubscriptionId(data.stripeSubscriptionId || "");
              setActiveBillingCycle(data.billingCycle || "");
              setCancelAtPeriodEnd(Boolean(data.cancelAtPeriodEnd));
              setCurrentPeriodEnd(data.currentPeriodEnd || "");
              if (data.cancelledDuplicatesCount > 0) {
                showSuccess(
                  `Stato Stripe sincronizzato e ${data.cancelledDuplicatesCount} abbonament${data.cancelledDuplicatesCount === 1 ? "o duplicato chiuso" : "i duplicati chiusi"} automaticamente.`,
                  "Abbonamento Sincronizzato"
                );
              } else {
                showSuccess("Stato abbonamento sincronizzato in tempo reale con Stripe.", "Abbonamento Aggiornato");
              }
            }
          } catch (syncErr) {
            console.error("[Stripe Portal Return Sync] Errore:", syncErr);
          } finally {
            setSyncingStripe(false);
          }
        })();
      }
    } catch {
      // ignore URL parsing errors
    }
  }, [ownerId, userRole]);

  // Fetch collaborator/receptionist details if the logged in user is a receptionist
  useEffect(() => {
    if (userRole === "owner" || !user) return;

    const emailKey = user.email ? user.email.toLowerCase() : "";
    const altEmailKey = emailKey.endsWith("@gmail.com") 
      ? emailKey.replace("@gmail.com", "@gmal.com")
      : emailKey.endsWith("@gmal.com")
        ? emailKey.replace("@gmal.com", "@gmail.com")
        : "";

    let docByUid: DocumentData | null = null;
    let docByEmail: DocumentData | null = null;
    let docByAltEmail: DocumentData | null = null;
    let docByEmailQuery: DocumentData | null = null;
    let docByAltEmailQuery: DocumentData | null = null;

    const updateCollaboratorState = () => {
      const activeDoc = docByEmail || docByAltEmail || docByEmailQuery || docByAltEmailQuery || docByUid;
      if (activeDoc) {
        if (activeDoc.name) {
          setOwnerNome(activeDoc.name);
        }
        if (activeDoc.phone) {
          setOwnerTelefono(activeDoc.phone);
          const parsed = splitPhoneNumber(activeDoc.phone);
          setOwnerPhonePrefix(parsed.prefix);
          setOwnerPhoneBody(parsed.number);
        }
      }
    };

    // 1. Listen by UID
    const unsubUid = onSnapshot(doc(db, "team", user.uid), (snap) => {
      docByUid = snap.exists() ? snap.data() : null;
      updateCollaboratorState();
    });

    // 2. Listen by Email key
    let unsubEmailDoc = () => {};
    if (emailKey) {
      unsubEmailDoc = onSnapshot(doc(db, "team", emailKey), (snap) => {
        docByEmail = snap.exists() ? snap.data() : null;
        updateCollaboratorState();
      });
    }

    // 3. Listen by Alt Email key
    let unsubAltEmailDoc = () => {};
    if (altEmailKey) {
      unsubAltEmailDoc = onSnapshot(doc(db, "team", altEmailKey), (snap) => {
        docByAltEmail = snap.exists() ? snap.data() : null;
        updateCollaboratorState();
      });
    }

    // 4. Query fallback by email
    let unsubEmailQuery = () => {};
    if (emailKey) {
      const q = query(collection(db, "team"), where("email", "==", emailKey));
      unsubEmailQuery = onSnapshot(q, (snap) => {
        docByEmailQuery = !snap.empty ? snap.docs[0].data() : null;
        updateCollaboratorState();
      });
    }

    // 5. Query fallback by alt email
    let unsubAltEmailQuery = () => {};
    if (altEmailKey) {
      const q = query(collection(db, "team"), where("email", "==", altEmailKey));
      unsubAltEmailQuery = onSnapshot(q, (snap) => {
        docByAltEmailQuery = !snap.empty ? snap.docs[0].data() : null;
        updateCollaboratorState();
      });
    }

    return () => {
      unsubUid();
      unsubEmailDoc();
      unsubAltEmailDoc();
      unsubEmailQuery();
      unsubAltEmailQuery();
    };
  }, [user, userRole]);

  // Handle password creation (for social-only accounts) or password change inside the personal area
  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordChangeSuccess("");
    setPasswordChangeError("");

    if (!newPassword || !confirmNewPassword) {
      setPasswordChangeError("Tutti i campi della password sono obbligatori.");
      return;
    }

    if (newPassword.length < 6) {
      setPasswordChangeError("La nuova password deve contenere almeno 6 caratteri.");
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPasswordChangeError("Le password non coincidono.");
      return;
    }

    setPasswordChangeLoading(true);

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error("Nessun utente connesso.");
      }

      const currentlyHasPassword = currentUser.providerData.some((p) => p.providerId === "password");

      if (!currentlyHasPassword) {
        if (!currentUser.email) {
          throw new Error("Indirizzo email non disponibile per collegare una password.");
        }
        const credential = EmailAuthProvider.credential(currentUser.email, newPassword);
        await linkWithCredential(currentUser, credential);
        await currentUser.reload().catch(() => {});
        setHasPasswordProvider(true);
        setPasswordChangeSuccess("Password impostata con successo! Ora puoi accedere anche con Email e Password.");
        setNewPassword("");
        setConfirmNewPassword("");
        setCurrentPasswordForChange("");
        return;
      }

      try {
        await updatePassword(currentUser, newPassword);
        setPasswordChangeSuccess("Password aggiornata con successo!");
        setNewPassword("");
        setConfirmNewPassword("");
        setCurrentPasswordForChange("");
      } catch (err: any) {
        if (err.code === "auth/requires-recent-login") {
          if (!currentPasswordForChange) {
            setPasswordChangeError("Per motivi di sicurezza, inserisci la tua password attuale per confermare il cambio.");
            setPasswordChangeLoading(false);
            return;
          }

          if (currentUser.email) {
            const credential = EmailAuthProvider.credential(currentUser.email, currentPasswordForChange);
            await reauthenticateWithCredential(currentUser, credential);
            await updatePassword(currentUser, newPassword);
            setPasswordChangeSuccess("Password aggiornata con successo!");
            setNewPassword("");
            setConfirmNewPassword("");
            setCurrentPasswordForChange("");
          } else {
            throw new Error("Impossibile procedere con la ri-autenticazione: email non disponibile.");
          }
        } else {
          throw err;
        }
      }
    } catch (err: any) {
      console.error("Errore durante il cambio password:", err);
      switch (err.code) {
        case "auth/wrong-password":
          setPasswordChangeError("La password attuale inserita non è corretta.");
          break;
        case "auth/weak-password":
          setPasswordChangeError("La nuova password è troppo debole. Scegli almeno 6 caratteri.");
          break;
        case "auth/requires-recent-login":
          setPasswordChangeError("Per motivi di sicurezza, effettua nuovamente l'accesso prima di impostare o cambiare la password.");
          break;
        case "auth/provider-already-linked":
          setHasPasswordProvider(true);
          setPasswordChangeError("Questo account dispone già di una password. Riprova inserendo la password attuale.");
          break;
        default:
          setPasswordChangeError(err.message || "Si è verificato un errore durante il salvataggio della password.");
      }
    } finally {
      setPasswordChangeLoading(false);
    }
  };

  // Handle save (Only allowed for Owners)
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userRole !== "owner") return;
    if (!ownerId) return;

    setErrorMsg("");
    setSuccessMsg("");

    // General Validation based on activeTab
    if (activeTab === "profilo") {
      if (!ownerNome.trim()) {
        setErrorMsg("Il Nome Profilo è obbligatorio.");
        return;
      }
    } else if (activeTab === "fatturazione") {
      const cleanedPiva = partitaIva.replace(/\s+/g, "");
      
      if (!ragioneSociale.trim()) {
        setErrorMsg("La Ragione Sociale è obbligatoria.");
        return;
      }

      if (!cleanedPiva) {
        setErrorMsg("La Partita IVA principale è obbligatoria.");
        return;
      }
      
      if (!isValidPartitaIva(cleanedPiva)) {
        setErrorMsg("Partita IVA non valida. Inserisci una Partita IVA italiana valida di 11 cifre.");
        return;
      }

      if (!codiceFiscale.trim()) {
        setErrorMsg("Il Codice Fiscale è obbligatorio.");
        return;
      }

      if (!isValidCodiceFiscale(codiceFiscale.trim())) {
        setErrorMsg("Il Codice Fiscale inserito non è valido. Inserisci un Codice Fiscale italiano di 11 o 16 caratteri.");
        return;
      }

      if (!via.trim() || !citta.trim() || !cap.trim() || !provincia.trim()) {
        setErrorMsg("Tutti i campi dell'indirizzo di fatturazione (Via, Città, CAP, Provincia) sono obbligatori.");
        return;
      }

      if (!isValidCAP(cap.trim())) {
        setErrorMsg("Il CAP deve contenere esattamente 5 cifre numeriche.");
        return;
      }

      if (!sdi.trim()) {
        setErrorMsg("Il Codice Destinatario SDI è obbligatorio per la fatturazione elettronica.");
        return;
      }

      if (!isValidSDI(sdi.trim())) {
        setErrorMsg("Il Codice Destinatario (SDI) deve essere di 7 caratteri alfanumerici.");
        return;
      }

      if (!pec.trim()) {
        setErrorMsg("L'indirizzo PEC è obbligatorio.");
        return;
      }

      if (!isValidEmail(pec.trim())) {
        setErrorMsg("L'indirizzo PEC inserito non è valido.");
        return;
      }
    }

    setSaving(true);

    try {
      // Assemble physical address for backwards compatibility (sedeLegale)
      const assembledSedeLegale = via.trim() 
        ? `${via.trim()}, ${cap.trim()} ${citta.trim()} (${provincia.trim().toUpperCase()})`
        : "";

      const joinedPhone = ownerPhoneBody.trim() ? `${ownerPhonePrefix}${ownerPhoneBody.trim()}` : "";

      const payload: Partial<BusinessSettings> = {
        ownerId,
        partitaIvaPrincipale: partitaIva.replace(/\s+/g, ""),
        sedeLegale: assembledSedeLegale || via.trim(), // fallback
        ownerNome: ownerNome.trim(),
        ownerTelefono: joinedPhone,
        ragioneSociale: ragioneSociale.trim(),
        codiceFiscale: codiceFiscale.trim().toUpperCase(),
        via: via.trim(),
        citta: citta.trim(),
        cap: cap.trim(),
        provincia: provincia.trim().toUpperCase(),
        sdi: sdi.trim().toUpperCase(),
        pec: pec.trim().toLowerCase(),
        updatedAt: new Date().toISOString()
      };

      const docRef = doc(db, "business_settings", ownerId);
      await setDoc(docRef, payload, { merge: true });
      
      setSuccessMsg("Impostazioni salvate con successo!");
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err: any) {
      console.error("Error saving account settings:", err);
      try {
        handleFirestoreError(err, OperationType.WRITE, `business_settings/${ownerId}`);
      } catch (e: any) {
        setErrorMsg(`Errore di salvataggio: ${e.message}`);
        return;
      }
      setErrorMsg("Errore nel salvataggio. Verifica i permessi o la connessione.");
    } finally {
      setSaving(false);
    }
  };

  const handleSelectPlan = async (planKey: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    if (userRole !== "owner") return;
    if (!ownerId) return;

    if (detectIsMobileApp()) {
      showWarning(
        "Le modifiche al piano non sono disponibili all'interno dell'app mobile.",
        "Piano non modificabile in app"
      );
      return;
    }

    if (planKey === "free") {
      const currentNormalized = normalizePlanKey(userPlan);
      if (currentNormalized !== "free" || stripeSubscriptionId) {
        const currentPlanName = getPlanLimits(userPlan).name;
        const extraSalonsCount = Math.max(0, allSalons.length - 1);
        const extraSalonsNotice =
          extraSalonsCount > 0
            ? ` Hai ${allSalons.length} sedi registrate: passando al Piano Gratis resterà operativa la tua sede principale (${allSalons[0]?.name || "Sede 1"}), mentre ${extraSalonsCount === 1 ? "l'altra sede verrà messa" : `le altre ${extraSalonsCount} sedi verranno messe`} in pausa (senza alcuna perdita di dati).`
            : "";

        const confirmed = await confirm({
          title: `Passare da ${currentPlanName} al Piano Gratis?`,
          message: `Il tuo eventuale abbonamento ricorrente su Stripe verrà annullato immediatamente per evitare addebiti futuri.${extraSalonsNotice} Inoltre il limite export Excel passerà a 1 al mese per sezione, le funzioni Pro / Elite AI (inclusi Prenotazioni Online 24/7, Prenotazione Vocale AI ed eventuali account Receptionist e Operatore) verranno messe in pausa e saranno visibili i banner pubblicitari discreti.`,
          confirmLabel: "Conferma e Passa a Gratis",
          cancelLabel: "Mantieni il mio piano",
          tone: "warning"
        });

        if (!confirmed) {
          return;
        }
      }
    }

    setSaving(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      if (planKey === "free") {
        if (churnReason.trim()) {
          await authFetch("/api/feedback/churn", {
            method: "POST",
            body: JSON.stringify({
              actionType: "plan_downgrade",
              reason: churnReason.trim(),
              previousPlan: userPlan,
            }),
          }).catch(() => {});
        }
        const response = await authFetch("/api/stripe/cancel-subscription", {
          method: "POST",
          body: JSON.stringify({
            ownerId,
            subscriptionId: stripeSubscriptionId || undefined
          })
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || "Impossibile completare il passaggio al Piano Gratis.");
        }

        setUserPlan("free");
        setSubscriptionStatus("cancelled");
        setStripeSubscriptionId("");
        setActiveBillingCycle("");
        setCancelAtPeriodEnd(false);
        setCurrentPeriodEnd("");
        const msg = data.message || "Abbonamento ricorrente annullato e Piano Gratis attivato con successo.";
        setSuccessMsg(msg);
        showSuccess(msg, "Piano Gratis Attivo");
        setSaving(false);
        return;
      }

      // If switching between paid plans (or billing cycle / reactivating) with an active Stripe subscription,
      // ask for clear confirmation before executing the immediate in-place switch (Opzione A with proration)
      const currentNormalized = normalizePlanKey(userPlan);
      const hasExistingPaidSub =
        Boolean(stripeSubscriptionId && !stripeSubscriptionId.startsWith("sub_mock_")) ||
        (currentNormalized !== "free" && currentNormalized !== "unlimited");

      if (hasExistingPaidSub) {
        const targetPlanName = planKey === "elite_ai" ? "Elite AI" : "Pro";
        const targetCycleLabel = isYearlyBilling ? "Annuale" : "Mensile";
        const isReactivatingSamePlan =
          currentNormalized === planKey &&
          cancelAtPeriodEnd &&
          (!activeBillingCycle || activeBillingCycle === (isYearlyBilling ? "yearly" : "monthly"));

        const extraSalonsWarning =
          planKey === "pro" && allSalons.length > PLAN_LIMITS.pro.maxSalons
            ? ` Attenzione: hai ${allSalons.length} sedi registrate e il Piano Pro ne supporta fino a ${PLAN_LIMITS.pro.maxSalons} attive.`
            : "";

        const confirmed = await confirm({
          title: isReactivatingSamePlan
            ? `Riattivare il Piano ${targetPlanName} (${targetCycleLabel})?`
            : `Passare subito a ${targetPlanName} (${targetCycleLabel})?`,
          message: isReactivatingSamePlan
            ? `La disdetta programmata verrà rimossa dal tuo abbonamento attivo su Stripe e il piano continuerà regolarmente senza interruzioni.`
            : `Il cambio verrà applicato immediatamente sul tuo unico abbonamento Stripe esistente (senza creare alcun doppio abbonamento). Stripe calcolerà automaticamente l'accredito o la differenza proporzionale per i giorni rimanenti del periodo in corso.${extraSalonsWarning}`,
          confirmLabel: isReactivatingSamePlan ? "Conferma Riattivazione" : `Passa Subito a ${targetPlanName}`,
          cancelLabel: "Annulla",
          tone: "primary",
        });

        if (!confirmed) {
          setSaving(false);
          return;
        }
      }

      if (!paidPlansEnabled && (planKey === "pro" || planKey === "elite_ai")) {
        showInfo(
          "I piani Pro ed Elite AI sono attualmente in preparazione durante la fase di lancio gratuito. Il Piano Gratis resta completamente attivo.",
          "Piani a pagamento in arrivo"
        );
        return;
      }

      // Richiede la sessione di checkout Stripe (Price ID risolto esclusivamente lato server)
      const response = await authFetch("/api/stripe/create-checkout-session", {
        method: "POST",
        body: JSON.stringify({
          planKey,
          billingCycle: isYearlyBilling ? "yearly" : "monthly",
          ownerId,
          customerEmail: auth.currentUser?.email,
          stripeCustomerId: stripeCustomerId || undefined
        })
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Impossibile completare la richiesta Stripe");
      }

      if (data.switchedInPlace) {
        setUserPlan(data.userPlan || planKey);
        setSubscriptionStatus(data.subscriptionStatus || "active");
        if (data.stripeCustomerId) setStripeCustomerId(data.stripeCustomerId);
        if (data.stripeSubscriptionId) setStripeSubscriptionId(data.stripeSubscriptionId);
        setActiveBillingCycle(data.billingCycle || (isYearlyBilling ? "yearly" : "monthly"));
        setCancelAtPeriodEnd(Boolean(data.cancelAtPeriodEnd));
        setCurrentPeriodEnd(data.currentPeriodEnd || "");
        const msg =
          data.message ||
          "Piano aggiornato immediatamente sul tuo abbonamento attivo su Stripe.";
        setSuccessMsg(msg);
        showSuccess(msg, data.alreadyActive ? "Piano Già Attivo" : "Piano Aggiornato");
        return;
      }

      if (data.url) {
        openExternalUrl(data.url);
        showInfo(
          "Se la scheda di pagamento non si è aperta automaticamente, clicca sul link diretto.",
          "Checkout Stripe pronto",
          { label: "Apri Checkout Stripe", href: data.url }
        );
      } else {
        throw new Error(data.error || "Impossibile completare la richiesta di checkout");
      }
    } catch (err: any) {
      console.error("Error activating plan in AccountInfoScreen:", err);
      setErrorMsg("Errore durante l'attivazione del piano: " + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleSyncStripeSubscription = async () => {
    if (userRole !== "owner" || !ownerId) return;
    setSyncingStripe(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const response = await authFetch("/api/stripe/sync-subscription", {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Impossibile sincronizzare lo stato con Stripe.");
      }
      if (data.synced) {
        setUserPlan(data.userPlan || "free");
        setSubscriptionStatus(data.subscriptionStatus || "active");
        setStripeCustomerId(data.stripeCustomerId || "");
        setStripeSubscriptionId(data.stripeSubscriptionId || "");
        setActiveBillingCycle(data.billingCycle || "");
        setCancelAtPeriodEnd(Boolean(data.cancelAtPeriodEnd));
        setCurrentPeriodEnd(data.currentPeriodEnd || "");
        const dupNotice =
          data.cancelledDuplicatesCount > 0
            ? ` Rimossi automaticamente ${data.cancelledDuplicatesCount} abbonamenti duplicati.`
            : "";
        const msg = `Stato sincronizzato con Stripe.${dupNotice}`;
        setSuccessMsg(msg);
        showSuccess(msg, "Stato Stripe Aggiornato");
      } else {
        showInfo(data.message || "Nessun abbonamento Stripe attivo da sincronizzare.", "Sincronizzazione Stripe");
      }
    } catch (err: any) {
      console.error("Error syncing Stripe subscription:", err);
      setErrorMsg(err.message || "Errore durante la sincronizzazione con Stripe.");
    } finally {
      setSyncingStripe(false);
    }
  };

  const handleOpenPortal = async () => {
    if (userRole !== "owner") return;
    if (!ownerId) return;

    setPortalLoading(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const response = await authFetch("/api/stripe/create-portal-session", {
        method: "POST",
        body: JSON.stringify({
          ownerId,
          customerId: stripeCustomerId
        })
      });
      const data = await response.json();

      if (data.success && data.url) {
        openExternalUrl(data.url);
        showInfo(
          "Se il portale fatturazione non si è aperto automaticamente, clicca sul link diretto.",
          "Portale Stripe pronto",
          { label: "Apri Portale Fatturazione", href: data.url }
        );
      } else {
        throw new Error(data.error || "Impossibile aprire il portale di fatturazione.");
      }
    } catch (err: any) {
      console.error("Error opening billing portal in AccountInfoScreen:", err);
      setErrorMsg("Errore durante l'apertura del portale di fatturazione: " + (err.message || err));
    } finally {
      setPortalLoading(false);
    }
  };


  const formatDate = (dateString: string | undefined) => {
    if (!dateString) return "Non disponibile";
    try {
      const d = new Date(dateString);
      return d.toLocaleDateString("it-IT", {
        day: "numeric",
        month: "long",
        year: "numeric"
      });
    } catch (e) {
      return dateString;
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse py-6">
        <div className="h-8 bg-gray-200 rounded-lg w-1/3"></div>
        <div className="h-4 bg-gray-200 rounded-lg w-2/3"></div>
        <div className="flex gap-4 mt-6">
          <div className="h-10 bg-gray-200 rounded-lg w-24"></div>
          <div className="h-10 bg-gray-200 rounded-lg w-32"></div>
          <div className="h-10 bg-gray-200 rounded-lg w-28"></div>
        </div>
        <div className="grid grid-cols-3 gap-6 mt-6">
          <div className="col-span-1 h-80 bg-gray-100 rounded-2xl"></div>
          <div className="col-span-2 h-80 bg-gray-100 rounded-2xl"></div>
        </div>
      </div>
    );
  }

  const pivaCleaned = partitaIva.replace(/\s+/g, "");
  const pivaIsEnteringValid = pivaCleaned.length > 0 ? isValidPartitaIva(pivaCleaned) : null;
  const cfCleaned = codiceFiscale.replace(/\s+/g, "").toUpperCase();
  const cfIsEnteringValid = cfCleaned.length > 0 ? isValidCodiceFiscale(cfCleaned) : null;
  const sdiIsEnteringValid = sdi.trim().length > 0 ? isValidSDI(sdi.trim()) : null;
  const capIsEnteringValid = cap.trim().length > 0 ? isValidCAP(cap.trim()) : null;
  const pecIsEnteringValid = pec.trim().length > 0 ? isValidEmail(pec.trim()) : null;

  return (
    <div className="space-y-5 sm:space-y-6 animate-pageFade w-full max-w-6xl mx-auto pb-12">
      {/* Top Header Banner */}
      <div className="bg-white/90 backdrop-blur-md border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/15 px-2.5 py-0.5 rounded-full shadow-2xs">
              {userRole !== "owner"
                ? "Profilo Operativo"
                : detectIsMobileApp()
                ? "Impostazioni & Profilo"
                : "Impostazioni, Azienda & Piani"}
            </span>
          </div>
          <h1 className="text-lg sm:text-2xl md:text-3xl font-bold tracking-tight text-[#1a2035]">
            {userRole === "operator"
              ? "Profilo Operatore"
              : userRole === "receptionist"
              ? "Profilo Collaboratore"
              : detectIsMobileApp()
              ? "Profilo & Account"
              : "Account, Profilo Azienda & Piani"}
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm leading-relaxed">
            {userRole !== "owner"
              ? "Gestisci le informazioni personali del tuo profilo e controlla le tue sedi operative."
              : detectIsMobileApp()
              ? "Gestisci il tuo profilo personale, le sedi operative e le impostazioni del tuo account."
              : "Gestisci il tuo profilo personale, i dati fiscali aziendali e il piano di abbonamento attivo."}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start md:self-center shrink-0">
          {isEmailVerified ? (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-xs font-bold shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              Account Verificato
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 text-xs font-bold shadow-2xs">
              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>Verifica Richiesta ({verificationDaysRemaining} {verificationDaysRemaining === 1 ? "g rimasto" : "gg rimasti"})</span>
            </span>
          )}
        </div>
      </div>

      {/* Responsive Segmented Pill Tabs Navigation */}
      <div className={`bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/60 shadow-2xs grid gap-1.5 ${
        userRole !== "owner"
          ? "grid-cols-1"
          : detectIsMobileApp()
          ? "grid-cols-2"
          : "grid-cols-2 lg:grid-cols-4"
      }`}>
        <button
          type="button"
          onClick={() => {
            setActiveTab("profilo");
            setErrorMsg("");
            setSuccessMsg("");
          }}
          className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-2 sm:px-4 text-[11px] sm:text-sm font-bold rounded-xl transition-all cursor-pointer select-none active:scale-[0.98] ${
            activeTab === "profilo"
              ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
              : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
          }`}
        >
          <User className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">
            <span className="sm:hidden">Profilo</span>
            <span className="hidden sm:inline">Profilo & Sedi</span>
          </span>
        </button>

        {userRole === "owner" && !detectIsMobileApp() && (
          <button
            type="button"
            onClick={() => {
              setActiveTab("fatturazione");
              setErrorMsg("");
              setSuccessMsg("");
            }}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-2 sm:px-4 text-[11px] sm:text-sm font-bold rounded-xl transition-all cursor-pointer select-none active:scale-[0.98] ${
              activeTab === "fatturazione"
                ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
                : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
            }`}
          >
            <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">
              <span className="sm:hidden">Azienda</span>
              <span className="hidden sm:inline">Azienda & Fatturazione</span>
            </span>
          </button>
        )}

        {userRole === "owner" && (
          <button
            type="button"
            onClick={() => {
              setActiveTab("automazioni");
              setErrorMsg("");
              setSuccessMsg("");
            }}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-2 sm:px-4 text-[11px] sm:text-sm font-bold rounded-xl transition-all cursor-pointer select-none active:scale-[0.98] ${
              activeTab === "automazioni"
                ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
                : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
            }`}
          >
            <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">
              <span className="sm:hidden">Email Auto</span>
              <span className="hidden sm:inline">Email Automatiche</span>
            </span>
          </button>
        )}

        {userRole === "owner" && !detectIsMobileApp() && (
          <button
            type="button"
            onClick={() => {
              setActiveTab("abbonamento");
              setErrorMsg("");
              setSuccessMsg("");
            }}
            className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-2 sm:px-4 text-[11px] sm:text-sm font-bold rounded-xl transition-all cursor-pointer select-none active:scale-[0.98] ${
              activeTab === "abbonamento"
                ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
                : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
            }`}
          >
            <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">
              <span className="sm:hidden">Piani</span>
              <span className="hidden sm:inline">Piani & Abbonamento</span>
            </span>
          </button>
        )}
      </div>

      {/* Success / Error Banners */}
      {(errorMsg || successMsg) && (
        <div className="space-y-2">
          {errorMsg && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-700 text-xs font-bold flex items-center gap-2.5 shadow-2xs animate-fadeIn">
              <AlertCircle className="w-4.5 h-4.5 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-bold flex items-center gap-2.5 shadow-2xs animate-fadeIn">
              <CheckCircle className="w-4.5 h-4.5 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          TAB 1: PROFILO PERSONALE & SEDI (Full-Width Balanced Layout for Tablet & PC)
          =================================================================== */}
      {activeTab === "profilo" && (
        <div className="space-y-6">
          {/* Row 1: Profile Overview Card (Vertical on Smartphone, Sleek Horizontal on Tablet & PC) */}
          <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              {/* Identity Block */}
              <div className="flex flex-col sm:flex-row items-center sm:items-start md:items-center gap-4 text-center sm:text-left min-w-0">
                <div className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f] font-bold text-xl sm:text-2xl shadow-2xs shrink-0">
                  {ownerNome ? ownerNome.slice(0, 2).toUpperCase() : user?.email?.slice(0, 2).toUpperCase()}
                </div>

                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap justify-center sm:justify-start">
                    <h3 className="text-base sm:text-xl font-bold text-[#1a2035] break-words tracking-tight">
                      {ownerNome || "Utente SforbiciaSmart"}
                    </h3>
                    {userRole === "owner" ? (
                      <span className="inline-block px-3 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200/80 text-[10px] font-bold uppercase tracking-wider shadow-2xs self-center sm:self-auto">
                        Proprietario (Owner)
                      </span>
                    ) : userRole === "operator" ? (
                      <span className="inline-block px-3 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px] font-bold uppercase tracking-wider shadow-2xs self-center sm:self-auto">
                        Operatore
                      </span>
                    ) : (
                      <span className="inline-block px-3 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-bold uppercase tracking-wider shadow-2xs self-center sm:self-auto">
                        Receptionist / Staff
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-slate-400 truncate max-w-full">{user?.email}</p>
                  <div className="flex items-center justify-center sm:justify-start gap-3 pt-1 text-xs">
                    <span className="font-bold text-emerald-600 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
                      Account Attivo
                    </span>
                    <span className="text-slate-300">•</span>
                    <span className="text-slate-500 font-medium">
                      Piano: <strong className="text-[#1a3a8f]">{PLAN_LIMITS[userPlan]?.name || "Gratis"}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Quick Meta + Store Code (Right side on Tablet/PC) */}
              <div className="w-full md:w-auto md:min-w-[290px] lg:min-w-[340px] border-t md:border-t-0 md:border-l border-slate-100 pt-5 md:pt-0 md:pl-6 space-y-3.5">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 bg-slate-50/80 rounded-2xl border border-slate-200/60">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Saloni Gestiti
                    </span>
                    <span className="text-sm font-bold text-[#1a2035] mt-0.5 block">{salons.length}</span>
                  </div>
                  <div className="p-2.5 bg-slate-50/80 rounded-2xl border border-slate-200/60">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Membro dal
                    </span>
                    <span className="text-xs font-semibold text-slate-700 mt-1 block truncate">
                      {user?.metadata?.creationTime ? formatDate(user.metadata.creationTime) : "—"}
                    </span>
                  </div>
                </div>

                {ownerId && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Codice Negozio (Collaboratori)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(ownerId || "");
                          setCopiedTenantId(true);
                          setTimeout(() => setCopiedTenantId(false), 2500);
                        }}
                        className="text-[10px] text-[#1a3a8f] bg-[#eef2ff] hover:bg-[#e0e7ff] px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-all active:scale-95"
                      >
                        {copiedTenantId ? "Copiato ✓" : "Copia"}
                      </button>
                    </div>
                    <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-200/70">
                      <code className="font-mono text-[11px] text-[#1a3a8f] font-bold select-all break-all block">
                        {ownerId}
                      </code>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Sedi Operative Grid Card (Zero clipping, readable addresses on Tablet & PC) */}
          <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                <Building className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                <span>Le Tue Sedi ({salons.length})</span>
              </h4>
            </div>

            {salons.length === 0 ? (
              <p className="text-xs text-slate-400 italic">Nessun salone presente nell'account.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {salons.map((salon) => (
                  <div
                    key={salon.id}
                    className="p-3.5 bg-slate-50/80 rounded-2xl border border-slate-200/60 flex flex-col gap-1 shadow-2xs hover:border-[#1a3a8f]/25 transition-colors"
                  >
                    <span className="text-xs sm:text-sm font-bold text-[#1a2035]">{salon.name}</span>
                    <span className="text-[11px] sm:text-xs text-slate-500 leading-snug break-words">
                      {salon.address || "Indirizzo non specificato"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Row 3: Personal Information Card (Full Width) */}
          <div className="space-y-6 min-w-0 w-full">
            {/* Personal Information Card */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-8 shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-6">
                <h3 className="text-base sm:text-lg font-bold text-[#1a2035] flex items-center gap-2.5 tracking-tight">
                  <User className="w-5 h-5 text-[#1a3a8f] shrink-0" />
                  <span>Informazioni del Profilo</span>
                </h3>
                {userRole !== "owner" && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-400 bg-slate-50 border border-slate-200/80 px-3 py-1 rounded-full font-bold shrink-0">
                    <Lock className="w-3 h-3" /> Sola Lettura
                  </span>
                )}
              </div>

              <form onSubmit={handleSave} className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 sm:gap-6">
                  {/* Nome Completo */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Nome e Cognome *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Es: Mario Rossi"
                      disabled={userRole !== "owner"}
                      value={ownerNome}
                      onChange={(e) => setOwnerNome(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                    />
                  </div>

                  {/* Telefono */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Numero di Telefono
                    </label>
                    <div className="flex gap-2">
                      <select
                        disabled={userRole !== "owner"}
                        value={ownerPhonePrefix}
                        onChange={(e) => setOwnerPhonePrefix(e.target.value)}
                        aria-label="Prefisso telefonico"
                        className="w-24 sm:w-28 bg-slate-50/80 border border-slate-200/80 rounded-2xl px-2.5 py-3 text-xs sm:text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all font-medium shrink-0 disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs truncate"
                      >
                        {COUNTRY_PREFIXES.map((pref) => (
                          <option key={pref.code} value={pref.code}>
                            {pref.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        pattern="[0-9]*"
                        inputMode="numeric"
                        placeholder="Es: 3331234567"
                        disabled={userRole !== "owner"}
                        value={ownerPhoneBody}
                        onChange={(e) => {
                          const cleaned = e.target.value.replace(/[^0-9]/g, "");
                          setOwnerPhoneBody(cleaned);
                        }}
                        className="flex-1 min-w-0 bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                      />
                    </div>
                  </div>

                  {/* Email (Disabilitata) */}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Indirizzo Email (Protetto)
                    </label>
                    <div className="relative">
                      <input
                        type="email"
                        disabled
                        value={user?.email || ""}
                        className="w-full bg-slate-100/90 border border-slate-200/80 text-slate-500 rounded-2xl pl-4 pr-10 py-3 text-sm outline-none cursor-not-allowed font-medium shadow-2xs"
                      />
                      <div className="absolute inset-y-0 right-3.5 flex items-center text-slate-400">
                        <Lock className="w-4 h-4" />
                      </div>
                    </div>
                    <p className="text-slate-400 text-[11px] mt-1.5">
                      L'indirizzo email è collegato alle credenziali di autenticazione protetta del tuo account.
                    </p>
                  </div>

                  {/* Dedicated Email Verification Section in Profile */}
                  <div className={`sm:col-span-2 p-4 sm:p-5 rounded-2xl border transition-all shadow-2xs ${
                    isEmailVerified
                      ? "bg-emerald-50/70 border-emerald-200/80"
                      : "bg-amber-50/70 border-amber-200/80"
                  }`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-2xs ${
                          isEmailVerified
                            ? "bg-emerald-100 text-emerald-700 border border-emerald-200/60"
                            : "bg-amber-100 text-amber-700 border border-amber-200/60"
                        }`}>
                          {isEmailVerified ? <CheckCircle className="w-5 h-5" /> : <Mail className="w-5 h-5" />}
                        </div>
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm font-bold text-slate-900">
                              {isEmailVerified ? "Verifica Account Completata" : "Verifica dell'Account Richiesta"}
                            </h4>
                            <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                              isEmailVerified
                                ? "bg-emerald-100 text-emerald-800 border border-emerald-200/80"
                                : "bg-amber-100 text-amber-800 border border-amber-200/80"
                            }`}>
                              {isEmailVerified ? "Confermato ✅" : `${verificationDaysRemaining} ${verificationDaysRemaining === 1 ? "giorno rimasto" : "giorni rimasti"}`}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {isEmailVerified
                              ? `L'indirizzo ${user?.email} è verificato. Il tuo account rispetta tutte le norme di sicurezza e non ha alcuna restrizione di utilizzo.`
                              : `Per continuare a utilizzare SforbiciaSmart dopo il periodo iniziale di 3 giorni, invia l'email di verifica all'indirizzo ${user?.email || "del tuo account"} e clicca sul link di conferma.`}
                          </p>
                        </div>
                      </div>

                      {!isEmailVerified && (
                        <div className="shrink-0 w-full sm:w-auto">
                          <button
                            type="button"
                            disabled={verificationSending}
                            onClick={handleSendVerificationEmail}
                            className="w-full sm:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60"
                          >
                            {verificationSending ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Mail className="w-4 h-4" />
                            )}
                            <span>{verificationSending ? "Invio in corso..." : "Invia Email di Verifica"}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {verificationFeedback && (
                      <div className={`mt-3.5 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn ${
                        verificationFeedback.success
                          ? "bg-emerald-100/90 text-emerald-800 border border-emerald-300/80"
                          : "bg-rose-100/90 text-rose-800 border border-rose-300/80"
                      }`}>
                        {verificationFeedback.success ? (
                          <CheckCircle className="w-4 h-4 shrink-0 text-emerald-700" />
                        ) : (
                          <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
                        )}
                        <span>{verificationFeedback.message}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Form Actions (Only if Owner) */}
                {userRole === "owner" && (
                  <div className="pt-4 border-t border-slate-100 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full sm:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-2xl px-6 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Salvataggio...
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          Salva Profilo
                        </>
                      )}
                    </button>
                  </div>
                )}
              </form>
            </div>

            {/* Row 4: Security & GDPR balanced 2-column grid on PC, full-width on Smartphone & Tablet */}
            <div className={`grid grid-cols-1 gap-6 items-stretch ${userRole === "owner" ? "xl:grid-cols-2" : ""}`}>
              {/* PASSWORD CHANGE / SETUP SECTION */}
              <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-8 shadow-2xs flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-6">
                    <h3 className="text-base sm:text-lg font-bold text-[#1a2035] flex items-center gap-2.5 tracking-tight">
                      <Lock className="w-5 h-5 text-[#1a3a8f] shrink-0" />
                      <span>{hasPasswordProvider ? "Sicurezza & Cambio Password" : "Imposta Password di Accesso"}</span>
                    </h3>
                  </div>

                  <form id="password-change-form" onSubmit={handlePasswordChange} className="space-y-4">
                    {!hasPasswordProvider && (
                      <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-100 text-[#1a3a8f] text-xs font-medium leading-relaxed">
                        Il tuo account non ha ancora una password dedicata. Impostane una qui per accedere rapidamente anche con <strong>Email e Password</strong> (oltre al Codice via Email).
                      </div>
                    )}

                    {passwordChangeSuccess && (
                      <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-bold flex items-center gap-2 shadow-2xs animate-fadeIn">
                        <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span>{passwordChangeSuccess}</span>
                      </div>
                    )}

                    {passwordChangeError && (
                      <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-800 text-xs font-bold flex items-center gap-2 shadow-2xs animate-fadeIn">
                        <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                        <span>{passwordChangeError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Current Password (only when account already has password provider) */}
                      {hasPasswordProvider && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                            Password Attuale *
                          </label>
                          <div className="relative">
                            <input
                              type="password"
                              placeholder="Inserisci la tua password attuale"
                              value={currentPasswordForChange}
                              onChange={(e) => setCurrentPasswordForChange(e.target.value)}
                              className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl pl-4 pr-10 py-3 text-sm outline-none focus:bg-white focus:border-[#1a3a8f] font-medium shadow-2xs transition-all"
                            />
                            <div className="absolute inset-y-0 right-3.5 flex items-center text-slate-400">
                              <Lock className="w-4 h-4" />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* New Password */}
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                          {hasPasswordProvider ? "Nuova Password *" : "Scegli Password *"}
                        </label>
                        <div className="relative">
                          <input
                            type="password"
                            required
                            placeholder="Minimo 6 caratteri"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl pl-4 pr-10 py-3 text-sm outline-none focus:bg-white focus:border-[#1a3a8f] font-medium shadow-2xs transition-all"
                          />
                          <div className="absolute inset-y-0 right-3.5 flex items-center text-slate-400">
                            <Lock className="w-4 h-4" />
                          </div>
                        </div>
                      </div>

                      {/* Confirm New Password */}
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                          {hasPasswordProvider ? "Conferma Nuova Password *" : "Conferma Password *"}
                        </label>
                        <div className="relative">
                          <input
                            type="password"
                            required
                            placeholder="Ripeti la nuova password"
                            value={confirmNewPassword}
                            onChange={(e) => setConfirmNewPassword(e.target.value)}
                            className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl pl-4 pr-10 py-3 text-sm outline-none focus:bg-white focus:border-[#1a3a8f] font-medium shadow-2xs transition-all"
                          />
                          <div className="absolute inset-y-0 right-3.5 flex items-center text-slate-400">
                            <Lock className="w-4 h-4" />
                          </div>
                        </div>
                      </div>
                    </div>
                  </form>
                </div>

                <div className="pt-5 mt-5 border-t border-slate-100 flex justify-end">
                  <button
                    type="submit"
                    form="password-change-form"
                    disabled={passwordChangeLoading}
                    className="w-full sm:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-2xl px-6 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer"
                  >
                    {passwordChangeLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Salvataggio in corso...
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        {hasPasswordProvider ? "Aggiorna Password" : "Imposta Password"}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* GDPR ACCOUNT DELETION SECTION */}
              {userRole === "owner" && (
                <div className="bg-white border border-rose-100 rounded-3xl p-5 sm:p-8 shadow-2xs flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 pb-4">
                      <h3 className="text-base sm:text-lg font-bold text-rose-700 flex items-center gap-2.5 tracking-tight">
                        <Trash2 className="w-5 h-5 text-rose-600 shrink-0" />
                        <span>Eliminazione Account & GDPR</span>
                      </h3>
                      <span className="flex items-center gap-1 text-[10px] text-rose-700 bg-rose-50 border border-rose-200/80 px-3 py-1 rounded-full font-bold uppercase tracking-wider shadow-2xs">
                        Azione Irreversibile
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      In adempimento all'<strong>Articolo 17 del Regolamento UE 2016/679 (GDPR)</strong> sul <em>Diritto all'Oblio</em>, puoi richiedere l'eliminazione completa, automatica e permanente di tutti i tuoi dati aziendali e del tuo account.
                    </p>

                    <div className="bg-rose-50/60 border border-rose-200/70 rounded-2xl p-4 text-xs text-rose-900 space-y-2 shadow-2xs">
                      <p className="font-bold uppercase tracking-wider text-[10px] text-rose-700 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                        Cosa succede quando elimini l'account?
                      </p>
                      <ul className="list-disc list-inside space-y-1 pl-1 text-rose-800">
                        <li>Tutti i saloni, collaboratori, account dello staff, appuntamenti, clienti, schede tecniche e magazzino verranno rimossi in modo definitivo.</li>
                        <li>
                          {detectIsMobileApp() ? (
                            <>Qualsiasi <strong>abbonamento attivo</strong> collegato all&apos;account verrà revocato automaticamente.</>
                          ) : (
                            <>Qualsiasi <strong>abbonamento Stripe attivo</strong> collegato verrà revocato automaticamente per prevenire futuri addebiti.</>
                          )}
                        </li>
                        <li>Le tue credenziali di accesso verranno cancellate e riceverai il certificato di cancellazione GDPR.</li>
                      </ul>
                    </div>

                    <div className="space-y-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                          Motivo principale (Opzionale — ci aiuta a migliorare):
                        </label>
                        <select
                          value={churnReason}
                          onChange={(e) => setChurnReason(e.target.value)}
                          className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-2.5 text-xs sm:text-sm focus:bg-white focus:border-rose-500 outline-none transition-all text-slate-700 font-medium shadow-2xs"
                        >
                          <option value="">Preferisco non specificare</option>
                          <option value="Stavo solo provando l'applicazione">Stavo solo provando l&apos;applicazione</option>
                          {!detectIsMobileApp() && (
                            <option value="Prezzo dei piani Pro / Elite AI">Prezzo dei piani Pro / Elite AI</option>
                          )}
                          <option value="Manca una funzionalità che cercavo">Manca una funzionalità che cercavo</option>
                          <option value="Chiusura o cambio attività del salone">Chiusura o cambio attività del salone</option>
                          <option value="Altro motivo">Altro motivo</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                          Per confermare, digita <span className="font-mono text-rose-600 font-extrabold select-all">ELIMINA DEFINITIVAMENTE</span> qui sotto:
                        </label>
                        <input
                          type="text"
                          placeholder="Digita ELIMINA DEFINITIVAMENTE"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-rose-500 outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium font-mono shadow-2xs"
                        />
                      </div>
                    </div>

                    {deleteError && (
                      <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-800 text-xs font-bold flex items-center gap-2 shadow-2xs animate-fadeIn">
                        <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                        <span>{deleteError}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end pt-4 border-t border-rose-100/70">
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirmModal(true)}
                      disabled={deleteConfirmText !== "ELIMINA DEFINITIVAMENTE" || deletingAccount}
                      className="w-full sm:w-auto justify-center bg-rose-600 hover:bg-rose-700 active:scale-[0.98] disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed text-white rounded-2xl px-6 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      Elimina Account (GDPR)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Row 5: Legal Documentation & Privacy Links (Apple 5.1.1 & Google Play Compliance) */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[#1a2035] flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                  <span>Documentazione Legale &amp; Tutela Privacy</span>
                </h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Consulta in qualsiasi momento l&apos;informativa sul trattamento dei dati personali, l&apos;accordo DPA (Art. 28 GDPR), i termini di utilizzo e la cookie policy.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {(
                  [
                    { path: "/privacy", label: "Privacy Policy" },
                    { path: "/dpa", label: "DPA (Art. 28 GDPR)" },
                    { path: "/termini", label: "Termini di Servizio" },
                    { path: "/cookie", label: "Cookie Policy" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      window.history.pushState({}, "", item.path);
                      window.dispatchEvent(new Event("sforbicia:navigate"));
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-[#eef2ff] border border-slate-200/80 hover:border-[#1a3a8f]/25 text-xs font-bold text-slate-700 hover:text-[#1a3a8f] transition cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <span>{item.label}</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </button>
                ))}
              </div>
            </div>

            {/* Platform Owner Only: Apple App Store & Google Play Reviewer Demo Account Provisioning */}
            {isPlatformOwner && (
              <div className="bg-indigo-50/60 border border-indigo-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-600 text-white">
                        Solo Titolare Piattaforma
                      </span>
                    </div>
                    <h4 className="text-sm sm:text-base font-bold text-[#1a2035] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Account Demo Revisori Store (Apple &amp; Google)</span>
                    </h4>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Crea o aggiorna in 1 clic l&apos;account dedicato <strong className="font-mono text-indigo-900">reviewer@sforbiciasmart.app</strong> con email già verificata, piano <strong>Elite AI</strong> attivo e un salone dimostrativo completo (sede, 3 collaboratori, 6 servizi, 4 clienti, 4 appuntamenti e 3 prodotti magazzino). Non modifica il tuo account personale.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Password per reviewer@sforbiciasmart.app (min. 8 caratteri)
                    </label>
                    <input
                      type="text"
                      value={reviewerPassword}
                      onChange={(e) => setReviewerPassword(e.target.value)}
                      placeholder="Es: SforbiciaDemo2026!"
                      className="w-full bg-white border border-indigo-200 rounded-2xl px-4 py-2.5 text-sm font-mono text-slate-900 outline-none focus:border-indigo-500 shadow-2xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={reviewerProvisioning}
                    onClick={handleProvisionReviewerDemo}
                    className="bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white rounded-2xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 shadow-2xs shrink-0"
                  >
                    {reviewerProvisioning ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Attivazione...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Crea / Aggiorna Account Revisori</span>
                      </>
                    )}
                  </button>
                </div>

                {reviewerFeedback && (
                  <div className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2 border ${
                    reviewerFeedback.success
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : "bg-rose-50 border-rose-200 text-rose-800"
                  }`}>
                    {reviewerFeedback.success ? (
                      <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <span>{reviewerFeedback.message}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================
          TAB 2: PROFILO AZIENDA & DATI DI FATTURAZIONE (Full-Width Tablet, Sticky 8/4 Split PC)
          =================================================================== */}
      {activeTab === "fatturazione" && userRole === "owner" && !detectIsMobileApp() && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Main Billing Form (100% on Smartphone & Tablet, 8 cols on PC) */}
          <div className="xl:col-span-8 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-8 shadow-2xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-6">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-[#1a2035] flex items-center gap-2.5 tracking-tight">
                  <Building2 className="w-5 h-5 text-[#1a3a8f] shrink-0" />
                  <span>Profilo Azienda & Fatturazione Elettronica</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Inserisci i dati fiscali ufficiali della tua attività e l'indirizzo della sede legale.
                </p>
              </div>
              {userRole !== "owner" && (
                <span className="flex items-center gap-1.5 text-xs text-slate-400 bg-slate-50 border border-slate-200/80 px-3 py-1 rounded-full font-bold shrink-0">
                  <Lock className="w-3 h-3" /> Sola Lettura
                </span>
              )}
            </div>

            <form onSubmit={handleSave} className="space-y-6">
              {/* Section 1: Dati Societari */}
              <div className="space-y-4">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#1a3a8f] flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5" />
                  1. Dati Societari & Fiscali
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                  {/* Ragione Sociale */}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Ragione Sociale / Denominazione Azienda *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Es: Salone di Bellezza di Rossi S.r.l."
                      disabled={userRole !== "owner"}
                      value={ragioneSociale}
                      onChange={(e) => setRagioneSociale(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                    />
                  </div>

                  {/* Partita IVA */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Partita IVA (11 cifre) *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        maxLength={11}
                        inputMode="numeric"
                        placeholder="Es: 12345678901"
                        disabled={userRole !== "owner"}
                        value={partitaIva}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9]/g, "");
                          setPartitaIva(val);
                        }}
                        className={`w-full bg-slate-50/80 border rounded-2xl pl-4 pr-10 py-3 text-sm outline-none transition-all placeholder:text-slate-400 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium shadow-2xs ${
                          pivaIsEnteringValid === true
                            ? "border-emerald-300 focus:border-emerald-500 bg-emerald-50/20"
                            : pivaIsEnteringValid === false
                            ? "border-rose-200 focus:border-rose-400"
                            : "border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white"
                        }`}
                      />
                      <div className="absolute inset-y-0 right-3 flex items-center">
                        {pivaIsEnteringValid === true && (
                          <CheckCircle className="w-5 h-5 text-emerald-500" />
                        )}
                        {pivaIsEnteringValid === false && partitaIva.length > 0 && (
                          <span className="text-[10px] text-rose-500 font-bold bg-rose-50 px-2 py-0.5 rounded-lg border border-rose-100">
                            Non valida
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Codice Fiscale */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Codice Fiscale *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        placeholder="Es: RSSMRA80A01H501U"
                        disabled={userRole !== "owner"}
                        value={codiceFiscale}
                        onChange={(e) => {
                          setCodiceFiscale(e.target.value.replace(/\s+/g, "").toUpperCase());
                        }}
                        className={`w-full bg-slate-50/80 border rounded-2xl pl-4 pr-10 py-3 text-sm outline-none transition-all placeholder:text-slate-400 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium uppercase shadow-2xs ${
                          cfIsEnteringValid === true
                            ? "border-emerald-300 focus:border-emerald-500 bg-emerald-50/20"
                            : cfIsEnteringValid === false && codiceFiscale.length > 0
                            ? "border-rose-200 focus:border-rose-400"
                            : "border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white"
                        }`}
                      />
                      <div className="absolute inset-y-0 right-3 flex items-center">
                        {cfIsEnteringValid === true && (
                          <CheckCircle className="w-5 h-5 text-emerald-500" />
                        )}
                        {cfIsEnteringValid === false && codiceFiscale.length > 0 && (
                          <span className="text-[10px] text-rose-500 font-bold bg-rose-50 px-2 py-0.5 rounded-lg border border-rose-100">
                            Non valido
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Indirizzo Sede Legale */}
              <div className="border-t border-slate-100 pt-5 space-y-4">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#1a3a8f] flex items-center gap-2">
                  <Building className="w-3.5 h-3.5" />
                  2. Indirizzo Sede Legale
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-4 sm:gap-5">
                  {/* Via e Numero Civico */}
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Indirizzo (Via, Piazza e Civico) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Es: Via Roma 15"
                      disabled={userRole !== "owner"}
                      value={via}
                      onChange={(e) => setVia(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                    />
                  </div>

                  {/* Città */}
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Città / Comune *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Es: Milano"
                      disabled={userRole !== "owner"}
                      value={citta}
                      onChange={(e) => setCitta(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-3 text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                    />
                  </div>

                  {/* CAP */}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      CAP *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={5}
                      inputMode="numeric"
                      placeholder="Es: 20121"
                      disabled={userRole !== "owner"}
                      value={cap}
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9]/g, "");
                        setCap(val);
                      }}
                      className={`w-full bg-slate-50/80 border rounded-2xl px-4 py-3 text-sm outline-none transition-all placeholder:text-slate-400 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium shadow-2xs ${
                        capIsEnteringValid === true
                          ? "border-emerald-300 focus:border-emerald-500 bg-emerald-50/20"
                          : capIsEnteringValid === false
                          ? "border-rose-200 focus:border-rose-400"
                          : "border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white"
                      }`}
                    />
                  </div>

                  {/* Provincia */}
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Prov. *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={2}
                      placeholder="MI"
                      disabled={userRole !== "owner"}
                      value={provincia}
                      onChange={(e) => setProvincia(e.target.value.toUpperCase())}
                      className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-3 py-3 text-sm text-center uppercase focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-slate-900 font-bold disabled:bg-slate-100 disabled:cursor-not-allowed shadow-2xs"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Recapiti SDI & PEC */}
              <div className="border-t border-slate-100 pt-5 space-y-4">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#1a3a8f] flex items-center gap-2">
                  <Inbox className="w-3.5 h-3.5" />
                  3. Recapito Fatturazione Elettronica (SDI & PEC)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                  {/* Codice Destinatario (SDI) */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Codice Destinatario SDI *
                    </label>
                    <input
                      type="text"
                      maxLength={7}
                      placeholder="Es: 0000000 (7 caratteri)"
                      disabled={userRole !== "owner"}
                      value={sdi}
                      onChange={(e) => setSdi(e.target.value.toUpperCase())}
                      className={`w-full bg-slate-50/80 border rounded-2xl px-4 py-3 text-sm uppercase outline-none transition-all placeholder:text-slate-400 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono shadow-2xs ${
                        sdiIsEnteringValid === true
                          ? "border-emerald-300 focus:border-emerald-500 bg-emerald-50/20"
                          : sdiIsEnteringValid === false
                          ? "border-rose-200 focus:border-rose-400"
                          : "border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white"
                      }`}
                    />
                    <p className="text-slate-400 text-[11px] mt-1">
                      7 caratteri alfanumerici (usa <code>0000000</code> se ricevi via PEC).
                    </p>
                  </div>

                  {/* PEC */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Indirizzo PEC *
                    </label>
                    <input
                      type="email"
                      placeholder="Es: nomeazienda@legalmail.it"
                      disabled={userRole !== "owner"}
                      value={pec}
                      onChange={(e) => setPec(e.target.value)}
                      className={`w-full bg-slate-50/80 border rounded-2xl px-4 py-3 text-sm outline-none transition-all placeholder:text-slate-400 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium shadow-2xs ${
                        pecIsEnteringValid === true
                          ? "border-emerald-300 focus:border-emerald-500 bg-emerald-50/20"
                          : pecIsEnteringValid === false
                          ? "border-rose-200 focus:border-rose-400"
                          : "border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white"
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Form Actions (Only if Owner) */}
              {userRole === "owner" && (
                <div className="pt-4 border-t border-slate-100 flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full sm:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white rounded-2xl px-6 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider shadow-2xs flex items-center gap-2 transition-all cursor-pointer"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Salvataggio...
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        Salva Dati Azienda
                      </>
                    )}
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Right Column: Live Fiscal Card Summary (Full width 3-col cards on Tablet, Sticky 4-col on PC) */}
          <div className="xl:col-span-4 xl:sticky xl:top-4 space-y-5">
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs space-y-5">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f] shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] block">
                    Riepilogo Fiscale
                  </span>
                  <h4 className="text-sm font-bold text-[#1a2035] truncate">
                    {ragioneSociale || "Intestazione Aziendale"}
                  </h4>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-1 gap-3 text-xs">
                <div className="p-3 bg-slate-50/80 rounded-2xl border border-slate-200/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                    Partita IVA & Codice Fiscale
                  </span>
                  <p className="font-mono font-bold text-slate-800">
                    P.IVA: {partitaIva || "Non inserita"}
                  </p>
                  <p className="font-mono text-slate-600 mt-0.5">
                    C.F.: {codiceFiscale || "Non inserito"}
                  </p>
                </div>

                <div className="p-3 bg-slate-50/80 rounded-2xl border border-slate-200/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                    Sede Legale
                  </span>
                  <p className="font-semibold text-slate-800">
                    {via ? `${via}, ${cap} ${citta} (${provincia})` : "Indirizzo non ancora compilato"}
                  </p>
                </div>

                <div className="p-3 bg-slate-50/80 rounded-2xl border border-slate-200/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                    Recapiti Elettronici
                  </span>
                  <p className="font-mono font-semibold text-slate-800">
                    SDI: {sdi || "—"}
                  </p>
                  <p className="text-slate-600 truncate mt-0.5">
                    PEC: {pec || "—"}
                  </p>
                </div>
              </div>

              <div className="bg-[#eef2ff] border border-[#1a3a8f]/15 rounded-2xl p-4 flex gap-3 text-xs text-slate-600 shadow-2xs">
                <Building className="w-5 h-5 text-[#1a3a8f] shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-[#1a2035] block mb-0.5">Utilizzo dei dati fiscali</span>
                  I dati salvati qui costituiscono la sede fiscale principale dell'azienda e vengono utilizzati per la fatturazione del canone SforbiciaSmart e come predefiniti per le tue sedi.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          TAB 3: EMAIL AUTOMATICHE (PROMEMORIA 24H & AUGURI COMPLEANNO)
          =================================================================== */}
      {activeTab === "automazioni" && userRole === "owner" && (
        <EmailRemindersPanel
          onGoToPlans={detectIsMobileApp() ? undefined : () => setActiveTab("abbonamento")}
        />
      )}

      {/* ===================================================================
          TAB 4: PIANI & ABBONAMENTO SAAS (Full-Width Responsive)
          =================================================================== */}
      {activeTab === "abbonamento" && userRole === "owner" && !detectIsMobileApp() && (() => {
        const isNativeApp = detectIsMobileApp();
        return (
          <div className="space-y-6">
            {/* Active Subscription Overview & Stripe Portal Bar */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Stato Piano Attuale:
                  </span>
                  {normalizePlanKey(userPlan) === "unlimited" ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold uppercase tracking-wider shadow-2xs">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      VIP Accesso Illimitato
                    </span>
                  ) : hasLookStudioAccess(userPlan) ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold uppercase tracking-wider shadow-2xs">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      Piano Elite AI Attivo
                    </span>
                  ) : normalizePlanKey(userPlan) === "pro" ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/25 text-[#1a3a8f] text-xs font-bold uppercase tracking-wider shadow-2xs">
                      <Sparkles className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                      Piano Pro Attivo
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold uppercase tracking-wider shadow-2xs">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                      Piano Gratis Attivo
                    </span>
                  )}
                </div>
                <h3 className="text-base sm:text-xl font-bold text-[#1a2035] tracking-tight">
                  {isNativeApp ? "Stato Piano Cloud Sincronizzato" : "Piani di Abbonamento & Fatturazione Stripe"}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-2xl">
                  {isNativeApp
                    ? "Il piano associato al tuo account SforbiciaSmart si sincronizza automaticamente in tempo reale su tutti i tuoi dispositivi."
                    : <>Confronta i 3 piani disponibili (<strong>Gratis</strong>, <strong>Pro €20/m</strong> ed <strong>Elite AI €40/m</strong>). Il cambio tra Pro ed Elite AI avviene subito sul tuo unico abbonamento con compensazione automatica Stripe.</>}
                </p>
                {!isNativeApp && normalizePlanKey(userPlan) !== "free" && normalizePlanKey(userPlan) !== "unlimited" && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {cancelAtPeriodEnd ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        Disdetta programmata{currentPeriodEnd ? ` · Attivo fino al ${formatDate(currentPeriodEnd)}` : ""}
                      </span>
                    ) : currentPeriodEnd ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-medium">
                        <Calendar className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                        Rinnovo automatico ({activeBillingCycle === "yearly" ? "Annuale" : "Mensile"}) il {formatDate(currentPeriodEnd)}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>

              {!isNativeApp && (
                <div className="shrink-0 w-full lg:w-auto flex flex-col sm:flex-row gap-2.5">
                  {userRole === "owner" ? (
                    <>
                      <button
                        type="button"
                        disabled={syncingStripe}
                        onClick={handleSyncStripeSubscription}
                        title="Allinea immediatamente stato piano e abbonamento con Stripe"
                        className="w-full sm:w-auto justify-center bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-600 border border-slate-200/90 rounded-2xl px-4 py-3 text-xs font-bold flex items-center gap-2 transition-all shadow-2xs cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-[#1a3a8f] ${syncingStripe ? "animate-spin" : ""}`} />
                        <span>{syncingStripe ? "Sincronizzo..." : "Sincronizza"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={portalLoading}
                        onClick={handleOpenPortal}
                        className="w-full lg:w-auto justify-center bg-slate-50 hover:bg-slate-100 active:scale-[0.98] text-[#1a2035] border border-slate-200/90 rounded-2xl px-5 py-3 text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all shadow-2xs cursor-pointer disabled:opacity-50"
                      >
                        {portalLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin text-[#1a3a8f]" />
                        ) : (
                          <ExternalLink className="w-4 h-4 text-[#1a3a8f]" />
                        )}
                        <span>Gestisci Fatture & Piano su Stripe</span>
                      </button>
                    </>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200/80 p-3 rounded-2xl flex items-center justify-center gap-2 text-amber-800 text-xs font-bold shadow-2xs">
                      <Lock className="w-4 h-4 text-amber-600" />
                      <span>Riservato al Proprietario</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Mobile App Store & Play Store Compliance View (ZERO prices, ZERO Stripe buttons, ZERO external payment links) */}
            {isNativeApp ? (
              <div className="bg-slate-50 border border-slate-200/80 p-6 rounded-3xl text-xs sm:text-sm text-slate-700 leading-relaxed space-y-3 shadow-2xs">
                <p className="text-sm font-bold text-[#1a2035]">
                  Gestione Account &amp; Sincronizzazione
                </p>
                <p>
                  Il tuo profilo è attualmente attivo sul piano{" "}
                  <strong>{getPlanLimits(userPlan).name}</strong>. Tutte le sedi, i clienti, l&apos;agenda e le funzionalità abilitate sul tuo account sono sincronizzate automaticamente in cloud.
                </p>
                <p className="text-xs text-slate-500">
                  Le opzioni di fatturazione e le variazioni di piano non sono modificabili all&apos;interno dell&apos;app mobile.
                </p>
              </div>
            ) : (
              /* Main Pricing Section Card (Web Only) */
              <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-8 shadow-2xs space-y-7">
                {!paidPlansEnabled && (
                  <div className="bg-blue-50/80 border border-[#1a3a8f]/20 rounded-2xl p-4 flex items-start gap-3 text-xs sm:text-sm text-[#1a2035]">
                    <Sparkles className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      <strong>Fase Lancio Gratuito:</strong> il tuo <strong>Piano Gratis (€0/mese)</strong> è completamente attivo su Web e App mobile. L&apos;attivazione dei piani <strong>Pro</strong> ed <strong>Elite AI</strong> sarà disponibile a breve.
                    </p>
                  </div>
                )}

                {/* Responsive Billing Cycle Switcher */}
                <div className="flex flex-col items-center text-center space-y-2.5">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Scegli la frequenza di fatturazione per Pro ed Elite AI
                  </span>
                  <div className="w-full max-w-md grid grid-cols-2 gap-1.5 bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/60 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setIsYearlyBilling(false)}
                      className={`text-xs sm:text-sm font-bold py-2.5 px-3 rounded-xl transition-all cursor-pointer active:scale-[0.98] ${
                        !isYearlyBilling
                          ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
                          : "text-slate-500 hover:text-slate-700"
                      }`}
                    >
                      Mensile
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsYearlyBilling(true)}
                      className={`text-xs sm:text-sm font-bold py-2.5 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] ${
                        isYearlyBilling
                          ? "bg-white text-[#1a3a8f] shadow-2xs border border-[#1a3a8f]/10"
                          : "text-slate-500 hover:text-slate-700"
                      }`}
                    >
                      <span>Annuale</span>
                      <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-2 py-0.5 rounded-full">
                        Fino a -12%
                      </span>
                    </button>
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-500 font-medium">
                    {isYearlyBilling
                      ? "Piano Annuale attivo: Pro €18/m (€216/anno) • Elite AI €35/m (€420/anno)"
                      : "Passa al piano Annuale per risparmiare fino al 12,5% su Pro (€18/m) ed Elite AI (€35/m)"}
                  </p>
                </div>

                {/* Responsive 3-Column Pricing Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch pt-2">
                  {/* Card 1: Piano Gratis (€0) */}
                  <div className={`relative border rounded-3xl p-5 sm:p-6 transition-all flex flex-col justify-between shadow-2xs ${
                    normalizePlanKey(userPlan) === "free"
                      ? "border-[#1a3a8f] bg-white ring-2 ring-[#1a3a8f]/20 shadow-xs"
                      : "border-slate-200/80 bg-white hover:border-slate-300"
                  }`}>
                    {normalizePlanKey(userPlan) === "free" && (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#1a3a8f] text-white text-[10px] font-bold tracking-widest uppercase px-3.5 py-1 rounded-full shadow-2xs whitespace-nowrap">
                        Piano Attuale
                      </span>
                    )}
                    <div className="space-y-5">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-lg font-bold text-[#1a2035] tracking-tight">Gratis</h4>
                          <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase shrink-0">
                            1 Sede • Ads
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                          Ideale per iniziare con 1 salone e fino a 2 collaboratori, con clienti, agenda e magazzino illimitati.
                        </p>
                      </div>

                      <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-100">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-3xl font-mono font-bold text-[#1a2035]">€0,00</span>
                          <span className="text-xs text-slate-400 font-semibold">/mese</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1 font-medium">Sempre gratuito • Include annunci pubblicitari</p>
                      </div>

                      <ul className="space-y-2.5 text-xs">
                        <li className="flex items-start gap-2.5 text-slate-700">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>1 Salone</strong> • <strong>Max 2 Collaboratori</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>Clienti, Appuntamenti, Servizi &amp; Magazzino Illimitati</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span>Agenda, Note Tecniche base, Cassa, Uso Interno Cabina &amp; Performance (mese corrente)</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>SforbiciaSmart AI Coach</strong> (Guida 24/7)</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>1 export Excel/mese</strong> per singola sezione</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-400 line-through pt-1">
                          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Prenotazioni Online 24/7, Vocale AI, Receptionist/Operatore &amp; Utile Netto</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-400 line-through">
                          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Analista del Salone, Recensioni, Inattivi &amp; Look AI</span>
                        </li>
                      </ul>
                    </div>

                    <div className="pt-6 mt-6 border-t border-slate-100">
                      {normalizePlanKey(userPlan) === "free" ? (
                        <div className="w-full text-center bg-slate-100 text-slate-500 font-bold py-3.5 rounded-2xl text-xs uppercase tracking-wider">
                          Attualmente in uso
                        </div>
                      ) : userRole === "owner" ? (
                        <button
                          type="button"
                          onClick={(e) => handleSelectPlan("free", e)}
                          className="w-full bg-white hover:bg-slate-50 active:scale-[0.98] text-[#1a3a8f] border border-[#1a3a8f] font-bold uppercase tracking-wider py-3.5 rounded-2xl text-xs transition-all cursor-pointer shadow-2xs"
                        >
                          Passa a Gratis
                        </button>
                      ) : (
                        <div className="text-center text-slate-400 text-[11px] font-semibold">Sola lettura</div>
                      )}
                    </div>
                  </div>

                  {/* Card 2: Piano Pro (€20/mese) */}
                  <div className={`relative border rounded-3xl p-5 sm:p-6 transition-all flex flex-col justify-between shadow-2xs ${
                    normalizePlanKey(userPlan) === "pro"
                      ? "border-[#1a3a8f] bg-white ring-2 ring-[#1a3a8f]/20 shadow-xs"
                      : "border-[#1a3a8f]/30 bg-gradient-to-b from-[#eef2ff]/40 to-white hover:border-[#1a3a8f]"
                  }`}>
                    {normalizePlanKey(userPlan) === "pro" ? (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#1a3a8f] text-white text-[10px] font-bold tracking-widest uppercase px-3.5 py-1 rounded-full shadow-2xs whitespace-nowrap">
                        Piano Attuale
                      </span>
                    ) : (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#1a3a8f] text-white text-[10px] font-bold tracking-widest uppercase px-3.5 py-1 rounded-full shadow-2xs whitespace-nowrap">
                        Gestione &amp; Utile Netto • 3 Sedi
                      </span>
                    )}

                    <div className="space-y-5">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-lg font-bold text-[#1a2035] tracking-tight">Pro</h4>
                          <span className="bg-[#eef2ff] text-[#1a3a8f] text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase shrink-0">
                            Zero Ads
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                          Controllo totale di team, provvigioni e utile netto reale, con agenda protetta da no-show e zero pubblicità.
                        </p>
                      </div>

                      <div className="bg-[#eef2ff]/70 p-4 rounded-2xl border border-[#1a3a8f]/15">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-3xl font-mono font-bold text-[#1a3a8f]">
                            €{isYearlyBilling ? PLAN_LIMITS.pro.priceYearly : PLAN_LIMITS.pro.priceMonthly}
                          </span>
                          <span className="text-xs text-slate-500 font-semibold">/mese</span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1 font-medium">
                          {isYearlyBilling
                            ? `Fatturato €${PLAN_LIMITS.pro.yearlyTotal}/anno (Risparmi €24)`
                            : "Fatturazione mensile • €18/m con annuale"}
                        </p>
                      </div>

                      <ul className="space-y-2.5 text-xs">
                        <li className="flex items-start gap-2.5 text-slate-700 font-semibold">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span>Fino a <strong>3 Sedi</strong>, <strong>Collaboratori Illimitati</strong>, <strong>Account Receptionist &amp; Operatore</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-[#1a3a8f] font-bold bg-[#eef2ff]/70 p-2 rounded-xl border border-[#1a3a8f]/15">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>Prenotazioni Online 24/7</strong> (Link &amp; QR Code per sede) + <strong>Prenotazione Vocale AI</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-emerald-800 font-bold bg-emerald-50/70 p-2 rounded-xl border border-emerald-100">
                          <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <span><strong>Rendicontazione Utile Netto &amp; Spese Personalizzabili</strong> + <strong>Storico Performance</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700 font-semibold">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>Cronologia Schede Tecniche</strong>, <strong>Provvigioni Automatiche</strong> &amp; <strong>Listini VIP</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-700 font-semibold">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span><strong>Email Promemoria 24h</strong>, <strong>Lista d&apos;Attesa WhatsApp</strong> &amp; <strong>Excel Illimitato</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-400 line-through pt-1">
                          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Cruscotto Analista del Salone (3 blocchi)</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-400 line-through">
                          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>Recensioni Google, Compleanni, Inattivi WA &amp; Look AI</span>
                        </li>
                      </ul>
                    </div>

                    <div className="pt-6 mt-6 border-t border-slate-100">
                      {(() => {
                        const isCurrentPro = normalizePlanKey(userPlan) === "pro";
                        const targetCycle = isYearlyBilling ? "yearly" : "monthly";
                        const canSwitchCycle = isCurrentPro && Boolean(activeBillingCycle) && activeBillingCycle !== targetCycle;
                        const canReactivate = isCurrentPro && cancelAtPeriodEnd;

                        if (isCurrentPro && !canSwitchCycle && !canReactivate) {
                          return (
                            <div className="w-full text-center bg-slate-100 text-slate-500 font-bold py-3.5 rounded-2xl text-xs uppercase tracking-wider">
                              Attualmente in uso
                            </div>
                          );
                        }
                        if (userRole !== "owner") {
                          return <div className="text-center text-slate-400 text-[11px] font-semibold">Sola lettura</div>;
                        }
                        if (!paidPlansEnabled) {
                          return (
                            <div className="w-full text-center bg-slate-100 border border-slate-200 text-slate-500 font-bold py-3.5 px-4 rounded-2xl text-xs uppercase tracking-wider">
                              In arrivo a breve
                            </div>
                          );
                        }
                        return (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={(e) => handleSelectPlan("pro", e)}
                            className="w-full bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white font-bold uppercase tracking-wider py-3.5 px-4 rounded-2xl text-xs transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                          >
                            {canReactivate
                              ? `Riattiva Pro (${isYearlyBilling ? "€216/anno" : "€20/mese"})`
                              : canSwitchCycle
                              ? isYearlyBilling
                                ? "Passa a Pro Annuale (€216/anno)"
                                : "Passa a Pro Mensile (€20/mese)"
                              : normalizePlanKey(userPlan) === "elite_ai"
                              ? isYearlyBilling
                                ? "Passa a Pro (€216/anno)"
                                : "Passa a Pro (€20/mese)"
                              : isYearlyBilling
                              ? "Attiva Pro (€216/anno)"
                              : "Attiva Pro (€20/mese)"}
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Card 3: Piano Elite AI (€40/mese) — Highlighted Most Popular */}
                  <div className={`relative border-2 rounded-3xl p-5 sm:p-6 transition-all flex flex-col justify-between shadow-md ${
                    normalizePlanKey(userPlan) === "elite_ai"
                      ? "border-amber-500 bg-white ring-2 ring-amber-500/25 shadow-sm"
                      : "border-amber-400 bg-gradient-to-b from-amber-50/55 via-white to-white hover:border-amber-500"
                  }`}>
                    {normalizePlanKey(userPlan) === "elite_ai" ? (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-600 text-white text-[10px] font-bold tracking-widest uppercase px-3.5 py-1 rounded-full shadow-2xs whitespace-nowrap">
                        Piano Attuale
                      </span>
                    ) : (
                      <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-600 text-white text-[10px] font-bold tracking-widest uppercase px-3.5 py-1 rounded-full shadow-sm whitespace-nowrap">
                        Più Scelto • Si ripaga con 1 cliente
                      </span>
                    )}

                    <div className="space-y-5">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-lg font-bold text-[#1a2035] tracking-tight flex items-center gap-1.5">
                            <span>Elite AI</span>
                            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                          </h4>
                          <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase shrink-0">
                            Crescita &amp; AI
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                          La suite completa per far crescere incassi, riempire le poltrone vuote e moltiplicare le recensioni Google.
                        </p>
                      </div>

                      <div className="bg-amber-50/90 p-4 rounded-2xl border border-amber-200/80">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-3xl font-mono font-bold text-amber-950">
                            €{isYearlyBilling ? PLAN_LIMITS.elite_ai.priceYearly : PLAN_LIMITS.elite_ai.priceMonthly}
                          </span>
                          <span className="text-xs text-amber-800/80 font-semibold">/mese</span>
                        </div>
                        <p className="text-[11px] text-amber-900/90 mt-1 font-semibold">
                          {isYearlyBilling
                            ? `Fatturato €${PLAN_LIMITS.elite_ai.yearlyTotal}/anno (Risparmi €60)`
                            : "Fatturazione mensile • €35/m con annuale"}
                        </p>
                      </div>

                      <ul className="space-y-2.5 text-xs">
                        <li className="flex items-start gap-2.5 text-slate-700 font-semibold">
                          <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span>Tutto il Piano <strong>Pro</strong> + <strong>Sedi Illimitate</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-amber-950 font-bold bg-amber-100/70 p-2 rounded-xl border border-amber-200/80">
                          <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span><strong>Cruscotto Analista del Salone</strong> (Mappa Poltrone Vuote, Rivendita &amp; Scontrino Staff, Impatto Disdette/No-Show)</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-amber-950 font-bold bg-amber-100/70 p-2 rounded-xl border border-amber-200/80">
                          <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span><strong>Email Recensioni Google</strong> (per sede) + <strong>Compleanni</strong> + <strong>Recupero Inattivi WA</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-800 font-semibold">
                          <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span><strong>AI Up-selling in Cassa</strong> (aumenta lo scontrino medio)</span>
                        </li>
                        <li className="flex items-start gap-2.5 text-slate-800 font-semibold">
                          <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <span><strong>AI Consulenza Look (Foto Prima/Dopo) • 150 crediti/mese</strong></span>
                        </li>
                      </ul>
                    </div>

                    <div className="pt-6 mt-6 border-t border-slate-100">
                      {(() => {
                        const isCurrentElite = normalizePlanKey(userPlan) === "elite_ai";
                        const targetCycle = isYearlyBilling ? "yearly" : "monthly";
                        const canSwitchCycle = isCurrentElite && Boolean(activeBillingCycle) && activeBillingCycle !== targetCycle;
                        const canReactivate = isCurrentElite && cancelAtPeriodEnd;

                        if (isCurrentElite && !canSwitchCycle && !canReactivate) {
                          return (
                            <div className="w-full text-center bg-slate-100 text-slate-500 font-bold py-3.5 rounded-2xl text-xs uppercase tracking-wider">
                              Attualmente in uso
                            </div>
                          );
                        }
                        if (userRole !== "owner") {
                          return <div className="text-center text-slate-400 text-[11px] font-semibold">Sola lettura</div>;
                        }
                        if (!paidPlansEnabled) {
                          return (
                            <div className="w-full text-center bg-amber-50 border border-amber-200/80 text-amber-800 font-bold py-3.5 px-4 rounded-2xl text-xs uppercase tracking-wider">
                              In arrivo a breve
                            </div>
                          );
                        }
                        return (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={(e) => handleSelectPlan("elite_ai", e)}
                            className="w-full bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-bold uppercase tracking-wider py-3.5 px-4 rounded-2xl text-xs transition-all cursor-pointer shadow-sm disabled:opacity-50"
                          >
                            {canReactivate
                              ? `Riattiva Elite AI (${isYearlyBilling ? "€420/anno" : "€40/mese"})`
                              : canSwitchCycle
                              ? isYearlyBilling
                                ? "Passa a Elite AI Annuale (€420/anno)"
                                : "Passa a Elite AI Mensile (€40/mese)"
                              : normalizePlanKey(userPlan) === "pro"
                              ? isYearlyBilling
                                ? "Passa a Elite AI (€420/anno)"
                                : "Passa a Elite AI (€40/mese)"
                              : isYearlyBilling
                              ? "Attiva Elite AI (€420/anno)"
                              : "Attiva Elite AI (€40/mese)"}
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* DOUBLE CONFIRMATION MODAL FOR GDPR ACCOUNT DELETION */}
      {showDeleteConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white border border-rose-100 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative animate-scaleIn">
            <div className="flex items-center gap-3 text-rose-600 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 flex items-center justify-center">
                <Trash2 className="w-6 h-6 text-rose-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900 leading-tight tracking-tight">
                  Sei ASSOLUTAMENTE sicuro?
                </h3>
                <p className="text-[11px] text-rose-600 font-bold uppercase tracking-wider">
                  Questa azione è immediata e irreversibile!
                </p>
              </div>
            </div>

            <div className="space-y-4 text-xs sm:text-sm text-slate-600 leading-relaxed border-t border-b border-slate-100 py-4 my-4">
              <p>
                Facendo clic su "Elimina Definitivamente", avvierai una procedura automatica atomica che eliminerà permanentemente l'intero database aziendale dei tuoi saloni, l'elenco dei dipendenti, tutti gli appuntamenti storici e futuri, il magazzino, le impostazioni fiscali, le anagrafiche dei clienti e le configurazioni relative al codice <strong>{ownerId}</strong>.
              </p>
              <p className="font-semibold text-rose-800 bg-rose-50/60 p-3 rounded-2xl border border-rose-200/80">
                La cancellazione dell'account rimuoverà istantaneamente tutti i dati della tua sottoscrizione nel database locale/Firestore. Riceverai un'email Zoho Mail di avvenuto adempimento e diritto all'oblio.
              </p>

              {hasPasswordProvider && (
                <div className="bg-amber-50/60 border border-amber-200/80 p-4 rounded-2xl space-y-2 mt-4 text-left shadow-2xs">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700">
                    Conferma Password per l'Eliminazione Credenziali:
                  </label>
                  <p className="text-xs text-slate-600 leading-normal">
                    Per eliminare definitivamente il tuo utente da Firebase Authentication e impedire futuri accessi, inserisci la tua password attuale:
                  </p>
                  <input
                    type="password"
                    placeholder="Inserisci la tua password attuale"
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    disabled={deletingAccount}
                    className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-rose-500 transition-all text-slate-900 font-medium shadow-2xs"
                  />
                </div>
              )}

              {!hasPasswordProvider && isNativeApp && (
                <div className="bg-amber-50/60 border border-amber-200/80 p-4 rounded-2xl space-y-3 mt-4 text-left shadow-2xs">
                  <div className="flex items-center gap-2 text-slate-800">
                    <KeyRound className="w-4 h-4 text-rose-600 shrink-0" />
                    <p className="text-[11px] font-bold uppercase tracking-wider">
                      Conferma Identità con Codice via Email
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 leading-normal">
                    Per autorizzare in sicurezza l&apos;eliminazione definitiva, richiedi e inserisci il codice monouso a 6 cifre inviato a <strong>{auth.currentUser?.email}</strong>.
                  </p>
                  <button
                    type="button"
                    disabled={deleteOtpLoading || deletingAccount || deleteOtpCooldown > 0}
                    onClick={() => void handleRequestDeleteOtp()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 border border-amber-300 text-slate-800 rounded-xl px-4 py-2 text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
                  >
                    {deleteOtpLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Invio codice...
                      </>
                    ) : deleteOtpCooldown > 0 ? (
                      <>Invia nuovo codice ({deleteOtpCooldown}s)</>
                    ) : deleteOtpSent ? (
                      <>Invia un nuovo codice via email</>
                    ) : (
                      <>Invia codice di conferma via email</>
                    )}
                  </button>
                  {deleteOtpInfo && (
                    <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 rounded-xl px-3 py-2">
                      {deleteOtpInfo}
                    </p>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="Inserisci codice a 6 cifre"
                    value={deleteOtpCode}
                    onChange={(e) => setDeleteOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    disabled={deletingAccount}
                    className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-2.5 text-center font-mono text-lg font-bold tracking-[0.35em] outline-none focus:border-rose-500 transition-all text-slate-900 shadow-2xs"
                  />
                </div>
              )}

              {!hasPasswordProvider &&
                !isNativeApp &&
                auth.currentUser?.providerData.some(p => p.providerId === "apple.com") && (
                <div className="bg-slate-50 border border-slate-200/80 p-4 rounded-2xl space-y-1 mt-4 text-left shadow-2xs">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
                    Verifica e Revoca Apple ID
                  </p>
                  <p className="text-xs text-slate-600 leading-normal">
                    Dopo aver confermato, ti verrà chiesta una breve verifica con il tuo Apple ID per revocare definitivamente il collegamento con SforbiciaSmart.
                  </p>
                </div>
              )}
            </div>

            {deleteError && (
              <div className="p-3.5 mb-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2 animate-fadeIn shadow-2xs">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 justify-end">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setShowDeleteConfirmModal(false);
                  setDeleteError("");
                  setDeleteOtpCode("");
                  setDeleteOtpInfo("");
                }}
                className="px-5 py-3 rounded-2xl border border-slate-200 text-slate-700 hover:bg-slate-50 active:scale-[0.98] text-xs font-bold uppercase tracking-wider transition-all cursor-pointer w-full sm:w-auto text-center disabled:opacity-50 shadow-2xs"
              >
                Annulla e Torna Indietro
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleDeleteAccount}
                className="bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white rounded-2xl px-5 py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer w-full sm:w-auto disabled:opacity-50 shadow-2xs"
              >
                {deletingAccount ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Eliminazione in corso (GDPR)...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    Sì, Elimina Definitivamente Ora
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
