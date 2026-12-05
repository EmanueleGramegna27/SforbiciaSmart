import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, query, setDoc, where } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { Appointment } from "../types";
import {
  dispatchEmailReminders,
  formatBirthDateItalian,
  getTomorrowDateISO,
  scanEligibleEmailAutomations,
} from "../lib/emailReminders";
import {
  hasEmailReminders24hAccess,
  hasGrowthEmailsAccess,
} from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import {
  AlertCircle,
  ArrowRight,
  BellRing,
  Cake,
  Calendar,
  CheckCircle,
  Clock,
  Gift,
  Loader2,
  Lock,
  Mail,
  Save,
  Send,
  Sparkles,
  Star,
  Store,
  UserCheck,
} from "lucide-react";

const REVIEW_COOLDOWN_PRESETS = [0, 30, 60, 90, 180, 365, 9999] as const;

interface EmailRemindersPanelProps {
  onGoToPlans?: () => void;
}

export default function EmailRemindersPanel({ onGoToPlans }: EmailRemindersPanelProps) {
  const { ownerId, userRole, salons, customers, businessSettings } = useBusiness();
  const { showSuccess, showError, showWarning } = useNotification();
  const isNativeApp = detectIsMobileApp();

  const canUse24hReminders = hasEmailReminders24hAccess(businessSettings?.userPlan);
  const canUseGrowthEmails = hasGrowthEmailsAccess(businessSettings?.userPlan);

  const [emailRemindersEnabled, setEmailRemindersEnabled] = useState(
    Boolean(businessSettings?.emailRemindersEnabled)
  );
  const [birthdayEmailsEnabled, setBirthdayEmailsEnabled] = useState(
    Boolean(businessSettings?.birthdayEmailsEnabled)
  );
  const [birthdayGiftMessage, setBirthdayGiftMessage] = useState(
    businessSettings?.birthdayGiftMessage || ""
  );
  const [reviewEmailsEnabled, setReviewEmailsEnabled] = useState(
    Boolean(businessSettings?.reviewEmailsEnabled)
  );
  const [reviewEmailCooldownDays, setReviewEmailCooldownDays] = useState<number>(
    typeof businessSettings?.reviewEmailCooldownDays === "number"
      ? businessSettings.reviewEmailCooldownDays
      : 90
  );

  const [tomorrowAppointments, setTomorrowAppointments] = useState<Appointment[]>([]);
  const [loadingAppts, setLoadingAppts] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingReviewSettings, setSavingReviewSettings] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    setEmailRemindersEnabled(Boolean(businessSettings?.emailRemindersEnabled));
    setBirthdayEmailsEnabled(Boolean(businessSettings?.birthdayEmailsEnabled));
    setBirthdayGiftMessage(businessSettings?.birthdayGiftMessage || "");
    setReviewEmailsEnabled(Boolean(businessSettings?.reviewEmailsEnabled));
    setReviewEmailCooldownDays(
      typeof businessSettings?.reviewEmailCooldownDays === "number"
        ? businessSettings.reviewEmailCooldownDays
        : 90
    );
  }, [
    businessSettings?.emailRemindersEnabled,
    businessSettings?.birthdayEmailsEnabled,
    businessSettings?.birthdayGiftMessage,
    businessSettings?.reviewEmailsEnabled,
    businessSettings?.reviewEmailCooldownDays,
  ]);

  const tomorrowISO = useMemo(() => getTomorrowDateISO(), []);

  useEffect(() => {
    if (!ownerId) {
      setLoadingAppts(false);
      return;
    }

    setLoadingAppts(true);
    const q = query(
      collection(db, "appointments"),
      where("ownerId", "==", ownerId)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as Appointment))
          .filter((a) => a.date === tomorrowISO);
        list.sort((a, b) => (a.time || "").localeCompare(b.time || ""));
        setTomorrowAppointments(list);
        setLoadingAppts(false);
      },
      (err) => {
        console.warn("Error loading tomorrow appointments:", err);
        setLoadingAppts(false);
      }
    );

    return () => unsub();
  }, [ownerId, tomorrowISO]);

  const scan = useMemo(() => {
    return scanEligibleEmailAutomations({
      appointments: tomorrowAppointments,
      customers,
      salons,
    });
  }, [tomorrowAppointments, customers, salons]);

  const handleSaveAutomationSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!ownerId || userRole !== "owner" || !canUseGrowthEmails) return;

    setSavingSettings(true);
    setFeedback(null);

    try {
      await setDoc(
        doc(db, "business_settings", ownerId),
        {
          ownerId,
          partitaIvaPrincipale: businessSettings?.partitaIvaPrincipale || "",
          sedeLegale: businessSettings?.sedeLegale || "",
          emailRemindersEnabled,
          birthdayEmailsEnabled,
          birthdayGiftMessage: birthdayGiftMessage.trim().slice(0, 500),
          reviewEmailsEnabled,
          reviewEmailCooldownDays: Math.min(9999, Math.max(0, Math.round(Number(reviewEmailCooldownDays) || 0))),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      showSuccess("Preferenze email automatiche salvate con successo!");
      setFeedback({
        type: "success",
        message: "Preferenze salvate. Le email automatiche si attiveranno automaticamente.",
      });
    } catch (err: any) {
      console.error("Error saving email automation settings:", err);
      handleFirestoreError(err, OperationType.WRITE, `business_settings/${ownerId}`);
      setFeedback({
        type: "error",
        message: "Errore nel salvataggio delle preferenze email.",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveReviewCooldown = async () => {
    if (!ownerId || userRole !== "owner" || !canUseGrowthEmails) return;
    const normalizedDays = Math.min(9999, Math.max(0, Math.round(Number(reviewEmailCooldownDays) || 0)));
    setReviewEmailCooldownDays(normalizedDays);
    setSavingReviewSettings(true);

    try {
      await setDoc(
        doc(db, "business_settings", ownerId),
        {
          ownerId,
          partitaIvaPrincipale: businessSettings?.partitaIvaPrincipale || "",
          sedeLegale: businessSettings?.sedeLegale || "",
          reviewEmailCooldownDays: normalizedDays,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      showSuccess("Frequenza invio recensioni Google salvata.");
    } catch (err: any) {
      console.error("Error saving review cooldown settings:", err);
      handleFirestoreError(err, OperationType.WRITE, `business_settings/${ownerId}`);
      showError("Impossibile salvare la frequenza recensioni. Riprova.");
    } finally {
      setSavingReviewSettings(false);
    }
  };

  const handleToggleSwitch = async (
    field: "emailRemindersEnabled" | "birthdayEmailsEnabled" | "reviewEmailsEnabled",
    nextVal: boolean
  ) => {
    if (!ownerId || userRole !== "owner") return;
    if (field === "emailRemindersEnabled" && !canUse24hReminders) {
      onGoToPlans?.();
      return;
    }
    if ((field === "birthdayEmailsEnabled" || field === "reviewEmailsEnabled") && !canUseGrowthEmails) {
      onGoToPlans?.();
      return;
    }

    if (field === "emailRemindersEnabled") {
      setEmailRemindersEnabled(nextVal);
    } else if (field === "birthdayEmailsEnabled") {
      setBirthdayEmailsEnabled(nextVal);
    } else {
      setReviewEmailsEnabled(nextVal);
    }

    try {
      const payload: Record<string, any> = {
        ownerId,
        partitaIvaPrincipale: businessSettings?.partitaIvaPrincipale || "",
        sedeLegale: businessSettings?.sedeLegale || "",
        [field]: nextVal,
        updatedAt: new Date().toISOString(),
      };
      if (field === "reviewEmailsEnabled" && typeof businessSettings?.reviewEmailCooldownDays !== "number") {
        payload.reviewEmailCooldownDays = reviewEmailCooldownDays;
      }

      await setDoc(
        doc(db, "business_settings", ownerId),
        payload,
        { merge: true }
      );
      showSuccess(
        nextVal
          ? field === "emailRemindersEnabled"
            ? "Promemoria appuntamenti 24h prima attivati."
            : field === "birthdayEmailsEnabled"
            ? "Auguri di compleanno automatici attivati."
            : "Email automatica di richiesta recensione Google attivata."
          : "Automazione disattivata."
      );
    } catch (err: any) {
      console.error("Error toggling automation switch:", err);
      showError("Impossibile aggiornare l'impostazione. Riprova.");
    }
  };

  const handleManualDispatch = async () => {
    const canSendAppts = canUse24hReminders && scan.eligibleAppointments.length > 0;
    const canSendBdays = canUseGrowthEmails && scan.eligibleBirthdays.length > 0;

    if (!canSendAppts && !canSendBdays) {
      showWarning(
        "Nessun promemoria o compleanno abilitato nel tuo piano in attesa di invio.",
        "Nessun invio necessario"
      );
      return;
    }

    setDispatching(true);
    setFeedback(null);

    try {
      const effectiveSettings = businessSettings
        ? { ...businessSettings, birthdayGiftMessage: birthdayGiftMessage.trim().slice(0, 500) }
        : null;

      const summary = await dispatchEmailReminders({
        scan,
        sendAppointments: canSendAppts,
        sendBirthdays: canSendBdays,
        businessSettings: effectiveSettings,
      });

      if (!summary.success) {
        const msg = summary.error || "Errore durante l'invio delle email.";
        setFeedback({ type: "error", message: msg });
        showError(msg);
        return;
      }

      const parts: string[] = [];
      if (summary.sentAppointmentsCount > 0) {
        parts.push(`${summary.sentAppointmentsCount} promemoria appuntamenti`);
      }
      if (summary.sentBirthdaysCount > 0) {
        parts.push(`${summary.sentBirthdaysCount} auguri di compleanno`);
      }

      const simNote = summary.simulated
        ? " (Modalità failsafe/locale rilevata: verifica le credenziali Zoho SMTP se sei in dev)."
        : "";

      const msg =
        parts.length > 0
          ? `Inviate con successo: ${parts.join(" e ")}.${simNote}`
          : "Nessuna nuova email inviata.";

      setFeedback({
        type: summary.failedCount > 0 ? "warning" : "success",
        message: msg,
      });
      showSuccess(msg, "Invio Email Completato");
    } catch (err: any) {
      const msg = err?.message || "Errore di connessione con il servizio email.";
      setFeedback({ type: "error", message: msg });
      showError(msg);
    } finally {
      setDispatching(false);
    }
  };

  const customersWithBirthdayCount = useMemo(
    () => customers.filter((c) => Boolean(c.birthDate && c.birthDate.trim())).length,
    [customers]
  );

  const formattedTomorrowIT = useMemo(() => {
    const [y, m, d] = tomorrowISO.split("-").map(Number);
    if (!y || !m || !d) return tomorrowISO;
    return new Date(y, m - 1, d).toLocaleDateString("it-IT", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  }, [tomorrowISO]);

  const totalPendingToSend =
    (canUse24hReminders ? scan.eligibleAppointments.length : 0) +
    (canUseGrowthEmails ? scan.eligibleBirthdays.length : 0);

  const salonsWithReviewLink = useMemo(
    () => salons.filter((s) => Boolean(s.googleReviewUrl && s.googleReviewUrl.trim())),
    [salons]
  );

  const salonsWithoutReviewLink = useMemo(
    () => salons.filter((s) => !s.googleReviewUrl || !s.googleReviewUrl.trim()),
    [salons]
  );

  const isCustomCooldown = !REVIEW_COOLDOWN_PRESETS.includes(reviewEmailCooldownDays as any);

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Intro & Live Dispatch Header */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-7 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] text-[10px] font-bold uppercase tracking-wider">
              <Mail className="w-3.5 h-3.5" />
              Pro (Promemoria 24h) • Elite AI (Compleanni & Recensioni Google)
            </span>
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
            Comunicazioni Email Automatiche ai Clienti
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 max-w-2xl leading-relaxed">
            {isNativeApp ? (
              <>
                Riduci i no-show con i <strong>promemoria 24h prima</strong> (profilo Pro) e fai crescere reputazione e fidelizzazione con <strong>auguri di compleanno</strong> e <strong>recensioni Google post check-out</strong> (profilo Elite AI).
              </>
            ) : (
              <>
                Riduci i no-show con i <strong>promemoria 24h prima</strong> (da Pro €20) e fai crescere reputazione e fidelizzazione con <strong>auguri di compleanno</strong> e <strong>recensioni Google post check-out</strong> (su Elite AI €40).
              </>
            )}
          </p>
        </div>

        {canUse24hReminders ? (
          <button
            type="button"
            onClick={handleManualDispatch}
            disabled={dispatching || loadingAppts || totalPendingToSend === 0}
            className="w-full lg:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-2xl px-5 py-3 text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all shadow-2xs cursor-pointer disabled:cursor-not-allowed shrink-0 active:scale-[0.98]"
          >
            {dispatching ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Invio in corso...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>
                  {totalPendingToSend > 0
                    ? `Controlla e Invia Adesso (${totalPendingToSend})`
                    : "Tutto già inviato"}
                </span>
              </>
            )}
          </button>
        ) : (
          !isNativeApp &&
          onGoToPlans && (
            <button
              type="button"
              onClick={onGoToPlans}
              className="w-full lg:w-auto justify-center bg-[#1a3a8f] hover:bg-[#132c6e] text-white rounded-2xl px-5 py-3 text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all shadow-2xs cursor-pointer shrink-0 active:scale-[0.98]"
            >
              <Sparkles className="w-4 h-4" />
              <span>Sblocca Automazioni</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )
        )}
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-2.5 shadow-2xs animate-fadeIn ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : feedback.type === "warning"
              ? "bg-amber-50 border-amber-200 text-amber-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle className="w-4.5 h-4.5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4.5 h-4.5 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* 3 Automation Cards */}
      <form onSubmit={handleSaveAutomationSettings} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Promemoria Appuntamenti 24h (Pro+) */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col justify-between space-y-5 relative overflow-hidden">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] flex items-center justify-center shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-bold text-[#1a2035]">
                      Promemoria Appuntamento (24h prima)
                    </h4>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15">
                      Da Piano Pro
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Avvisa via email ogni cliente con appuntamento confermato o in attesa per il giorno successivo, indicando orario, trattamento, collaboratore e sede.
                  </p>
                </div>
              </div>

              {canUse24hReminders ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={emailRemindersEnabled}
                  disabled={userRole !== "owner"}
                  onClick={() => handleToggleSwitch("emailRemindersEnabled", !emailRemindersEnabled)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                    emailRemindersEnabled ? "bg-[#1a3a8f]" : "bg-slate-200"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      emailRemindersEnabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              ) : (
                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
              )}
            </div>

            <div className="bg-slate-50/90 border border-slate-200/70 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  Appuntamenti di domani ({formattedTomorrowIT}):
                </span>
                <span className="font-bold text-[#1a2035]">
                  {loadingAppts ? "..." : tomorrowAppointments.filter((a) => a.status === "confirmed" || a.status === "pending").length}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Pronti per l'invio (con email):</span>
                <span className="font-bold text-[#1a3a8f]">{scan.eligibleAppointments.length}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Già notificati (anti-duplicato):</span>
                <span className="font-bold text-emerald-700">{scan.alreadySentAppointmentsCount}</span>
              </div>
            </div>

            {!canUse24hReminders ? (
              <div className="p-4 rounded-2xl bg-[#eef2ff]/70 border border-[#1a3a8f]/15 space-y-3">
                <p className="text-xs text-[#1a2035] font-semibold leading-relaxed">
                  Riduci fino al 70% gli appuntamenti dimenticati con i promemoria email automatici 24 ore prima (inclusi nei profili Pro ed Elite AI).
                </p>
                {!isNativeApp && onGoToPlans && (
                  <button
                    type="button"
                    onClick={onGoToPlans}
                    className="w-full sm:w-auto bg-[#1a3a8f] hover:bg-[#132c6e] text-white rounded-xl px-4 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <span>Passa a Pro (€20/mese)</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <>
                {scan.eligibleAppointments.length > 0 && (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      In coda per l'invio
                    </p>
                    {scan.eligibleAppointments.map((item) => (
                      <div
                        key={item.appointment.id}
                        className="flex items-center justify-between gap-2 text-xs bg-[#eef2ff]/60 border border-[#1a3a8f]/10 rounded-xl px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#1a2035] truncate">
                            {item.appointment.customerName} • {item.appointment.time}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {item.customerEmail} — {item.appointment.serviceName}
                          </p>
                        </div>
                        <Clock className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                      </div>
                    ))}
                  </div>
                )}

                {scan.missingEmailAppointments.length > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 space-y-1">
                    <p className="font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      {scan.missingEmailAppointments.length}{" "}
                      {scan.missingEmailAppointments.length === 1
                        ? "cliente domani non ha un'email salvata:"
                        : "clienti domani non hanno un'email salvata:"}
                    </p>
                    <p className="text-amber-800">
                      {scan.missingEmailAppointments.map((a) => `${a.customerName} (${a.time})`).join(", ")}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Card 2: Auguri di Compleanno Automatici (Elite AI) */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col justify-between space-y-5 relative overflow-hidden">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                  <Cake className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-bold text-[#1a2035]">
                      Auguri di Compleanno Automatici
                    </h4>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                      Esclusivo Elite AI
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Invia un'email di buon compleanno (massimo 1 volta all'anno per cliente) con omaggio o sconto fedeltà per farlo tornare subito in poltrona.
                  </p>
                </div>
              </div>

              {canUseGrowthEmails ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={birthdayEmailsEnabled}
                  disabled={userRole !== "owner"}
                  onClick={() => handleToggleSwitch("birthdayEmailsEnabled", !birthdayEmailsEnabled)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                    birthdayEmailsEnabled ? "bg-[#1a3a8f]" : "bg-slate-200"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      birthdayEmailsEnabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              ) : (
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
              )}
            </div>

            <div className="bg-slate-50/90 border border-slate-200/70 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  Clienti con data di nascita salvata:
                </span>
                <span className="font-bold text-[#1a2035]">
                  {customersWithBirthdayCount} su {customers.length}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Compleanni di oggi pronti per l'invio:</span>
                <span className="font-bold text-[#1a3a8f]">{scan.eligibleBirthdays.length}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Già festeggiati quest'anno:</span>
                <span className="font-bold text-emerald-700">{scan.alreadySentBirthdaysCount}</span>
              </div>
            </div>

            {!canUseGrowthEmails ? (
              <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-3">
                <p className="text-xs text-amber-950 font-semibold leading-relaxed">
                  {isNativeApp ? (
                    <>Coccola i tuoi clienti nel loro giorno speciale con un buono automatico. Incluso nel profilo <strong>Elite AI</strong>.</>
                  ) : (
                    <>Coccola i tuoi clienti nel loro giorno speciale con un buono automatico. Incluso in <strong>Elite AI (€40/mese)</strong>: solo +€0,65/giorno rispetto a Pro.</>
                  )}
                </p>
                {!isNativeApp && onGoToPlans && (
                  <button
                    type="button"
                    onClick={onGoToPlans}
                    className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white rounded-xl px-4 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Sblocca con Elite AI</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center gap-1.5">
                    <Gift className="w-3.5 h-3.5 text-amber-600" />
                    <span>Messaggio / Omaggio Compleanno (Opzionale)</span>
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    disabled={userRole !== "owner"}
                    value={birthdayGiftMessage}
                    onChange={(e) => setBirthdayGiftMessage(e.target.value)}
                    placeholder="Es: Per festeggiare insieme, ti regaliamo il 15% di sconto o una maschera nutriente omaggio sul tuo prossimo appuntamento!"
                    className="w-full bg-slate-50/80 border border-slate-200/80 rounded-2xl px-4 py-2.5 text-xs sm:text-sm focus:bg-white focus:border-[#1a3a8f] outline-none transition-all placeholder:text-slate-400 text-[#1a2035] font-medium disabled:bg-slate-100"
                  />
                  <div className="flex items-center justify-between mt-2 gap-2">
                    <span className="text-[11px] text-slate-400">
                      {birthdayGiftMessage.length}/500 caratteri
                    </span>
                    {userRole === "owner" && (
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="bg-[#1a3a8f] hover:bg-[#132c6e] text-white rounded-xl px-4 py-2 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
                      >
                        {savingSettings ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Salva Messaggio</span>
                      </button>
                    )}
                  </div>
                </div>

                {scan.eligibleBirthdays.length > 0 && (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Compleanni di oggi pronti
                    </p>
                    {scan.eligibleBirthdays.map((item) => (
                      <div
                        key={item.customer.id}
                        className="flex items-center justify-between gap-2 text-xs bg-amber-50/80 border border-amber-200/70 rounded-xl px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#1a2035] truncate">
                            🎂 {item.customer.name} ({formatBirthDateItalian(item.customer.birthDate)})
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">{item.customerEmail}</p>
                        </div>
                        <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      </div>
                    ))}
                  </div>
                )}

                {scan.missingEmailBirthdays.length > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 space-y-1">
                    <p className="font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      Compleanni di oggi senza email salvata:
                    </p>
                    <p className="text-amber-800">
                      {scan.missingEmailBirthdays.map((c) => c.name).join(", ")}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Card 3: Richiesta Recensione Google Post Check-out (Elite AI) */}
        <div className="lg:col-span-2 bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                <Star className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm sm:text-base font-bold text-[#1a2035]">
                    Richiesta Recensione Google (Subito dopo il Check-out)
                  </h4>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                    Esclusivo Elite AI
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed max-w-3xl">
                  Appena confermi il check-out di un appuntamento, invia automaticamente un'email di ringraziamento con il pulsante diretto alle <strong>recensioni Google della sede specifica</strong> in cui il cliente è stato servito.
                </p>
              </div>
            </div>

            {canUseGrowthEmails ? (
              <button
                type="button"
                role="switch"
                aria-checked={reviewEmailsEnabled}
                disabled={userRole !== "owner"}
                onClick={() => handleToggleSwitch("reviewEmailsEnabled", !reviewEmailsEnabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                  reviewEmailsEnabled ? "bg-[#1a3a8f]" : "bg-slate-200"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    reviewEmailsEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4" />
              </div>
            )}
          </div>

          {!canUseGrowthEmails ? (
            <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-amber-50/80 via-white to-[#eef2ff]/60 border border-amber-200/80 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-bold text-[#1a2035]">
                  Scala Google Maps in automatico con recensioni 5 stelle per ogni sede
                </p>
                <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                  {isNativeApp ? (
                    <>Hai già <strong>{salonsWithReviewLink.length} su {salons.length} sedi</strong> configurate con il link Google. L&apos;invio automatico post check-out è incluso nel profilo <strong>Elite AI</strong>.</>
                  ) : (
                    <>Più recensioni recenti portano nuovi clienti organici ogni settimana senza pagare pubblicità. Hai già <strong>{salonsWithReviewLink.length} su {salons.length} sedi</strong> configurate con il link Google. Attiva <strong>Elite AI (€40/mese)</strong> per inviare l'invito subito dopo ogni check-out.</>
                  )}
                </p>
              </div>
              {!isNativeApp && onGoToPlans && (
                <button
                  type="button"
                  onClick={onGoToPlans}
                  className="w-full md:w-auto justify-center shrink-0 bg-amber-600 hover:bg-amber-700 text-white rounded-xl px-5 py-2.5 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Passa a Elite AI</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Frequenza / Anti-spam impostabile dall'utente */}
              <div className="bg-slate-50/90 border border-slate-200/70 rounded-2xl p-4 space-y-3">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Frequenza invio allo stesso cliente (Anti-spam)
                </label>

                <select
                  disabled={userRole !== "owner"}
                  value={isCustomCooldown ? "custom" : String(reviewEmailCooldownDays)}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "custom") {
                      setReviewEmailCooldownDays(isCustomCooldown ? reviewEmailCooldownDays : 45);
                    } else {
                      setReviewEmailCooldownDays(Number(val));
                    }
                  }}
                  className="w-full bg-white border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#1a2035] focus:border-[#1a3a8f] outline-none transition-all disabled:bg-slate-100"
                >
                  <option value="0">Ad ogni check-out completato (nessun limite)</option>
                  <option value="30">Massimo 1 volta ogni 30 giorni</option>
                  <option value="60">Massimo 1 volta ogni 60 giorni</option>
                  <option value="90">Massimo 1 volta ogni 90 giorni (Consigliato)</option>
                  <option value="180">Massimo 1 volta ogni 6 mesi (180 giorni)</option>
                  <option value="365">Massimo 1 volta all'anno (365 giorni)</option>
                  <option value="9999">Solo la prima volta (1 volta per cliente)</option>
                  <option value="custom">Personalizzato (scegli tu i giorni)</option>
                </select>

                {isCustomCooldown && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-slate-600">Attendi almeno</span>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      disabled={userRole !== "owner"}
                      value={reviewEmailCooldownDays}
                      onChange={(e) => setReviewEmailCooldownDays(Math.max(1, Math.min(3650, Number(e.target.value) || 1)))}
                      className="w-24 bg-white border border-slate-200/80 rounded-xl px-3 py-2 text-xs font-mono font-bold text-[#1a2035] outline-none focus:border-[#1a3a8f]"
                    />
                    <span className="text-xs font-medium text-slate-600">giorni tra un invito e l'altro</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">
                    {reviewEmailCooldownDays === 0
                      ? "Verrà inviata ad ogni check-out completato."
                      : reviewEmailCooldownDays >= 9999
                      ? "Ogni cliente riceverà l'invito una sola volta."
                      : `Lo stesso cliente non riceverà più di 1 invito ogni ${reviewEmailCooldownDays} giorni.`}
                  </span>
                  {userRole === "owner" && (
                    <button
                      type="button"
                      onClick={handleSaveReviewCooldown}
                      disabled={savingReviewSettings}
                      className="bg-[#1a3a8f] hover:bg-[#132c6e] text-white rounded-xl px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {savingReviewSettings ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>Salva Frequenza</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Stato Link Google configurati per sede */}
              <div className="bg-slate-50/90 border border-slate-200/70 rounded-2xl p-4 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                      <Store className="w-3.5 h-3.5 text-[#1a3a8f]" />
                      Sedi con Link Recensioni Google configurato:
                    </span>
                    <span className="font-bold text-[#1a2035]">
                      {salonsWithReviewLink.length} su {salons.length}
                    </span>
                  </div>

                  {salons.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Nessun salone attivo configurato.
                    </p>
                  ) : salonsWithoutReviewLink.length > 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80 text-[11px] text-amber-900 space-y-1">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        Link mancante per:
                      </p>
                      <p className="text-amber-800">
                        {salonsWithoutReviewLink.map((s) => s.name).join(", ")}. Aggiungilo nella sezione <strong>Saloni</strong> (modifica sede).
                      </p>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200/80 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Tutte le sedi attive hanno il proprio link recensioni Google pronto.</span>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-400">
                  Ogni sede usa il proprio link individuale: se un cliente visita una sede priva di link o non ha una email salvata, l'invito viene saltato senza errori.
                </p>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
