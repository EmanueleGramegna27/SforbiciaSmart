import express from "express";
import { Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import {
  DAY_KEYS,
  OnlineBookingConfigDoc,
  OnlineBookingDayKey,
  addDaysToDateStr,
  buildBookingVerificationEmail,
  buildConfirmedCustomerEmail,
  buildDefaultOnlineBookingConfig,
  buildPendingApprovalCustomerEmail,
  buildRejectedCustomerEmail,
  buildSalonAlertEmail,
  computeAvailableSlotsForDate,
  formatMinutesToTime,
  generateCandidateSlotsForDay,
  generateSecureToken,
  getDayKeyForDate,
  getEligibleStaffForSalon,
  getFreeStaffForInterval,
  getNowInTimezone,
  getWorkingStaffForDay,
  isIntervalWithinSalonHours,
  isProOrHigherPlanServer,
  isValidDateStr,
  isValidSlug,
  isValidTimezone,
  isWildcardStaffName,
  loadBusyIntervalsForSalonDate,
  localDateTimeToUtcMs,
  matchOrCreateCustomerAfterEmailVerification,
  normalizeStaffName,
  parseTimeToMinutes,
  pickBalancedStaff,
  sanitizePublicUrl,
  sha256Hex,
  slugifyText,
} from "./onlineBookingService";

export interface OnlineBookingRouterDeps {
  getAdminDb: () => Firestore;
  isAdminConfigured: () => boolean;
  requireFirebaseAuth: express.RequestHandler;
  resolveTenantAccess: (
    authUid: string,
    authEmail?: string
  ) => Promise<{
    ownerId: string;
    role: "owner" | "receptionist" | "operator";
    plan: string;
    allowedSalonIds?: string[] | null;
  }>;
  checkRateLimit: (
    bucketKey: string,
    maxRequests: number,
    windowMs: number
  ) => { allowed: boolean; retryAfterSec: number };
  getClientIp: (req: express.Request) => string;
  resolvePublicAppUrl: (req: express.Request, preferredUrl?: string) => string;
  sendEmailViaZoho: (options: {
    to: string;
    subject: string;
    html: string;
    text?: string;
    fromName?: string;
    fromAddress?: string;
    ownerId?: string;
  }) => Promise<any>;
}

const timeRangeSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

const dayScheduleSchema = z.object({
  enabled: z.boolean(),
  ranges: z.array(timeRangeSchema).max(3),
});

const saveConfigSchema = z.object({
  enabled: z.boolean(),
  slug: z.string().trim().min(3).max(64),
  timezone: z.string().trim().min(2).max(64),
  slotDurationMinutes: z.number().int().refine((v) => [15, 20, 30, 45, 60].includes(v), {
    message: "Durata slot non valida (usa 15, 20, 30, 45 o 60 minuti).",
  }),
  bufferMinutes: z.number().int().refine((v) => [0, 5, 10, 15].includes(v), {
    message: "Pausa tra slot non valida (usa 0, 5, 10 o 15 minuti).",
  }),
  minAdvanceHours: z.number().int().min(0).max(168),
  maxAdvanceDays: z.number().int().min(1).max(180),
  cancelDeadlineHours: z.number().int().min(0).max(168),
  confirmationMode: z.enum(["auto", "manual_approval"]),
  holdDurationMinutes: z.number().int().min(10).max(30).optional().default(15),
  maxServicesPerBooking: z.number().int().min(0).max(10),
  allowAnyStaff: z.boolean(),
  showPrices: z.boolean(),
  weeklyHours: z.object({
    mon: dayScheduleSchema,
    tue: dayScheduleSchema,
    wed: dayScheduleSchema,
    thu: dayScheduleSchema,
    fri: dayScheduleSchema,
    sat: dayScheduleSchema,
    sun: dayScheduleSchema,
  }),
  closedDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(120),
  enabledServiceIds: z.array(z.string().max(128)).max(200),
  enabledStaffNames: z.array(z.string().max(128)).max(100),
  staffDaysOff: z
    .record(z.string().max(128), z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).max(7))
    .optional()
    .default({}),
  welcomeMessage: z.string().max(400).optional().default(""),
  privacyPolicyUrl: z.string().max(300).optional().default(""),
  notificationEmail: z.string().max(128).optional().default(""),
});

const publicBookingRequestSchema = z.object({
  slug: z.string().trim().min(3).max(64),
  serviceIds: z.array(z.string().trim().min(1).max(128)).min(1).max(12),
  staffName: z.string().trim().min(1).max(128),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  email: z.string().trim().email().max(128),
  phone: z.string().trim().min(6).max(32),
  notes: z.string().trim().max(400).optional().default(""),
  privacyAccepted: z.literal(true),
  website: z.string().max(200).optional().default(""), // Honeypot anti-bot
});

const approveRequestSchema = z.object({
  slotMultiplier: z.number().int().min(1).max(8).optional().default(1),
  staffName: z.string().trim().min(1).max(128).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  allowOutsideHours: z.boolean().optional().default(false),
});

const rejectRequestSchema = z.object({
  reason: z.string().trim().max(400).optional().default(""),
});

const homonymActionSchema = z.object({
  action: z.enum(["merge", "dismiss"]),
  targetCustomerId: z.string().trim().min(1).max(128).optional(),
});

async function resolveSalonNotificationEmail(
  db: Firestore,
  ownerId: string,
  configEmail?: string
): Promise<string> {
  const custom = String(configEmail || "").trim().toLowerCase();
  if (custom && custom.includes("@")) return custom;
  try {
    const userSnap = await db.collection("users").doc(ownerId).get();
    const uEmail = String(userSnap.data()?.email || "").trim().toLowerCase();
    if (uEmail && uEmail.includes("@")) return uEmail;
  } catch {
    // ignore
  }
  return "";
}

async function loadPublicSalonBySlug(db: Firestore, rawSlug: string) {
  const slug = String(rawSlug || "").trim().toLowerCase();
  if (!isValidSlug(slug)) return null;

  const snap = await db
    .collection("online_booking_configs")
    .where("slug", "==", slug)
    .limit(1)
    .get();
  if (snap.empty) return null;

  const config = snap.docs[0].data() as OnlineBookingConfigDoc;
  if (!config || !config.enabled) return null;

  const [salonSnap, bizSnap] = await Promise.all([
    db.collection("salons").doc(config.salonId).get(),
    db.collection("business_settings").doc(config.ownerId).get(),
  ]);
  if (!salonSnap.exists) return null;

  const plan = String(bizSnap.data()?.userPlan || "free").trim().toLowerCase();
  if (!isProOrHigherPlanServer(plan)) return null;

  // If the owner is on the Pro plan (max 3 active salons), verify this salon is among the active (non-paused) salons
  if (plan === "pro") {
    const ownerSalonsSnap = await db
      .collection("salons")
      .where("ownerId", "==", config.ownerId)
      .get();
    if (ownerSalonsSnap.size > 3) {
      const sortedSalonIds = ownerSalonsSnap.docs
        .map((d) => ({ id: d.id, name: String(d.data()?.name || "") }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 3)
        .map((s) => s.id);
      if (!sortedSalonIds.includes(config.salonId)) {
        return null;
      }
    }
  }

  const salonData: Record<string, any> & { id: string } = {
    ...(salonSnap.data() as Record<string, any>),
    id: salonSnap.id,
  };

  return {
    config,
    salon: salonData,
  };
}

function sanitizeRequestForStaff(
  id: string,
  data: Record<string, any>,
  homonymCandidatesMap?: Map<string, { id: string; name: string; phone: string; email?: string }>
) {
  const candidateIds: string[] = Array.isArray(data.homonymCandidateIds)
    ? data.homonymCandidateIds.map(String)
    : [];
  const homonymCandidates =
    homonymCandidatesMap && candidateIds.length > 0
      ? candidateIds
          .map((cid) => homonymCandidatesMap.get(cid))
          .filter(Boolean)
      : [];

  return {
    id,
    ownerId: data.ownerId,
    salonId: data.salonId,
    salonName: data.salonName || "",
    slug: data.slug || "",
    serviceIds: Array.isArray(data.serviceIds) ? data.serviceIds : [],
    serviceNames: Array.isArray(data.serviceNames) ? data.serviceNames : [],
    totalPrice: Number(data.totalPrice || 0),
    staffName: data.staffName || "",
    requestedAnyStaff: Boolean(data.requestedAnyStaff),
    date: data.date || "",
    time: data.time || "",
    durationMinutes: Number(data.durationMinutes || 30),
    baseSlotDurationMinutes: Number(data.baseSlotDurationMinutes || data.durationMinutes || 30),
    firstName: data.firstName || "",
    lastName: data.lastName || "",
    customerFullName: data.customerFullName || "",
    customerEmail: data.customerEmail || "",
    customerPhone: data.customerPhone || "",
    notes: data.notes || "",
    status: data.status || "pending_email",
    holdExpiresAt: data.holdExpiresAt || undefined,
    customerId: data.customerId || undefined,
    customerMatchStatus: data.customerMatchStatus || undefined,
    homonymCandidateIds: candidateIds,
    homonymCandidates,
    homonymResolved: Boolean(data.homonymResolved),
    appointmentId: data.appointmentId || undefined,
    rejectionReason: data.rejectionReason || undefined,
    emailVerifiedAt: data.emailVerifiedAt || undefined,
    approvedBy: data.approvedBy || undefined,
    approvedAt: data.approvedAt || undefined,
    cancelledAt: data.cancelledAt || undefined,
    createdAt: data.createdAt || "",
    updatedAt: data.updatedAt || "",
  };
}

export function createOnlineBookingRouter(deps: OnlineBookingRouterDeps): express.Router {
  const router = express.Router();

  const ensureAdminReady = (res: express.Response): Firestore | null => {
    if (!deps.isAdminConfigured()) {
      res.status(503).json({
        success: false,
        error: "Servizio database server non configurato.",
      });
      return null;
    }
    return deps.getAdminDb();
  };

  // =========================================================================
  // 1. PUBLIC ROUTES (No authentication; zero PII enumeration)
  // =========================================================================

  // GET /api/public/booking/salon/:slug
  router.get("/api/public/booking/salon/:slug", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const rl = deps.checkRateLimit(`pub_booking_salon:${clientIp}`, 60, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Troppe richieste. Riprova tra qualche minuto.",
      });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const resolved = await loadPublicSalonBySlug(db, req.params.slug);
      if (!resolved) {
        return res.status(404).json({
          success: false,
          error: "Pagina di prenotazione non trovata o momentaneamente non attiva.",
        });
      }

      const { config, salon } = resolved;
      const [servicesSnap, eligibleStaff] = await Promise.all([
        db.collection("services").where("ownerId", "==", config.ownerId).get(),
        getEligibleStaffForSalon(db, config.ownerId, config.salonId, config, salon.name),
      ]);

      const enabledSet =
        Array.isArray(config.enabledServiceIds) && config.enabledServiceIds.length > 0
          ? new Set(config.enabledServiceIds.map(String))
          : null;

      const services = servicesSnap.docs
        .map((d): Record<string, any> & { id: string } => ({
          ...(d.data() as Record<string, any>),
          id: d.id,
        }))
        .filter((s) => {
          const sIds = Array.isArray(s.salonIds) ? s.salonIds.map(String) : [];
          if (!sIds.includes(config.salonId)) return false;
          if (enabledSet && !enabledSet.has(s.id)) return false;
          return true;
        })
        .map((s) => ({
          id: s.id,
          name: String(s.name || ""),
          categoryName: String(s.categoryName || "Servizi"),
          price: config.showPrices ? Number(s.price || 0) : null,
        }))
        .sort((a, b) => a.categoryName.localeCompare(b.categoryName) || a.name.localeCompare(b.name));

      const tz = isValidTimezone(config.timezone) ? config.timezone : "Europe/Rome";
      const nowInfo = getNowInTimezone(tz);
      const maxDays = Math.max(1, Math.min(180, Number(config.maxAdvanceDays || 30)));
      const maxDateStr = addDaysToDateStr(nowInfo.dateStr, maxDays);

      // Compute quick calendar open/closed flags for up to 60 days ahead
      const calendarDays: Array<{ date: string; isOpen: boolean }> = [];
      const previewHorizon = Math.min(maxDays, 60);
      for (let i = 0; i <= previewHorizon; i++) {
        const dStr = addDaysToDateStr(nowInfo.dateStr, i);
        const candidates = generateCandidateSlotsForDay(config, dStr);
        const dayKey = getDayKeyForDate(dStr);
        const working = getWorkingStaffForDay(eligibleStaff, config, dayKey);
        calendarDays.push({
          date: dStr,
          isOpen: candidates.length > 0 && working.length > 0,
        });
      }

      return res.json({
        success: true,
        salon: {
          id: salon.id,
          name: String(salon.name || ""),
          address: String(salon.address || ""),
          phone: String(salon.phone || ""),
        },
        config: {
          slug: config.slug,
          timezone: tz,
          slotDurationMinutes: config.slotDurationMinutes,
          bufferMinutes: config.bufferMinutes,
          minAdvanceHours: config.minAdvanceHours,
          maxAdvanceDays: maxDays,
          cancelDeadlineHours: config.cancelDeadlineHours,
          confirmationMode: config.confirmationMode,
          holdDurationMinutes: config.holdDurationMinutes || 15,
          maxServicesPerBooking: Number(config.maxServicesPerBooking || 0),
          allowAnyStaff: Boolean(config.allowAnyStaff),
          showPrices: Boolean(config.showPrices),
          welcomeMessage: config.welcomeMessage || "",
          privacyPolicyUrl: sanitizePublicUrl(config.privacyPolicyUrl),
        },
        services,
        staff: eligibleStaff,
        todayDateStr: nowInfo.dateStr,
        maxDateStr,
        calendarDays,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET salon error:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: "Impossibile caricare la pagina di prenotazione.",
      });
    }
  });

  // GET /api/public/booking/slots/:slug?date=YYYY-MM-DD&staff=...
  router.get("/api/public/booking/slots/:slug", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const rl = deps.checkRateLimit(`pub_booking_slots:${clientIp}`, 90, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Troppe richieste di disponibilità. Attendi un istante.",
      });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    const dateStr = String(req.query.date || "").trim();
    const staffFilter = String(req.query.staff || "").trim();
    if (!isValidDateStr(dateStr)) {
      return res.status(400).json({ success: false, error: "Data non valida." });
    }

    try {
      const resolved = await loadPublicSalonBySlug(db, req.params.slug);
      if (!resolved) {
        return res.status(404).json({
          success: false,
          error: "Salone non disponibile per prenotazioni online.",
        });
      }

      const { config, salon } = resolved;
      const computed = await computeAvailableSlotsForDate(
        db,
        config,
        dateStr,
        salon.name,
        staffFilter && staffFilter !== "any" ? staffFilter : undefined
      );

      return res.json({
        success: true,
        date: dateStr,
        timezone: config.timezone,
        slotDurationMinutes: config.slotDurationMinutes,
        isClosedDay: computed.isClosedDay,
        slots: computed.slots,
        workingStaff: computed.workingStaff,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET slots error:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: "Errore nel calcolo degli orari disponibili.",
      });
    }
  });

  // POST /api/public/booking/request — creates temporary slot hold & sends confirmation email
  router.post("/api/public/booking/request", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const ipRl = deps.checkRateLimit(`pub_booking_req_ip:${clientIp}`, 8, 15 * 60 * 1000);
    if (!ipRl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Troppe richieste inviate. Riprova tra qualche minuto.",
      });
    }

    const parsed = publicBookingRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: "Compila correttamente tutti i campi obbligatori per procedere.",
      });
    }

    const input = parsed.data;
    // Honeypot anti-bot silent reject
    if (input.website && input.website.trim().length > 0) {
      return res.status(200).json({
        success: true,
        holdDurationMinutes: 15,
        requiresSalonApproval: false,
      });
    }

    const emailLower = input.email.trim().toLowerCase();
    const emailRl = deps.checkRateLimit(`pub_booking_req_email:${emailLower}`, 4, 15 * 60 * 1000);
    if (!emailRl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Hai già inviato diverse richieste con questa email. Controlla la tua casella di posta o riprova tra poco.",
      });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const resolved = await loadPublicSalonBySlug(db, input.slug);
      if (!resolved) {
        return res.status(404).json({
          success: false,
          error: "Le prenotazioni online non sono attive per questo salone.",
        });
      }

      const { config, salon } = resolved;

      // Enforce max services limit if configured
      if (config.maxServicesPerBooking > 0 && input.serviceIds.length > config.maxServicesPerBooking) {
        return res.status(400).json({
          success: false,
          error: `Puoi selezionare al massimo ${config.maxServicesPerBooking} servizi per singola prenotazione.`,
        });
      }

      if (!isValidDateStr(input.date)) {
        return res.status(400).json({ success: false, error: "Data selezionata non valida." });
      }
      const startMin = parseTimeToMinutes(input.time);
      if (startMin === null) {
        return res.status(400).json({ success: false, error: "Orario selezionato non valido." });
      }

      // Validate that requested start time is an official candidate slot for this day
      const candidates = generateCandidateSlotsForDay(config, input.date);
      if (!candidates.includes(startMin)) {
        return res.status(409).json({
          success: false,
          error: "L'orario selezionato non è più prenotabile. Scegli un altro slot.",
        });
      }

      // Validate services belong to this salon & are enabled
      const servicesSnap = await db.collection("services").where("ownerId", "==", config.ownerId).get();
      const enabledServiceSet =
        Array.isArray(config.enabledServiceIds) && config.enabledServiceIds.length > 0
          ? new Set(config.enabledServiceIds.map(String))
          : null;

      const serviceMap = new Map<string, { id: string; name: string; price: number }>();
      for (const d of servicesSnap.docs) {
        const s = d.data() || {};
        const sIds = Array.isArray(s.salonIds) ? s.salonIds.map(String) : [];
        if (!sIds.includes(config.salonId)) continue;
        if (enabledServiceSet && !enabledServiceSet.has(d.id)) continue;
        serviceMap.set(d.id, {
          id: d.id,
          name: String(s.name || ""),
          price: Number(s.price || 0),
        });
      }

      const uniqueRequestedIds = Array.from(new Set(input.serviceIds));
      const selectedServices = uniqueRequestedIds
        .map((id) => serviceMap.get(id))
        .filter((s): s is { id: string; name: string; price: number } => Boolean(s));

      if (selectedServices.length !== uniqueRequestedIds.length || selectedServices.length === 0) {
        return res.status(400).json({
          success: false,
          error: "Uno o più servizi selezionati non sono più disponibili.",
        });
      }

      const eligibleStaff = await getEligibleStaffForSalon(
        db,
        config.ownerId,
        config.salonId,
        config,
        salon.name
      );
      const dayKey = getDayKeyForDate(input.date);
      const workingStaff = getWorkingStaffForDay(eligibleStaff, config, dayKey);
      if (workingStaff.length === 0) {
        return res.status(409).json({
          success: false,
          error: "Nessun operatore disponibile in questa giornata.",
        });
      }

      const requestedAnyStaff = isWildcardStaffName(input.staffName);
      if (requestedAnyStaff && !config.allowAnyStaff) {
        return res.status(400).json({
          success: false,
          error: "Seleziona un operatore specifico per questo salone.",
        });
      }

      let targetSpecificStaff: string | null = null;
      if (!requestedAnyStaff) {
        const matchedStaff = workingStaff.find(
          (s) => normalizeStaffName(s) === normalizeStaffName(input.staffName)
        );
        if (!matchedStaff) {
          return res.status(409).json({
            success: false,
            error: "L'operatore selezionato non è disponibile in questa data.",
          });
        }
        targetSpecificStaff = matchedStaff;
      }

      // Limit: max 1 active pending_email hold per email for this salon
      const nowIso = new Date().toISOString();
      const existingEmailHoldsSnap = await db
        .collection("online_booking_requests")
        .where("salonId", "==", config.salonId)
        .where("customerEmail", "==", emailLower)
        .where("status", "==", "pending_email")
        .get();

      const hasActiveHold = existingEmailHoldsSnap.docs.some((d) => {
        const exp = String(d.data()?.holdExpiresAt || "");
        return exp > nowIso;
      });
      if (hasActiveHold) {
        return res.status(409).json({
          success: false,
          error:
            "Hai già una prenotazione in attesa di conferma email per questo salone. Controlla la tua casella di posta (anche nello spam) oppure attendi la scadenza del link precedente.",
        });
      }

      const slotDuration = Math.max(10, Math.min(240, Number(config.slotDurationMinutes || 30)));
      const holdMinutes = Math.max(10, Math.min(30, Number(config.holdDurationMinutes || 15)));
      const holdExpiresAt = new Date(Date.now() + holdMinutes * 60 * 1000).toISOString();
      const rawConfirmToken = generateSecureToken();
      const confirmTokenHash = sha256Hex(rawConfirmToken);
      const totalPrice = selectedServices.reduce((sum, s) => sum + s.price, 0);
      const customerFullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim();

      // Atomic Firestore Transaction verifying real per-staff interval overlap
      const txResult = await db.runTransaction(async (tx) => {
        const apptsQuery = db
          .collection("appointments")
          .where("salonId", "==", config.salonId)
          .where("date", "==", input.date);
        const reqsQuery = db
          .collection("online_booking_requests")
          .where("salonId", "==", config.salonId)
          .where("date", "==", input.date);

        const [apptsSnap, reqsSnap] = await Promise.all([tx.get(apptsQuery), tx.get(reqsQuery)]);
        const busyIntervals: Array<{
          staffName: string;
          startMin: number;
          endMin: number;
          sourceId: string;
          kind: "appointment" | "hold" | "pending_approval";
        }> = [];

        for (const docSnap of apptsSnap.docs) {
          const a = docSnap.data() || {};
          if (a.status === "cancelled") continue;
          const sMin = parseTimeToMinutes(a.time);
          if (sMin === null) continue;
          const dur = Math.max(5, Number(a.duration || slotDuration));
          busyIntervals.push({
            staffName: String(a.staffName || "").trim(),
            startMin: sMin,
            endMin: sMin + dur,
            sourceId: docSnap.id,
            kind: "appointment",
          });
        }

        const txNowIso = new Date().toISOString();
        for (const docSnap of reqsSnap.docs) {
          const r = docSnap.data() || {};
          const st = String(r.status || "");
          const isHold = st === "pending_email" && String(r.holdExpiresAt || "") > txNowIso;
          const isPending = st === "pending_approval";
          if (!isHold && !isPending) continue;
          const sMin = parseTimeToMinutes(r.time);
          if (sMin === null) continue;
          const dur = Math.max(5, Number(r.durationMinutes || slotDuration));
          busyIntervals.push({
            staffName: String(r.staffName || "").trim(),
            startMin: sMin,
            endMin: sMin + dur,
            sourceId: docSnap.id,
            kind: isPending ? "pending_approval" : "hold",
          });
        }

        const freeStaff = getFreeStaffForInterval(
          workingStaff,
          busyIntervals,
          startMin,
          startMin + slotDuration
        );

        let assignedStaff = "";
        if (targetSpecificStaff) {
          if (!freeStaff.some((s) => normalizeStaffName(s) === normalizeStaffName(targetSpecificStaff))) {
            return { conflict: true as const };
          }
          assignedStaff = targetSpecificStaff;
        } else {
          if (freeStaff.length === 0) {
            return { conflict: true as const };
          }
          assignedStaff = pickBalancedStaff(freeStaff, busyIntervals);
        }

        const newReqRef = db.collection("online_booking_requests").doc();
        tx.set(newReqRef, {
          ownerId: config.ownerId,
          salonId: config.salonId,
          salonName: String(salon.name || ""),
          slug: config.slug,
          serviceIds: selectedServices.map((s) => s.id),
          serviceNames: selectedServices.map((s) => s.name),
          totalPrice,
          staffName: assignedStaff,
          requestedAnyStaff,
          date: input.date,
          time: formatMinutesToTime(startMin),
          durationMinutes: slotDuration,
          baseSlotDurationMinutes: slotDuration,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          customerFullName,
          customerEmail: emailLower,
          customerPhone: input.phone.trim(),
          notes: input.notes.trim(),
          status: "pending_email",
          holdExpiresAt,
          confirmTokenHash,
          homonymCandidateIds: [],
          homonymResolved: false,
          createdAt: txNowIso,
          updatedAt: txNowIso,
        });

        return {
          conflict: false as const,
          requestId: newReqRef.id,
          assignedStaff,
        };
      });

      if (txResult.conflict) {
        return res.status(409).json({
          success: false,
          error: "Questo orario è appena stato riservato da un altro cliente. Scegli un altro orario disponibile.",
        });
      }

      const publicBaseUrl = deps.resolvePublicAppUrl(req);
      const confirmUrl = `${publicBaseUrl}/prenota/conferma?token=${encodeURIComponent(rawConfirmToken)}`;
      const verificationMail = buildBookingVerificationEmail({
        salonName: String(salon.name || "Salone"),
        salonAddress: String(salon.address || ""),
        customerName: customerFullName,
        serviceNames: selectedServices.map((s) => s.name),
        staffName: txResult.assignedStaff,
        date: input.date,
        time: formatMinutesToTime(startMin),
        confirmUrl,
        holdMinutes,
        requiresSalonApproval: config.confirmationMode === "manual_approval",
      });

      const mailRes = await deps.sendEmailViaZoho({
        to: emailLower,
        subject: verificationMail.subject,
        html: verificationMail.html,
        fromName: String(salon.name || "SforbiciaSmart"),
        ownerId: config.ownerId,
      });

      if (!mailRes?.success) {
        // Release hold immediately if email failed so slot isn't stranded
        await db.collection("online_booking_requests").doc(txResult.requestId).update({
          status: "expired",
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        return res.status(502).json({
          success: false,
          error: "Impossibile inviare l'email di conferma in questo momento. Riprova tra qualche istante.",
        });
      }

      return res.json({
        success: true,
        holdExpiresAt,
        holdDurationMinutes: holdMinutes,
        requiresSalonApproval: config.confirmationMode === "manual_approval",
        assignedStaff: txResult.assignedStaff,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] POST request error:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: "Errore imprevisto durante la richiesta di prenotazione.",
      });
    }
  });

  // POST /api/public/booking/confirm — verifies one-time email token, matches customer, confirms or queues for salon approval
  router.post("/api/public/booking/confirm", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const rl = deps.checkRateLimit(`pub_booking_confirm:${clientIp}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Troppe richieste di verifica. Riprova tra qualche minuto.",
      });
    }

    const rawToken = String(req.body?.token || "").trim();
    if (!rawToken || rawToken.length < 20 || rawToken.length > 200) {
      return res.status(400).json({
        success: false,
        code: "INVALID_TOKEN",
        error: "Link di conferma non valido.",
      });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tokenHash = sha256Hex(rawToken);
      const snap = await db
        .collection("online_booking_requests")
        .where("confirmTokenHash", "==", tokenHash)
        .limit(1)
        .get();

      if (snap.empty) {
        return res.status(404).json({
          success: false,
          code: "NOT_FOUND",
          error: "Link di conferma non valido o già utilizzato.",
        });
      }

      const reqDoc = snap.docs[0];
      const reqData = reqDoc.data() || {};
      const status = String(reqData.status || "");

      // Idempotent friendly responses
      if (status === "confirmed") {
        return res.json({
          success: true,
          alreadyProcessed: true,
          mode: "auto",
          booking: {
            salonName: reqData.salonName,
            date: reqData.date,
            time: reqData.time,
            serviceNames: reqData.serviceNames || [],
            staffName: reqData.staffName,
          },
        });
      }
      if (status === "pending_approval") {
        return res.json({
          success: true,
          alreadyProcessed: true,
          mode: "manual_approval",
          booking: {
            salonName: reqData.salonName,
            date: reqData.date,
            time: reqData.time,
            serviceNames: reqData.serviceNames || [],
            staffName: reqData.staffName,
          },
        });
      }
      if (status === "rejected" || status === "cancelled_by_customer") {
        return res.status(410).json({
          success: false,
          code: "CANCELLED",
          error: "Questa prenotazione è già stata annullata.",
        });
      }

      const nowIso = new Date().toISOString();
      if (status === "expired" || (reqData.holdExpiresAt && String(reqData.holdExpiresAt) < nowIso)) {
        if (status !== "expired") {
          await reqDoc.ref.update({ status: "expired", updatedAt: nowIso }).catch(() => {});
        }
        return res.status(410).json({
          success: false,
          code: "EXPIRED",
          error: "Il link di conferma è scaduto e lo slot è tornato libero. Puoi effettuare una nuova prenotazione.",
          slug: reqData.slug || "",
        });
      }

      const [configSnap, salonSnap] = await Promise.all([
        db.collection("online_booking_configs").doc(String(reqData.salonId)).get(),
        db.collection("salons").doc(String(reqData.salonId)).get(),
      ]);
      if (!configSnap.exists || !salonSnap.exists) {
        return res.status(404).json({
          success: false,
          error: "Configurazione del salone non più disponibile.",
        });
      }

      const config = configSnap.data() as OnlineBookingConfigDoc;
      const salon = salonSnap.data() || {};

      // Perform server-side customer matching & missing data completion ONLY after email verification!
      const matchResult = await matchOrCreateCustomerAfterEmailVerification(db, {
        ownerId: String(reqData.ownerId),
        salonId: String(reqData.salonId),
        fullName: String(reqData.customerFullName || `${reqData.firstName || ""} ${reqData.lastName || ""}`.trim()),
        email: String(reqData.customerEmail || ""),
        phone: String(reqData.customerPhone || ""),
      });

      const publicBaseUrl = deps.resolvePublicAppUrl(req);
      const salonNotifyEmail = await resolveSalonNotificationEmail(
        db,
        String(reqData.ownerId),
        config.notificationEmail
      );

      // BRANCH A: MANUAL SALON APPROVAL MODE
      if (config.confirmationMode === "manual_approval") {
        await reqDoc.ref.update({
          status: "pending_approval",
          customerId: matchResult.customerId,
          customerMatchStatus: matchResult.customerMatchStatus,
          homonymCandidateIds: matchResult.homonymCandidateIds,
          homonymResolved: matchResult.homonymCandidateIds.length === 0,
          emailVerifiedAt: nowIso,
          updatedAt: nowIso,
        });

        const customerMail = buildPendingApprovalCustomerEmail({
          salonName: String(salon.name || reqData.salonName || "Salone"),
          customerName: matchResult.customerName,
          serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
          staffName: String(reqData.staffName || ""),
          date: String(reqData.date || ""),
          time: String(reqData.time || ""),
        });

        await deps.sendEmailViaZoho({
          to: String(reqData.customerEmail),
          subject: customerMail.subject,
          html: customerMail.html,
          fromName: String(salon.name || "SforbiciaSmart"),
          ownerId: String(reqData.ownerId),
        }).catch(() => {});

        if (salonNotifyEmail) {
          const salonMail = buildSalonAlertEmail({
            salonName: String(salon.name || reqData.salonName || "Salone"),
            type: "needs_approval",
            customerName: matchResult.customerName,
            customerPhone: matchResult.customerPhone || String(reqData.customerPhone || ""),
            customerEmail: String(reqData.customerEmail || ""),
            serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
            staffName: String(reqData.staffName || ""),
            date: String(reqData.date || ""),
            time: String(reqData.time || ""),
            notes: String(reqData.notes || ""),
            hasHomonymAlert: matchResult.customerMatchStatus === "homonym_review",
            appUrl: `${publicBaseUrl}/?tab=online_bookings`,
          });
          await deps.sendEmailViaZoho({
            to: salonNotifyEmail,
            subject: salonMail.subject,
            html: salonMail.html,
            fromName: "SforbiciaSmart",
            ownerId: String(reqData.ownerId),
          }).catch(() => {});
        }

        return res.json({
          success: true,
          mode: "manual_approval",
          booking: {
            salonName: String(salon.name || reqData.salonName || ""),
            salonAddress: String(salon.address || ""),
            salonPhone: String(salon.phone || ""),
            date: reqData.date,
            time: reqData.time,
            serviceNames: reqData.serviceNames || [],
            staffName: reqData.staffName,
          },
        });
      }

      // BRANCH B: AUTOMATIC CONFIRMATION MODE (Atomic transaction)
      const rawCancelToken = generateSecureToken();
      const cancelTokenHash = sha256Hex(rawCancelToken);
      const startMin = parseTimeToMinutes(String(reqData.time || "")) ?? 0;
      const durMin = Math.max(10, Number(reqData.durationMinutes || config.slotDurationMinutes || 30));

      const confirmTx = await db.runTransaction(async (tx) => {
        const freshReqSnap = await tx.get(reqDoc.ref);
        const freshReq = freshReqSnap.data() || {};
        if (freshReq.status !== "pending_email") {
          return { statusMismatch: String(freshReq.status || "") };
        }

        const apptsSnap = await tx.get(
          db
            .collection("appointments")
            .where("salonId", "==", String(reqData.salonId))
            .where("date", "==", String(reqData.date))
        );

        const staffNorm = normalizeStaffName(String(reqData.staffName || ""));
        const hasApptConflict = apptsSnap.docs.some((d) => {
          const a = d.data() || {};
          if (a.status === "cancelled") return false;
          const aStart = parseTimeToMinutes(a.time);
          if (aStart === null) return false;
          const aEnd = aStart + Math.max(5, Number(a.duration || durMin));
          const overlaps = startMin < aEnd && aStart < startMin + durMin;
          if (!overlaps) return false;
          if (isWildcardStaffName(a.staffName)) return true;
          const assignedStaffParts = String(a.staffName || "")
            .split(",")
            .map((part) => normalizeStaffName(part))
            .filter(Boolean);
          return assignedStaffParts.includes(staffNorm);
        });

        if (hasApptConflict) {
          tx.update(reqDoc.ref, { status: "expired", updatedAt: nowIso });
          return { conflict: true as const };
        }

        const serviceIds: string[] = Array.isArray(reqData.serviceIds) ? reqData.serviceIds : [];
        const serviceNames: string[] = Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [];
        const apptRef = db.collection("appointments").doc();

        tx.set(apptRef, {
          ownerId: String(reqData.ownerId),
          salonId: String(reqData.salonId),
          customerId: matchResult.customerId,
          customerName: matchResult.customerName.slice(0, 128),
          customerPhone: (matchResult.customerPhone || String(reqData.customerPhone || "")).slice(0, 32),
          serviceId: String(serviceIds[0] || "online_service").slice(0, 128),
          serviceName: (serviceNames.join(" + ") || "Prenotazione Online").slice(0, 512),
          staffName: String(reqData.staffName || "").slice(0, 128),
          date: String(reqData.date),
          time: String(reqData.time),
          duration: durMin,
          price: Number(reqData.totalPrice || 0),
          status: "confirmed",
          notes: String(reqData.notes || "").slice(0, 1000),
          source: "online_booking",
          onlineBookingRequestId: reqDoc.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        tx.update(reqDoc.ref, {
          status: "confirmed",
          appointmentId: apptRef.id,
          cancelTokenHash,
          customerId: matchResult.customerId,
          customerMatchStatus: matchResult.customerMatchStatus,
          homonymCandidateIds: matchResult.homonymCandidateIds,
          homonymResolved: matchResult.homonymCandidateIds.length === 0,
          emailVerifiedAt: nowIso,
          updatedAt: nowIso,
        });

        return { conflict: false as const, appointmentId: apptRef.id };
      });

      if ("statusMismatch" in confirmTx) {
        return res.json({
          success: true,
          alreadyProcessed: true,
          mode: confirmTx.statusMismatch === "pending_approval" ? "manual_approval" : "auto",
          booking: {
            salonName: String(salon.name || reqData.salonName || ""),
            date: reqData.date,
            time: reqData.time,
            serviceNames: reqData.serviceNames || [],
            staffName: reqData.staffName,
          },
        });
      }

      if (confirmTx.conflict) {
        return res.status(409).json({
          success: false,
          code: "SLOT_CONFLICT",
          error: "Purtroppo questo orario è stato occupato in agenda prima della conferma. Scegli un altro slot.",
          slug: reqData.slug || "",
        });
      }

      const cancelUrl =
        Number(config.cancelDeadlineHours || 0) > 0
          ? `${publicBaseUrl}/prenota/annulla?token=${encodeURIComponent(rawCancelToken)}`
          : undefined;

      const confirmedMail = buildConfirmedCustomerEmail({
        salonName: String(salon.name || reqData.salonName || "Salone"),
        salonAddress: String(salon.address || ""),
        salonPhone: String(salon.phone || ""),
        customerName: matchResult.customerName,
        serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
        staffName: String(reqData.staffName || ""),
        date: String(reqData.date || ""),
        time: String(reqData.time || ""),
        cancelUrl,
        cancelDeadlineHours: Number(config.cancelDeadlineHours || 0),
      });

      await deps.sendEmailViaZoho({
        to: String(reqData.customerEmail),
        subject: confirmedMail.subject,
        html: confirmedMail.html,
        fromName: String(salon.name || "SforbiciaSmart"),
        ownerId: String(reqData.ownerId),
      }).catch(() => {});

      if (salonNotifyEmail) {
        const salonMail = buildSalonAlertEmail({
          salonName: String(salon.name || reqData.salonName || "Salone"),
          type: "new_confirmed",
          customerName: matchResult.customerName,
          customerPhone: matchResult.customerPhone || String(reqData.customerPhone || ""),
          customerEmail: String(reqData.customerEmail || ""),
          serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
          staffName: String(reqData.staffName || ""),
          date: String(reqData.date || ""),
          time: String(reqData.time || ""),
          notes: String(reqData.notes || ""),
          hasHomonymAlert: matchResult.customerMatchStatus === "homonym_review",
          appUrl: `${publicBaseUrl}/?tab=online_bookings`,
        });
        await deps.sendEmailViaZoho({
          to: salonNotifyEmail,
          subject: salonMail.subject,
          html: salonMail.html,
          fromName: "SforbiciaSmart",
          ownerId: String(reqData.ownerId),
        }).catch(() => {});
      }

      return res.json({
        success: true,
        mode: "auto",
        booking: {
          salonName: String(salon.name || reqData.salonName || ""),
          salonAddress: String(salon.address || ""),
          salonPhone: String(salon.phone || ""),
          date: reqData.date,
          time: reqData.time,
          serviceNames: reqData.serviceNames || [],
          staffName: reqData.staffName,
          cancelDeadlineHours: Number(config.cancelDeadlineHours || 0),
        },
      });
    } catch (err: any) {
      console.error("[OnlineBooking] POST confirm error:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: "Errore durante la conferma della prenotazione.",
      });
    }
  });

  // GET /api/public/booking/cancel-info?token=...
  router.get("/api/public/booking/cancel-info", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const rl = deps.checkRateLimit(`pub_booking_cancel_info:${clientIp}`, 25, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Troppe richieste." });
    }

    const rawToken = String(req.query.token || "").trim();
    if (!rawToken || rawToken.length < 20 || rawToken.length > 200) {
      return res.status(400).json({ success: false, error: "Link di disdetta non valido." });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tokenHash = sha256Hex(rawToken);
      const snap = await db
        .collection("online_booking_requests")
        .where("cancelTokenHash", "==", tokenHash)
        .limit(1)
        .get();

      if (snap.empty) {
        return res.status(404).json({
          success: false,
          error: "Prenotazione non trovata o link non valido.",
        });
      }

      const reqData = snap.docs[0].data() || {};
      const [configSnap, salonSnap, apptSnap] = await Promise.all([
        db.collection("online_booking_configs").doc(String(reqData.salonId)).get(),
        db.collection("salons").doc(String(reqData.salonId)).get(),
        reqData.appointmentId
          ? db.collection("appointments").doc(String(reqData.appointmentId)).get()
          : Promise.resolve(null),
      ]);

      const config = (configSnap.data() || {}) as Partial<OnlineBookingConfigDoc>;
      const salon = salonSnap.data() || {};
      const tz = isValidTimezone(config.timezone || "") ? String(config.timezone) : "Europe/Rome";
      const cancelDeadlineHours = Number(config.cancelDeadlineHours ?? 24);
      const apptUtcMs = localDateTimeToUtcMs(String(reqData.date), String(reqData.time), tz);
      const diffHours = (apptUtcMs - Date.now()) / (3600 * 1000);

      const apptCancelledInAgenda =
        Boolean(reqData.appointmentId) &&
        (!apptSnap || !apptSnap.exists || String(apptSnap.data()?.status || "") === "cancelled");

      const alreadyCancelled =
        reqData.status === "cancelled_by_customer" ||
        reqData.status === "rejected" ||
        apptCancelledInAgenda;
      const canCancel =
        !alreadyCancelled &&
        reqData.status === "confirmed" &&
        cancelDeadlineHours > 0 &&
        diffHours >= cancelDeadlineHours;

      return res.json({
        success: true,
        alreadyCancelled,
        canCancel,
        cancelDeadlineHours,
        booking: {
          salonName: String(salon.name || reqData.salonName || ""),
          salonPhone: String(salon.phone || ""),
          slug: String(reqData.slug || ""),
          date: reqData.date,
          time: reqData.time,
          serviceNames: reqData.serviceNames || [],
          staffName: reqData.staffName,
        },
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET cancel-info error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore nel caricamento della prenotazione." });
    }
  });

  // POST /api/public/booking/cancel
  router.post("/api/public/booking/cancel", async (req, res) => {
    const clientIp = deps.getClientIp(req);
    const rl = deps.checkRateLimit(`pub_booking_cancel:${clientIp}`, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Troppe richieste." });
    }

    const rawToken = String(req.body?.token || "").trim();
    if (!rawToken || rawToken.length < 20 || rawToken.length > 200) {
      return res.status(400).json({ success: false, error: "Link di disdetta non valido." });
    }

    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tokenHash = sha256Hex(rawToken);
      const snap = await db
        .collection("online_booking_requests")
        .where("cancelTokenHash", "==", tokenHash)
        .limit(1)
        .get();

      if (snap.empty) {
        return res.status(404).json({ success: false, error: "Prenotazione non trovata." });
      }

      const reqDoc = snap.docs[0];
      const reqData = reqDoc.data() || {};

      if (reqData.status === "cancelled_by_customer") {
        return res.json({ success: true, alreadyCancelled: true });
      }
      if (reqData.status !== "confirmed") {
        return res.status(409).json({
          success: false,
          error: "Questa prenotazione non può essere annullata.",
        });
      }

      if (reqData.appointmentId) {
        const linkedApptSnap = await db.collection("appointments").doc(String(reqData.appointmentId)).get();
        if (!linkedApptSnap.exists || String(linkedApptSnap.data()?.status || "") === "cancelled") {
          const syncNow = new Date().toISOString();
          await reqDoc.ref
            .update({ status: "cancelled_by_customer", cancelledAt: syncNow, updatedAt: syncNow })
            .catch(() => {});
          return res.json({ success: true, alreadyCancelled: true });
        }
      }

      const [configSnap, salonSnap] = await Promise.all([
        db.collection("online_booking_configs").doc(String(reqData.salonId)).get(),
        db.collection("salons").doc(String(reqData.salonId)).get(),
      ]);
      const config = (configSnap.data() || {}) as Partial<OnlineBookingConfigDoc>;
      const salon = salonSnap.data() || {};
      const tz = isValidTimezone(config.timezone || "") ? String(config.timezone) : "Europe/Rome";
      const cancelDeadlineHours = Number(config.cancelDeadlineHours ?? 24);
      const apptUtcMs = localDateTimeToUtcMs(String(reqData.date), String(reqData.time), tz);
      const diffHours = (apptUtcMs - Date.now()) / (3600 * 1000);

      if (cancelDeadlineHours <= 0 || diffHours < cancelDeadlineHours) {
        return res.status(400).json({
          success: false,
          error:
            cancelDeadlineHours <= 0
              ? "La disdetta online non è abilitata per questo salone. Contatta direttamente il salone."
              : `Il limite per annullare online (${cancelDeadlineHours} ore prima) è scaduto. Contatta telefonicamente il salone.`,
        });
      }

      const nowIso = new Date().toISOString();
      const batch = db.batch();
      batch.update(reqDoc.ref, {
        status: "cancelled_by_customer",
        cancelledAt: nowIso,
        updatedAt: nowIso,
      });
      if (reqData.appointmentId) {
        const apptRef = db.collection("appointments").doc(String(reqData.appointmentId));
        const apptSnap = await apptRef.get();
        if (apptSnap.exists) {
          batch.update(apptRef, {
            status: "cancelled",
            updatedAt: nowIso,
          });
        }
      }
      await batch.commit();

      const publicBaseUrl = deps.resolvePublicAppUrl(req);
      const salonNotifyEmail = await resolveSalonNotificationEmail(
        db,
        String(reqData.ownerId),
        config.notificationEmail
      );
      if (salonNotifyEmail) {
        const alertMail = buildSalonAlertEmail({
          salonName: String(salon.name || reqData.salonName || "Salone"),
          type: "cancelled_by_customer",
          customerName: String(reqData.customerFullName || ""),
          customerPhone: String(reqData.customerPhone || ""),
          customerEmail: String(reqData.customerEmail || ""),
          serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
          staffName: String(reqData.staffName || ""),
          date: String(reqData.date || ""),
          time: String(reqData.time || ""),
          appUrl: `${publicBaseUrl}/?tab=online_bookings`,
        });
        await deps.sendEmailViaZoho({
          to: salonNotifyEmail,
          subject: alertMail.subject,
          html: alertMail.html,
          fromName: "SforbiciaSmart",
          ownerId: String(reqData.ownerId),
        }).catch(() => {});
      }

      return res.json({ success: true });
    } catch (err: any) {
      console.error("[OnlineBooking] POST cancel error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore durante la disdetta." });
    }
  });

  // =========================================================================
  // 2. AUTHENTICATED OWNER & RECEPTIONIST ROUTES (Pro+ plan; Operator blocked)
  // =========================================================================

  const authorizeStaffPro = async (req: express.Request, res: express.Response) => {
    const authUid = (req as any).authUser?.uid;
    const authEmail = (req as any).authUser?.email;
    if (!authUid) {
      res.status(401).json({ success: false, error: "Autenticazione richiesta." });
      return null;
    }
    const tenant = await deps.resolveTenantAccess(authUid, authEmail);
    if (tenant.role === "operator") {
      res.status(403).json({
        success: false,
        error: "Gli account Operatore non possono gestire le prenotazioni online.",
      });
      return null;
    }
    if (!isProOrHigherPlanServer(tenant.plan)) {
      res.status(403).json({
        success: false,
        code: "PRO_REQUIRED",
        error: "Le Prenotazioni Online sono disponibili dai piani Pro ed Elite AI.",
      });
      return null;
    }
    return tenant;
  };

  const isSalonAllowedForTenant = (
    tenant: { role: "owner" | "receptionist" | "operator"; allowedSalonIds?: string[] | null },
    salonId: string
  ): boolean => {
    if (tenant.role === "owner" || tenant.allowedSalonIds == null) return true;
    return tenant.allowedSalonIds.includes(salonId);
  };

  // GET /api/online-booking/summary — lightweight counters for Dashboard & Navigation badges
  router.get("/api/online-booking/summary", deps.requireFirebaseAuth, async (req, res) => {
    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tenant = await authorizeStaffPro(req, res);
      if (!tenant) return;

      const snap = await db
        .collection("online_booking_requests")
        .where("ownerId", "==", tenant.ownerId)
        .get();

      let pendingApprovalCount = 0;
      let unresolvedHomonymCount = 0;

      for (const docSnap of snap.docs) {
        const d = docSnap.data() || {};
        const sid = String(d.salonId || "");
        if (!isSalonAllowedForTenant(tenant, sid)) continue;

        const st = String(d.status || "");
        if (st === "pending_approval") {
          pendingApprovalCount += 1;
        }
        if (
          d.customerMatchStatus === "homonym_review" &&
          !d.homonymResolved &&
          Array.isArray(d.homonymCandidateIds) &&
          d.homonymCandidateIds.length > 0 &&
          (st === "pending_approval" || st === "confirmed")
        ) {
          unresolvedHomonymCount += 1;
        }
      }

      return res.json({
        success: true,
        pendingApprovalCount,
        unresolvedHomonymCount,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET summary error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore nel caricamento del riepilogo." });
    }
  });

  // GET /api/online-booking/config/:salonId
  router.get("/api/online-booking/config/:salonId", deps.requireFirebaseAuth, async (req, res) => {
    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tenant = await authorizeStaffPro(req, res);
      if (!tenant) return;

      const salonId = String(req.params.salonId || "").trim();
      if (!isSalonAllowedForTenant(tenant, salonId)) {
        return res.status(403).json({ success: false, error: "Non sei abilitato a gestire questa sede." });
      }
      const salonSnap = await db.collection("salons").doc(salonId).get();
      if (!salonSnap.exists || String(salonSnap.data()?.ownerId || "") !== tenant.ownerId) {
        return res.status(404).json({ success: false, error: "Salone non trovato." });
      }

      const salonName = String(salonSnap.data()?.name || "Salone");
      const configSnap = await db.collection("online_booking_configs").doc(salonId).get();
      const config: OnlineBookingConfigDoc = configSnap.exists
        ? (configSnap.data() as OnlineBookingConfigDoc)
        : buildDefaultOnlineBookingConfig(salonId, tenant.ownerId, salonName);

      // Load all candidate staff for this salon (ignoring enabledStaffNames filter so UI can toggle them)
      const allStaff = await getEligibleStaffForSalon(
        db,
        tenant.ownerId,
        salonId,
        { ...config, enabledStaffNames: [] },
        salonName
      );

      return res.json({
        success: true,
        config,
        isSaved: configSnap.exists,
        availableStaff: allStaff,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET config error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore nel caricamento della configurazione." });
    }
  });

  // PUT /api/online-booking/config/:salonId
  router.put("/api/online-booking/config/:salonId", deps.requireFirebaseAuth, async (req, res) => {
    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tenant = await authorizeStaffPro(req, res);
      if (!tenant) return;

      const salonId = String(req.params.salonId || "").trim();
      if (!isSalonAllowedForTenant(tenant, salonId)) {
        return res.status(403).json({ success: false, error: "Non sei abilitato a configurare questa sede." });
      }
      const salonSnap = await db.collection("salons").doc(salonId).get();
      if (!salonSnap.exists || String(salonSnap.data()?.ownerId || "") !== tenant.ownerId) {
        return res.status(404).json({ success: false, error: "Salone non trovato." });
      }

      const parsed = saveConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Dati di configurazione non validi.",
        });
      }

      const data = parsed.data;
      const cleanSlug = slugifyText(data.slug);
      if (!isValidSlug(cleanSlug)) {
        return res.status(400).json({
          success: false,
          error: "Il link personalizzato deve contenere almeno 3 caratteri (solo lettere minuscole, numeri e trattini) e non può usare parole riservate.",
        });
      }

      if (!isValidTimezone(data.timezone)) {
        return res.status(400).json({ success: false, error: "Fuso orario non valido." });
      }

      // Validate weekly hour ranges
      for (const dk of DAY_KEYS) {
        const dayCfg = data.weeklyHours[dk];
        if (!dayCfg.enabled) continue;
        if (dayCfg.ranges.length === 0) {
          return res.status(400).json({
            success: false,
            error: "Ogni giorno aperto deve avere almeno una fascia oraria valida.",
          });
        }
        for (const r of dayCfg.ranges) {
          const s = parseTimeToMinutes(r.start);
          const e = parseTimeToMinutes(r.end);
          if (s === null || e === null || e <= s) {
            return res.status(400).json({
              success: false,
              error: "Controlla gli orari di apertura: l'orario di fine deve essere successivo a quello di inizio.",
            });
          }
        }
      }

      // Validate optional notification email
      const cleanNotifyEmail = data.notificationEmail.trim().toLowerCase();
      if (cleanNotifyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNotifyEmail)) {
        return res.status(400).json({ success: false, error: "Email di notifica non valida." });
      }

      // Validate optional privacy URL
      const cleanPrivacyUrl = data.privacyPolicyUrl.trim()
        ? sanitizePublicUrl(data.privacyPolicyUrl)
        : "";
      if (data.privacyPolicyUrl.trim() && !cleanPrivacyUrl) {
        return res.status(400).json({
          success: false,
          error: "Il link all'informativa privacy deve iniziare con https://",
        });
      }

      // Enforce global slug uniqueness across all salons
      const slugConflictSnap = await db
        .collection("online_booking_configs")
        .where("slug", "==", cleanSlug)
        .limit(2)
        .get();

      const conflictingDoc = slugConflictSnap.docs.find((d) => d.id !== salonId);
      if (conflictingDoc) {
        return res.status(409).json({
          success: false,
          error: "Questo link personalizzato è già in uso da un altro salone. Scegli un altro nome (es. aggiungendo la città).",
        });
      }

      const existingSnap = await db.collection("online_booking_configs").doc(salonId).get();
      const nowIso = new Date().toISOString();

      const docToSave: OnlineBookingConfigDoc = {
        salonId,
        ownerId: tenant.ownerId,
        enabled: data.enabled,
        slug: cleanSlug,
        timezone: data.timezone,
        slotDurationMinutes: data.slotDurationMinutes,
        bufferMinutes: data.bufferMinutes,
        minAdvanceHours: data.minAdvanceHours,
        maxAdvanceDays: data.maxAdvanceDays,
        cancelDeadlineHours: data.cancelDeadlineHours,
        confirmationMode: data.confirmationMode,
        holdDurationMinutes: data.holdDurationMinutes || 15,
        maxServicesPerBooking: data.maxServicesPerBooking,
        allowAnyStaff: data.allowAnyStaff,
        showPrices: data.showPrices,
        weeklyHours: data.weeklyHours as Record<OnlineBookingDayKey, { enabled: boolean; ranges: { start: string; end: string }[] }>,
        closedDates: Array.from(new Set(data.closedDates.filter(isValidDateStr))).sort(),
        enabledServiceIds: Array.from(new Set(data.enabledServiceIds)),
        enabledStaffNames: Array.from(new Set(data.enabledStaffNames)),
        staffDaysOff: data.staffDaysOff || {},
        welcomeMessage: data.welcomeMessage.trim(),
        privacyPolicyUrl: cleanPrivacyUrl,
        notificationEmail: cleanNotifyEmail,
        createdAt: existingSnap.exists
          ? String(existingSnap.data()?.createdAt || nowIso)
          : nowIso,
        updatedAt: nowIso,
      };

      await db.collection("online_booking_configs").doc(salonId).set(docToSave);

      return res.json({
        success: true,
        config: docToSave,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] PUT config error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore nel salvataggio della configurazione." });
    }
  });

  // DELETE /api/online-booking/config/:salonId (strict owner cleanup when deleting a salon)
  router.delete("/api/online-booking/config/:salonId", deps.requireFirebaseAuth, async (req, res) => {
    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const authUid = (req as any).authUser?.uid;
      const authEmail = (req as any).authUser?.email;
      const tenant = await deps.resolveTenantAccess(authUid, authEmail);
      if (tenant.role !== "owner") {
        return res.status(403).json({ success: false, error: "Operazione riservata al Titolare." });
      }

      const salonId = String(req.params.salonId || "").trim();
      const configRef = db.collection("online_booking_configs").doc(salonId);
      const configSnap = await configRef.get();
      if (configSnap.exists && String(configSnap.data()?.ownerId || "") === tenant.ownerId) {
        await configRef.delete();
      }

      const reqsSnap = await db
        .collection("online_booking_requests")
        .where("ownerId", "==", tenant.ownerId)
        .where("salonId", "==", salonId)
        .get();
      if (!reqsSnap.empty) {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < reqsSnap.docs.length; i += CHUNK_SIZE) {
          const batch = db.batch();
          reqsSnap.docs.slice(i, i + CHUNK_SIZE).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }

      return res.json({ success: true });
    } catch (err: any) {
      console.error("[OnlineBooking] DELETE config cleanup error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore pulizia configurazione prenotazioni online." });
    }
  });

  // GET /api/online-booking/requests?salonId=...
  router.get("/api/online-booking/requests", deps.requireFirebaseAuth, async (req, res) => {
    const db = ensureAdminReady(res);
    if (!db) return;

    try {
      const tenant = await authorizeStaffPro(req, res);
      if (!tenant) return;

      const salonIdFilter = String(req.query.salonId || "").trim();
      if (salonIdFilter && !isSalonAllowedForTenant(tenant, salonIdFilter)) {
        return res.status(403).json({ success: false, error: "Non sei abilitato a visualizzare questa sede." });
      }
      const snap = await db
        .collection("online_booking_requests")
        .where("ownerId", "==", tenant.ownerId)
        .get();

      const nowIso = new Date().toISOString();
      const staleHoldRefs: FirebaseFirestore.DocumentReference[] = [];
      const rawItems: Array<{ id: string; data: Record<string, any> }> = [];

      for (const docSnap of snap.docs) {
        const d = docSnap.data() || {};
        const docSalonId = String(d.salonId || "");
        if (!isSalonAllowedForTenant(tenant, docSalonId)) continue;
        if (salonIdFilter && docSalonId !== salonIdFilter) continue;

        if (d.status === "pending_email" && d.holdExpiresAt && String(d.holdExpiresAt) < nowIso) {
          d.status = "expired";
          staleHoldRefs.push(docSnap.ref);
        }
        rawItems.push({ id: docSnap.id, data: d });
      }

      // Lazy-expire stale holds in background batch
      if (staleHoldRefs.length > 0) {
        const batch = db.batch();
        staleHoldRefs.slice(0, 100).forEach((ref) =>
          batch.update(ref, { status: "expired", updatedAt: nowIso })
        );
        batch.commit().catch(() => {});
      }

      rawItems.sort((a, b) => String(b.data.createdAt || "").localeCompare(String(a.data.createdAt || "")));
      const sliced = rawItems.slice(0, 150);

      // Hydrate unresolved homonym candidate details safely
      const candidateIdsNeeded = new Set<string>();
      for (const item of sliced) {
        if (
          item.data.customerMatchStatus === "homonym_review" &&
          !item.data.homonymResolved &&
          Array.isArray(item.data.homonymCandidateIds)
        ) {
          item.data.homonymCandidateIds.forEach((cid: string) => candidateIdsNeeded.add(String(cid)));
        }
      }

      const candidateMap = new Map<string, { id: string; name: string; phone: string; email?: string }>();
      if (candidateIdsNeeded.size > 0) {
        const custDocs = await Promise.all(
          Array.from(candidateIdsNeeded)
            .slice(0, 40)
            .map((cid) => db.collection("customers").doc(cid).get().catch(() => null))
        );
        for (const cSnap of custDocs) {
          if (!cSnap || !cSnap.exists) continue;
          const cd = cSnap.data() || {};
          if (String(cd.ownerId || "") !== tenant.ownerId) continue;
          candidateMap.set(cSnap.id, {
            id: cSnap.id,
            name: String(cd.name || ""),
            phone: String(cd.phone || ""),
            email: String(cd.email || ""),
          });
        }
      }

      const requests = sliced.map((item) => sanitizeRequestForStaff(item.id, item.data, candidateMap));
      const pendingApprovalCount = requests.filter((r) => r.status === "pending_approval").length;
      const unresolvedHomonymCount = requests.filter(
        (r) =>
          r.customerMatchStatus === "homonym_review" &&
          !r.homonymResolved &&
          r.homonymCandidates.length > 0 &&
          (r.status === "pending_approval" || r.status === "confirmed")
      ).length;

      return res.json({
        success: true,
        requests,
        pendingApprovalCount,
        unresolvedHomonymCount,
      });
    } catch (err: any) {
      console.error("[OnlineBooking] GET requests error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Errore nel caricamento delle prenotazioni online." });
    }
  });

  // POST /api/online-booking/requests/:requestId/approve
  router.post(
    "/api/online-booking/requests/:requestId/approve",
    deps.requireFirebaseAuth,
    async (req, res) => {
      const db = ensureAdminReady(res);
      if (!db) return;

      try {
        const tenant = await authorizeStaffPro(req, res);
        if (!tenant) return;

        const parsed = approveRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({ success: false, error: "Parametri di approvazione non validi." });
        }

        const requestId = String(req.params.requestId || "").trim();
        const reqRef = db.collection("online_booking_requests").doc(requestId);
        const reqSnap = await reqRef.get();
        if (!reqSnap.exists) {
          return res.status(404).json({ success: false, error: "Richiesta non trovata." });
        }
        const reqData = reqSnap.data() || {};
        if (
          String(reqData.ownerId || "") !== tenant.ownerId ||
          !isSalonAllowedForTenant(tenant, String(reqData.salonId || ""))
        ) {
          return res.status(403).json({ success: false, error: "Accesso negato." });
        }
        if (reqData.status !== "pending_approval") {
          return res.status(409).json({
            success: false,
            error: "Questa richiesta è già stata elaborata.",
          });
        }

        const [configSnap, salonSnap] = await Promise.all([
          db.collection("online_booking_configs").doc(String(reqData.salonId)).get(),
          db.collection("salons").doc(String(reqData.salonId)).get(),
        ]);
        const salon = salonSnap.data() || {};
        const config: OnlineBookingConfigDoc = configSnap.exists
          ? (configSnap.data() as OnlineBookingConfigDoc)
          : buildDefaultOnlineBookingConfig(
              String(reqData.salonId),
              tenant.ownerId,
              String(salon.name || "Salone")
            );

        const baseSlot = Math.max(
          10,
          Number(config.slotDurationMinutes || reqData.baseSlotDurationMinutes || 30)
        );
        const slotMultiplier = parsed.data.slotMultiplier || 1;
        const finalDuration = baseSlot * slotMultiplier;
        const targetDate = parsed.data.date || String(reqData.date);
        const targetTime = parsed.data.time || String(reqData.time);
        const targetStaff = (parsed.data.staffName || String(reqData.staffName || "")).trim();

        const startMin = parseTimeToMinutes(targetTime);
        if (!isValidDateStr(targetDate) || startMin === null) {
          return res.status(400).json({ success: false, error: "Data o orario non validi." });
        }
        const endMin = startMin + finalDuration;

        // Check salon opening hours bounds if slot was extended
        if (!parsed.data.allowOutsideHours && !isIntervalWithinSalonHours(config, targetDate, startMin, endMin)) {
          return res.status(409).json({
            success: false,
            outsideHours: true,
            error: `La durata scelta (${finalDuration} min, fino alle ${formatMinutesToTime(
              endMin
            )}) supera la fascia di apertura configurata per questo giorno. Conferma se vuoi comunque approvarla fuori orario oppure scegli un altro orario.`,
          });
        }

        // Load eligible staff for alternative suggestions in case of conflict
        const eligibleStaff = await getEligibleStaffForSalon(
          db,
          tenant.ownerId,
          String(reqData.salonId),
          config,
          String(salon.name || "")
        );
        const workingStaff = getWorkingStaffForDay(eligibleStaff, config, getDayKeyForDate(targetDate));

        const rawCancelToken = generateSecureToken();
        const cancelTokenHash = sha256Hex(rawCancelToken);
        const nowIso = new Date().toISOString();
        const approverUid = String((req as any).authUser?.uid || "");

        // Atomic Firestore transaction enforcing zero overlap across the ENTIRE extended [startMin, endMin) interval!
        const txResult = await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(reqRef);
          if (!freshSnap.exists || freshSnap.data()?.status !== "pending_approval") {
            return { alreadyProcessed: true as const };
          }

          const [apptsSnap, reqsSnap] = await Promise.all([
            tx.get(
              db
                .collection("appointments")
                .where("salonId", "==", String(reqData.salonId))
                .where("date", "==", targetDate)
            ),
            tx.get(
              db
                .collection("online_booking_requests")
                .where("salonId", "==", String(reqData.salonId))
                .where("date", "==", targetDate)
            ),
          ]);

          const busyIntervals: Array<{
            staffName: string;
            startMin: number;
            endMin: number;
            sourceId: string;
            kind: "appointment" | "hold" | "pending_approval";
          }> = [];

          for (const d of apptsSnap.docs) {
            const a = d.data() || {};
            if (a.status === "cancelled") continue;
            const sMin = parseTimeToMinutes(a.time);
            if (sMin === null) continue;
            const dur = Math.max(5, Number(a.duration || baseSlot));
            busyIntervals.push({
              staffName: String(a.staffName || "").trim(),
              startMin: sMin,
              endMin: sMin + dur,
              sourceId: d.id,
              kind: "appointment",
            });
          }

          for (const d of reqsSnap.docs) {
            if (d.id === requestId) continue;
            const r = d.data() || {};
            const st = String(r.status || "");
            const isHold = st === "pending_email" && String(r.holdExpiresAt || "") > nowIso;
            const isPending = st === "pending_approval";
            if (!isHold && !isPending) continue;
            const sMin = parseTimeToMinutes(r.time);
            if (sMin === null) continue;
            const dur = Math.max(5, Number(r.durationMinutes || baseSlot));
            busyIntervals.push({
              staffName: String(r.staffName || "").trim(),
              startMin: sMin,
              endMin: sMin + dur,
              sourceId: d.id,
              kind: isPending ? "pending_approval" : "hold",
            });
          }

          // Check target staff specifically (ensure targetStaff is included in check pool even if off-roster)
          const staffCheckPool = workingStaff.some(
            (s) => normalizeStaffName(s) === normalizeStaffName(targetStaff)
          )
            ? workingStaff
            : [targetStaff, ...workingStaff];

          const freeStaff = getFreeStaffForInterval(staffCheckPool, busyIntervals, startMin, endMin);
          const isTargetFree = freeStaff.some(
            (s) => normalizeStaffName(s) === normalizeStaffName(targetStaff)
          );

          if (!isTargetFree) {
            const alternativeStaff = freeStaff.filter(
              (s) => normalizeStaffName(s) !== normalizeStaffName(targetStaff)
            );
            return { conflict: true as const, alternativeStaff };
          }

          const serviceIds: string[] = Array.isArray(reqData.serviceIds) ? reqData.serviceIds : [];
          const serviceNames: string[] = Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [];
          const apptRef = db.collection("appointments").doc();

          tx.set(apptRef, {
            ownerId: tenant.ownerId,
            salonId: String(reqData.salonId),
            customerId: String(reqData.customerId || ""),
            customerName: String(reqData.customerFullName || "").slice(0, 128),
            customerPhone: String(reqData.customerPhone || "").slice(0, 32),
            serviceId: String(serviceIds[0] || "online_service").slice(0, 128),
            serviceName: (serviceNames.join(" + ") || "Prenotazione Online").slice(0, 512),
            staffName: targetStaff.slice(0, 128),
            date: targetDate,
            time: formatMinutesToTime(startMin),
            duration: finalDuration,
            price: Number(reqData.totalPrice || 0),
            status: "confirmed",
            notes: String(reqData.notes || "").slice(0, 1000),
            source: "online_booking",
            onlineBookingRequestId: requestId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });

          tx.update(reqRef, {
            status: "confirmed",
            appointmentId: apptRef.id,
            cancelTokenHash,
            staffName: targetStaff,
            date: targetDate,
            time: formatMinutesToTime(startMin),
            durationMinutes: finalDuration,
            approvedBy: approverUid,
            approvedAt: nowIso,
            updatedAt: nowIso,
          });

          return { conflict: false as const, appointmentId: apptRef.id };
        });

        if ("alreadyProcessed" in txResult) {
          return res.status(409).json({ success: false, error: "Richiesta già elaborata." });
        }

        if (txResult.conflict) {
          const altMsg =
            txResult.alternativeStaff.length > 0
              ? ` Operatori liberi per tutta la fascia ${formatMinutesToTime(startMin)}–${formatMinutesToTime(
                  endMin
                )}: ${txResult.alternativeStaff.join(", ")}.`
              : " Nessun altro operatore è libero per tutta questa durata in questo orario.";
          return res.status(409).json({
            success: false,
            conflict: true,
            alternativeStaff: txResult.alternativeStaff,
            error: `${targetStaff} ha già un altro appuntamento o richiesta attiva tra le ${formatMinutesToTime(
              startMin
            )} e le ${formatMinutesToTime(endMin)}.${altMsg}`,
          });
        }

        // Send definitive confirmation email to customer
        const publicBaseUrl = deps.resolvePublicAppUrl(req);
        const cancelUrl =
          Number(config.cancelDeadlineHours || 0) > 0
            ? `${publicBaseUrl}/prenota/annulla?token=${encodeURIComponent(rawCancelToken)}`
            : undefined;

        const confirmedMail = buildConfirmedCustomerEmail({
          salonName: String(salon.name || reqData.salonName || "Salone"),
          salonAddress: String(salon.address || ""),
          salonPhone: String(salon.phone || ""),
          customerName: String(reqData.customerFullName || ""),
          serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
          staffName: targetStaff,
          date: targetDate,
          time: formatMinutesToTime(startMin),
          cancelUrl,
          cancelDeadlineHours: Number(config.cancelDeadlineHours || 0),
        });

        await deps.sendEmailViaZoho({
          to: String(reqData.customerEmail),
          subject: confirmedMail.subject,
          html: confirmedMail.html,
          fromName: String(salon.name || "SforbiciaSmart"),
          ownerId: tenant.ownerId,
        }).catch(() => {});

        return res.json({
          success: true,
          appointmentId: txResult.appointmentId,
          durationMinutes: finalDuration,
          staffName: targetStaff,
        });
      } catch (err: any) {
        console.error("[OnlineBooking] POST approve error:", err?.message || err);
        return res.status(500).json({ success: false, error: "Errore durante l'approvazione." });
      }
    }
  );

  // POST /api/online-booking/requests/:requestId/reject
  router.post(
    "/api/online-booking/requests/:requestId/reject",
    deps.requireFirebaseAuth,
    async (req, res) => {
      const db = ensureAdminReady(res);
      if (!db) return;

      try {
        const tenant = await authorizeStaffPro(req, res);
        if (!tenant) return;

        const parsed = rejectRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({ success: false, error: "Motivo non valido." });
        }

        const requestId = String(req.params.requestId || "").trim();
        const reqRef = db.collection("online_booking_requests").doc(requestId);
        const reqSnap = await reqRef.get();
        if (!reqSnap.exists) {
          return res.status(404).json({ success: false, error: "Richiesta non trovata." });
        }
        const reqData = reqSnap.data() || {};
        if (
          String(reqData.ownerId || "") !== tenant.ownerId ||
          !isSalonAllowedForTenant(tenant, String(reqData.salonId || ""))
        ) {
          return res.status(403).json({ success: false, error: "Accesso negato." });
        }
        if (reqData.status !== "pending_approval") {
          return res.status(409).json({ success: false, error: "Questa richiesta è già stata elaborata." });
        }

        const nowIso = new Date().toISOString();
        await reqRef.update({
          status: "rejected",
          rejectionReason: parsed.data.reason,
          updatedAt: nowIso,
        });

        const salonSnap = await db.collection("salons").doc(String(reqData.salonId)).get();
        const salon = salonSnap.data() || {};
        const publicBaseUrl = deps.resolvePublicAppUrl(req);
        const rebookUrl = reqData.slug ? `${publicBaseUrl}/prenota/${encodeURIComponent(reqData.slug)}` : undefined;

        const mail = buildRejectedCustomerEmail({
          salonName: String(salon.name || reqData.salonName || "Salone"),
          salonPhone: String(salon.phone || ""),
          customerName: String(reqData.customerFullName || ""),
          serviceNames: Array.isArray(reqData.serviceNames) ? reqData.serviceNames : [],
          date: String(reqData.date || ""),
          time: String(reqData.time || ""),
          reason: parsed.data.reason,
          rebookUrl,
        });

        await deps.sendEmailViaZoho({
          to: String(reqData.customerEmail),
          subject: mail.subject,
          html: mail.html,
          fromName: String(salon.name || "SforbiciaSmart"),
          ownerId: tenant.ownerId,
        }).catch(() => {});

        return res.json({ success: true });
      } catch (err: any) {
        console.error("[OnlineBooking] POST reject error:", err?.message || err);
        return res.status(500).json({ success: false, error: "Errore durante il rifiuto della richiesta." });
      }
    }
  );

  // POST /api/online-booking/requests/:requestId/homonym — 1-click safe merge or keep separate
  router.post(
    "/api/online-booking/requests/:requestId/homonym",
    deps.requireFirebaseAuth,
    async (req, res) => {
      const db = ensureAdminReady(res);
      if (!db) return;

      try {
        const tenant = await authorizeStaffPro(req, res);
        if (!tenant) return;

        const parsed = homonymActionSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({ success: false, error: "Azione non valida." });
        }

        const requestId = String(req.params.requestId || "").trim();
        const reqRef = db.collection("online_booking_requests").doc(requestId);
        const reqSnap = await reqRef.get();
        if (!reqSnap.exists) {
          return res.status(404).json({ success: false, error: "Richiesta non trovata." });
        }
        const reqData = reqSnap.data() || {};
        if (
          String(reqData.ownerId || "") !== tenant.ownerId ||
          !isSalonAllowedForTenant(tenant, String(reqData.salonId || ""))
        ) {
          return res.status(403).json({ success: false, error: "Accesso negato." });
        }

        const nowIso = new Date().toISOString();

        if (parsed.data.action === "dismiss") {
          await reqRef.update({ homonymResolved: true, updatedAt: nowIso });
          return res.json({ success: true });
        }

        const targetCustomerId = parsed.data.targetCustomerId;
        if (!targetCustomerId) {
          return res.status(400).json({ success: false, error: "Seleziona il cliente a cui unire la scheda." });
        }

        const targetRef = db.collection("customers").doc(targetCustomerId);
        const targetSnap = await targetRef.get();
        if (!targetSnap.exists || String(targetSnap.data()?.ownerId || "") !== tenant.ownerId) {
          return res.status(404).json({ success: false, error: "Cliente di destinazione non trovato." });
        }

        const targetData = targetSnap.data() || {};
        const tempCustomerId = String(reqData.customerId || "");
        const incomingEmail = String(reqData.customerEmail || "").trim().toLowerCase();
        const incomingPhone = String(reqData.customerPhone || "").trim();

        const targetPatch: Record<string, any> = {};
        if (!String(targetData.email || "").trim() && incomingEmail) {
          targetPatch.email = incomingEmail;
        }
        if (!String(targetData.phone || "").trim() && incomingPhone) {
          targetPatch.phone = incomingPhone;
        }
        if (Object.keys(targetPatch).length > 0) {
          targetPatch.updatedAt = nowIso;
          await targetRef.update(targetPatch);
        }

        const finalName = String(targetData.name || reqData.customerFullName || "");
        const finalPhone = String(targetData.phone || incomingPhone || "");

        // Re-link appointment if already created
        if (reqData.appointmentId) {
          const apptRef = db.collection("appointments").doc(String(reqData.appointmentId));
          const apptSnap = await apptRef.get();
          if (apptSnap.exists && String(apptSnap.data()?.ownerId || "") === tenant.ownerId) {
            await apptRef.update({
              customerId: targetCustomerId,
              customerName: finalName.slice(0, 128),
              customerPhone: finalPhone.slice(0, 32),
              updatedAt: nowIso,
            });
          }
        }

        await reqRef.update({
          customerId: targetCustomerId,
          customerMatchStatus: "matched_name_enriched",
          homonymResolved: true,
          updatedAt: nowIso,
        });

        // Safely delete the temporary customer record ONLY if distinct and unused by any other record
        if (tempCustomerId && tempCustomerId !== targetCustomerId) {
          const [otherAppts, otherSales, otherSheets] = await Promise.all([
            db.collection("appointments").where("ownerId", "==", tenant.ownerId).where("customerId", "==", tempCustomerId).limit(1).get(),
            db.collection("product_sales").where("ownerId", "==", tenant.ownerId).where("customerId", "==", tempCustomerId).limit(1).get(),
            db.collection("technical_sheets").where("ownerId", "==", tenant.ownerId).where("customerId", "==", tempCustomerId).limit(1).get(),
          ]);
          if (otherAppts.empty && otherSales.empty && otherSheets.empty) {
            await db.collection("customers").doc(tempCustomerId).delete().catch(() => {});
          }
        }

        return res.json({ success: true, mergedCustomerId: targetCustomerId });
      } catch (err: any) {
        console.error("[OnlineBooking] POST homonym error:", err?.message || err);
        return res.status(500).json({ success: false, error: "Errore durante l'unione del cliente." });
      }
    }
  );

  return router;
}
