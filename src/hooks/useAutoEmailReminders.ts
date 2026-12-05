import { useEffect, useRef } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { Appointment } from "../types";
import {
  dispatchEmailReminders,
  getTomorrowDateISO,
  scanEligibleEmailAutomations,
} from "../lib/emailReminders";
import { hasEmailReminders24hAccess, hasGrowthEmailsAccess } from "../lib/plans";
import { authFetch } from "../lib/api";

const COOLDOWN_MS = 5 * 60 * 1000; // Check at most every 5 minutes per active session

export function useAutoEmailReminders() {
  const {
    user,
    ownerId,
    userRole,
    userSalonIds,
    salons,
    customers,
    businessSettings,
    isVerificationGracePeriodExpired,
    isEmailVerified,
  } = useBusiness();
  const { showSuccess } = useNotification();

  const isRunningRef = useRef(false);
  const lastRunAtRef = useRef(0);
  const processedKeysRef = useRef<Set<string>>(new Set());
  const customersRef = useRef(customers);
  const salonsRef = useRef(salons);
  const businessSettingsRef = useRef(businessSettings);

  customersRef.current = customers;
  salonsRef.current = salons;
  businessSettingsRef.current = businessSettings;

  // Automatic Day 1 / Day 3 / Day 6 Onboarding Email Sequence check (runs once per day per owner session)
  useEffect(() => {
    if (!user || !ownerId || userRole !== "owner") return;
    const todayKey = `sforbicia_onboarding_seq_${ownerId}_${new Date().toISOString().slice(0, 10)}`;
    try {
      if (localStorage.getItem(todayKey)) return;
      localStorage.setItem(todayKey, "1");
    } catch {
      // ignore storage errors
    }
    authFetch("/api/onboarding/check-sequence", { method: "POST" }).catch(() => {});
  }, [user, ownerId, userRole]);

  const emailRemindersEnabled =
    Boolean(businessSettings?.emailRemindersEnabled) &&
    hasEmailReminders24hAccess(businessSettings?.userPlan);
  const birthdayEmailsEnabled =
    Boolean(businessSettings?.birthdayEmailsEnabled) &&
    hasGrowthEmailsAccess(businessSettings?.userPlan);
  const anyEnabled = emailRemindersEnabled || birthdayEmailsEnabled;

  useEffect(() => {
    if (
      !user ||
      !ownerId ||
      userRole === "operator" ||
      !anyEnabled ||
      (isVerificationGracePeriodExpired && !isEmailVerified)
    ) {
      return;
    }

    let tomorrowAppointments: Appointment[] = [];
    let unsubAppts = () => {};
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const tomorrowISO = getTomorrowDateISO();

    const maybeDispatch = async () => {
      if (isRunningRef.current) return;
      const nowMs = Date.now();
      const elapsed = nowMs - lastRunAtRef.current;
      if (elapsed < 15000) {
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void maybeDispatch();
          }, 15000 - elapsed + 100);
        }
        return;
      }

      const scan = scanEligibleEmailAutomations({
        appointments: tomorrowAppointments,
        customers: customersRef.current,
        salons: salonsRef.current,
      });

      const apptsToSend = emailRemindersEnabled
        ? scan.eligibleAppointments.filter(
            (item) => !processedKeysRef.current.has(`appt:${item.appointment.id}:${scan.tomorrowDateISO}`)
          )
        : [];

      const bdaysToSend = birthdayEmailsEnabled
        ? scan.eligibleBirthdays.filter(
            (item) => !processedKeysRef.current.has(`bday:${item.customer.id}:${scan.currentYear}`)
          )
        : [];

      if (apptsToSend.length === 0 && bdaysToSend.length === 0) {
        return;
      }

      if (lastRunAtRef.current > 0 && nowMs - lastRunAtRef.current < COOLDOWN_MS && processedKeysRef.current.size > 50) {
        return;
      }

      isRunningRef.current = true;
      lastRunAtRef.current = nowMs;

      try {
        const filteredScan = {
          ...scan,
          eligibleAppointments: apptsToSend,
          eligibleBirthdays: bdaysToSend,
        };

        const summary = await dispatchEmailReminders({
          scan: filteredScan,
          sendAppointments: emailRemindersEnabled,
          sendBirthdays: birthdayEmailsEnabled,
          businessSettings: businessSettingsRef.current,
        });

        if (summary.success) {
          apptsToSend.forEach((item) =>
            processedKeysRef.current.add(`appt:${item.appointment.id}:${scan.tomorrowDateISO}`)
          );
          bdaysToSend.forEach((item) =>
            processedKeysRef.current.add(`bday:${item.customer.id}:${scan.currentYear}`)
          );

          const totalSent = summary.sentAppointmentsCount + summary.sentBirthdaysCount;
          if (totalSent > 0) {
            const parts: string[] = [];
            if (summary.sentAppointmentsCount > 0) {
              parts.push(`${summary.sentAppointmentsCount} promemoria 24h`);
            }
            if (summary.sentBirthdaysCount > 0) {
              parts.push(`${summary.sentBirthdaysCount} auguri compleanno`);
            }
            showSuccess(
              `Inviate automaticamente via email: ${parts.join(" e ")}.`,
              "Automazioni Email"
            );
          }
        }
      } catch (err) {
        console.warn("[AutoReminders] Silent background check failed:", err);
      } finally {
        isRunningRef.current = false;
      }
    };

    if (emailRemindersEnabled) {
      // Query ONLY tomorrow's appointments instead of downloading the entire historical collection
      const q = query(
        collection(db, "appointments"),
        where("ownerId", "==", ownerId),
        where("date", "==", tomorrowISO)
      );
      unsubAppts = onSnapshot(
        q,
        (snap) => {
          tomorrowAppointments = snap.docs
            .map((d) => ({ id: d.id, ...d.data() } as Appointment))
            .filter((a) => {
              if (userRole === "receptionist") {
                if (!Array.isArray(userSalonIds) || userSalonIds.length === 0) return false;
                return userSalonIds.includes(a.salonId);
              }
              return true;
            });
          void maybeDispatch();
        },
        (err) => {
          console.warn("[AutoReminders] Listener warning on tomorrow appointments:", err);
        }
      );
    } else {
      void maybeDispatch();
    }

    return () => {
      unsubAppts();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [
    user,
    ownerId,
    userRole,
    userSalonIds,
    anyEnabled,
    emailRemindersEnabled,
    birthdayEmailsEnabled,
    isVerificationGracePeriodExpired,
    isEmailVerified,
    showSuccess,
  ]);
}
