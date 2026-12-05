import { doc, updateDoc } from "firebase/firestore";
import { db } from "./firebase";
import { authFetch } from "./api";
import { Appointment, BusinessSettings, Customer, Salon } from "../types";
import { hasGrowthEmailsAccess } from "./plans";

export interface EligibleAppointmentReminder {
  appointment: Appointment;
  customer: Customer | undefined;
  customerEmail: string;
  salonName: string;
  salonAddress: string;
  salonPhone: string;
}

export interface EligibleBirthdayGreeting {
  customer: Customer;
  customerEmail: string;
  salonName: string;
  salonAddress: string;
  salonPhone: string;
}

export interface ReminderScanResult {
  tomorrowDateISO: string;
  todayMonthDay: string;
  currentYear: number;
  eligibleAppointments: EligibleAppointmentReminder[];
  alreadySentAppointmentsCount: number;
  missingEmailAppointments: Appointment[];
  eligibleBirthdays: EligibleBirthdayGreeting[];
  alreadySentBirthdaysCount: number;
  missingEmailBirthdays: Customer[];
}

export interface DispatchReminderSummary {
  success: boolean;
  sentAppointmentsCount: number;
  sentBirthdaysCount: number;
  failedCount: number;
  simulated: boolean;
  error?: string;
}

export function toLocalDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTomorrowDateISO(now: Date = new Date()): string {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return toLocalDateISO(tomorrow);
}

export function getTodayMonthDay(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${m}-${d}`;
}

export function isValidEmailAddress(email?: string | null): boolean {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

/**
 * Normalizes YYYY-MM-DD or DD/MM/YYYY or Excel serial date values into YYYY-MM-DD.
 */
export function normalizeBirthDateInput(raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "";

  if (typeof raw === "number" && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
    // Excel serial date (epoch 1899-12-30)
    const utcDays = Math.floor(raw - 25569);
    const utcMs = utcDays * 86400 * 1000;
    const d = new Date(utcMs);
    if (!isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    }
  }

  const str = String(raw).trim();
  if (!str) return "";

  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  const itMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (itMatch) {
    const [, d, m, y] = itMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  return "";
}

export function isBirthdayToday(birthDate?: string | null, now: Date = new Date()): boolean {
  if (!birthDate) return false;
  const normalized = normalizeBirthDateInput(birthDate);
  if (!normalized || normalized.length < 10) return false;
  const monthDay = normalized.slice(5, 10);
  return monthDay === getTodayMonthDay(now);
}

export function formatBirthDateItalian(birthDate?: string | null): string {
  const normalized = normalizeBirthDateInput(birthDate);
  if (!normalized || normalized.length < 10) return "";
  const [y, m, d] = normalized.split("-");
  return `${d}/${m}/${y}`;
}

export function scanEligibleEmailAutomations(params: {
  appointments: Appointment[];
  customers: Customer[];
  salons: Salon[];
  now?: Date;
}): ReminderScanResult {
  const now = params.now || new Date();
  const tomorrowDateISO = getTomorrowDateISO(now);
  const todayMonthDay = getTodayMonthDay(now);
  const currentYear = now.getFullYear();

  const customersById = new Map<string, Customer>();
  params.customers.forEach((c) => {
    customersById.set(c.id, c);
  });

  const salonsById = new Map<string, Salon>();
  params.salons.forEach((s) => {
    salonsById.set(s.id, s);
  });
  const fallbackSalon = params.salons[0];

  const eligibleAppointments: EligibleAppointmentReminder[] = [];
  const missingEmailAppointments: Appointment[] = [];
  let alreadySentAppointmentsCount = 0;

  for (const appt of params.appointments) {
    if (appt.date !== tomorrowDateISO) continue;
    if (appt.status !== "confirmed" && appt.status !== "pending") continue;

    if (appt.reminder24hSentAt) {
      alreadySentAppointmentsCount++;
      continue;
    }

    const customer = customersById.get(appt.customerId);
    const email = (customer?.email || "").trim();
    if (!isValidEmailAddress(email)) {
      missingEmailAppointments.push(appt);
      continue;
    }

    const salon = salonsById.get(appt.salonId) || fallbackSalon;
    eligibleAppointments.push({
      appointment: appt,
      customer,
      customerEmail: email,
      salonName: salon?.name || "Il Tuo Salone",
      salonAddress: salon?.address || "",
      salonPhone: salon?.phone || "",
    });
  }

  const eligibleBirthdays: EligibleBirthdayGreeting[] = [];
  const missingEmailBirthdays: Customer[] = [];
  let alreadySentBirthdaysCount = 0;

  for (const cust of params.customers) {
    if (!isBirthdayToday(cust.birthDate, now)) continue;

    if (cust.lastBirthdayEmailYear === currentYear) {
      alreadySentBirthdaysCount++;
      continue;
    }

    const email = (cust.email || "").trim();
    if (!isValidEmailAddress(email)) {
      missingEmailBirthdays.push(cust);
      continue;
    }

    const salon = salonsById.get(cust.salonId) || fallbackSalon;
    eligibleBirthdays.push({
      customer: cust,
      customerEmail: email,
      salonName: salon?.name || "Il Tuo Salone",
      salonAddress: salon?.address || "",
      salonPhone: salon?.phone || "",
    });
  }

  return {
    tomorrowDateISO,
    todayMonthDay,
    currentYear,
    eligibleAppointments,
    alreadySentAppointmentsCount,
    missingEmailAppointments,
    eligibleBirthdays,
    alreadySentBirthdaysCount,
    missingEmailBirthdays,
  };
}

export async function dispatchEmailReminders(params: {
  scan: ReminderScanResult;
  sendAppointments: boolean;
  sendBirthdays: boolean;
  businessSettings: BusinessSettings | null;
}): Promise<DispatchReminderSummary> {
  const apptPayloads = params.sendAppointments
    ? params.scan.eligibleAppointments.slice(0, 50).map((item) => ({
        id: item.appointment.id,
        customerName: item.appointment.customerName,
        customerEmail: item.customerEmail,
        serviceName: item.appointment.serviceName,
        staffName: item.appointment.staffName || "Team Salone",
        date: item.appointment.date,
        time: item.appointment.time,
        salonName: item.salonName,
        salonAddress: item.salonAddress,
        salonPhone: item.salonPhone,
      }))
    : [];

  const giftMsg = (params.businessSettings?.birthdayGiftMessage || "").trim();
  const birthdayPayloads = params.sendBirthdays
    ? params.scan.eligibleBirthdays.slice(0, 50).map((item) => ({
        id: item.customer.id,
        customerName: item.customer.name,
        customerEmail: item.customerEmail,
        salonName: item.salonName,
        salonAddress: item.salonAddress,
        salonPhone: item.salonPhone,
        giftMessage: giftMsg,
      }))
    : [];

  if (apptPayloads.length === 0 && birthdayPayloads.length === 0) {
    return {
      success: true,
      sentAppointmentsCount: 0,
      sentBirthdaysCount: 0,
      failedCount: 0,
      simulated: false,
    };
  }

  const brandName =
    (params.businessSettings?.ragioneSociale || "").trim() || "SforbiciaSmart";

  const response = await authFetch("/api/reminders/dispatch", {
    method: "POST",
    body: JSON.stringify({
      brandName,
      appointments: apptPayloads,
      birthdays: birthdayPayloads,
    }),
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    return {
      success: false,
      sentAppointmentsCount: 0,
      sentBirthdaysCount: 0,
      failedCount: apptPayloads.length + birthdayPayloads.length,
      simulated: false,
      error: data.error || "Impossibile inviare i promemoria automatici.",
    };
  }

  const sentAppointmentIds: string[] = Array.isArray(data.sentAppointmentIds)
    ? data.sentAppointmentIds
    : [];
  const sentBirthdayCustomerIds: string[] = Array.isArray(data.sentBirthdayCustomerIds)
    ? data.sentBirthdayCustomerIds
    : [];

  const nowIso = new Date().toISOString();

  await Promise.all([
    ...sentAppointmentIds.map((apptId) =>
      updateDoc(doc(db, "appointments", apptId), {
        reminder24hSentAt: nowIso,
        reminder24hChannel: "email",
        updatedAt: nowIso,
      }).catch((err) => {
        console.warn(`[AutoReminders] Failed marking appointment ${apptId} as reminded:`, err);
      })
    ),
    ...sentBirthdayCustomerIds.map((custId) =>
      updateDoc(doc(db, "customers", custId), {
        lastBirthdayEmailYear: params.scan.currentYear,
        lastBirthdayEmailSentAt: nowIso,
        updatedAt: nowIso,
      }).catch((err) => {
        console.warn(`[AutoReminders] Failed marking customer ${custId} birthday sent:`, err);
      })
    ),
  ]);

  return {
    success: true,
    sentAppointmentsCount: sentAppointmentIds.length,
    sentBirthdaysCount: sentBirthdayCustomerIds.length,
    failedCount: Number(data.failedCount || 0),
    simulated: Boolean(data.simulated),
  };
}

export function normalizeGoogleReviewUrl(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function isValidGoogleReviewUrl(raw?: string | null): boolean {
  const normalized = normalizeGoogleReviewUrl(raw);
  if (!normalized || normalized.length > 512) return false;
  try {
    const parsed = new URL(normalized);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

export function canSendReviewInvite(params: {
  appointment: Appointment;
  customer?: Customer | null;
  salon?: Salon | null;
  businessSettings?: BusinessSettings | null;
  now?: Date;
}): { eligible: boolean; reason?: string } {
  if (!hasGrowthEmailsAccess(params.businessSettings?.userPlan)) {
    return { eligible: false, reason: "Funzionalità disponibile nel piano Elite AI" };
  }
  if (!params.businessSettings?.reviewEmailsEnabled) {
    return { eligible: false, reason: "Automazione disattivata" };
  }
  if (params.appointment.reviewEmailSentAt) {
    return { eligible: false, reason: "Già inviata per questo appuntamento" };
  }
  if (!isValidGoogleReviewUrl(params.salon?.googleReviewUrl)) {
    return { eligible: false, reason: "Link recensioni Google del salone non configurato" };
  }
  if (!isValidEmailAddress(params.customer?.email)) {
    return { eligible: false, reason: "Email cliente mancante o non valida" };
  }

  const rawCooldown = params.businessSettings?.reviewEmailCooldownDays;
  const cooldownDays =
    typeof rawCooldown === "number" && Number.isFinite(rawCooldown) && rawCooldown >= 0
      ? rawCooldown
      : 90;

  const lastSentStr = params.customer?.lastReviewEmailSentAt;
  if (lastSentStr && cooldownDays > 0) {
    if (cooldownDays >= 9999) {
      return { eligible: false, reason: "Già inviata una volta a questo cliente" };
    }
    const lastMs = Date.parse(lastSentStr);
    const nowMs = (params.now || new Date()).getTime();
    if (Number.isFinite(lastMs)) {
      const elapsedDays = (nowMs - lastMs) / (1000 * 60 * 60 * 24);
      if (elapsedDays < cooldownDays) {
        return { eligible: false, reason: `In attesa cooldown (${cooldownDays} giorni)` };
      }
    }
  }

  return { eligible: true };
}

export async function sendGoogleReviewInviteEmail(params: {
  appointment: Appointment;
  customer: Customer;
  salon: Salon;
}): Promise<{ sent: boolean; simulated: boolean; error?: string }> {
  const reviewUrl = normalizeGoogleReviewUrl(params.salon.googleReviewUrl);
  const customerEmail = (params.customer.email || "").trim();

  if (!isValidGoogleReviewUrl(reviewUrl) || !isValidEmailAddress(customerEmail)) {
    return { sent: false, simulated: false, error: "Dati email o link recensione non validi." };
  }

  const response = await authFetch("/api/reviews/send-invite", {
    method: "POST",
    body: JSON.stringify({
      appointmentId: params.appointment.id,
      customerId: params.customer.id,
      customerEmail,
      customerName: params.customer.name || params.appointment.customerName,
      salonName: params.salon.name,
      salonAddress: params.salon.address || "",
      salonPhone: params.salon.phone || "",
      serviceName: params.appointment.serviceName || "",
      googleReviewUrl: reviewUrl,
    }),
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    return {
      sent: false,
      simulated: false,
      error: data.error || "Errore durante l'invio della richiesta recensione.",
    };
  }

  const nowIso = new Date().toISOString();
  await Promise.all([
    updateDoc(doc(db, "appointments", params.appointment.id), {
      reviewEmailSentAt: nowIso,
      updatedAt: nowIso,
    }).catch((err) => {
      console.warn("[ReviewInvite] Failed marking appointment reviewEmailSentAt:", err);
    }),
    updateDoc(doc(db, "customers", params.customer.id), {
      lastReviewEmailSentAt: nowIso,
      updatedAt: nowIso,
    }).catch((err) => {
      console.warn("[ReviewInvite] Failed marking customer lastReviewEmailSentAt:", err);
    }),
  ]);

  return {
    sent: true,
    simulated: Boolean(data.simulated),
  };
}

