import crypto from "crypto";
import { Firestore } from "firebase-admin/firestore";

export type OnlineBookingDayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface OnlineBookingTimeRange {
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface OnlineBookingDaySchedule {
  enabled: boolean;
  ranges: OnlineBookingTimeRange[];
}

export interface OnlineBookingConfigDoc {
  salonId: string;
  ownerId: string;
  enabled: boolean;
  slug: string;
  timezone: string;
  slotDurationMinutes: number;
  bufferMinutes: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
  cancelDeadlineHours: number;
  confirmationMode: "auto" | "manual_approval";
  holdDurationMinutes: number;
  maxServicesPerBooking: number;
  allowAnyStaff: boolean;
  showPrices: boolean;
  weeklyHours: Record<OnlineBookingDayKey, OnlineBookingDaySchedule>;
  closedDates: string[];
  enabledServiceIds: string[];
  enabledStaffNames: string[];
  staffDaysOff: Record<string, OnlineBookingDayKey[]>;
  welcomeMessage?: string;
  privacyPolicyUrl?: string;
  notificationEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export const DAY_KEYS: OnlineBookingDayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const RESERVED_SLUGS = new Set([
  "conferma",
  "annulla",
  "api",
  "admin",
  "login",
  "register",
  "guide",
  "privacy",
  "termini",
  "cookie",
  "dpa",
  "contatti",
  "prenota",
  "auth",
]);

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function generateSecureToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizePublicUrl(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().slice(0, 300);
    }
  } catch {
    return "";
  }
  return "";
}

export function slugifyText(input: string, fallbackSuffix = ""): string {
  const base = String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const candidate = base.length >= 3 ? base : `salone-${fallbackSuffix || "online"}`;
  return candidate.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
}

export function isValidSlug(slug: string): boolean {
  if (!slug || slug.length < 3 || slug.length > 64) return false;
  if (!/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(slug)) return false;
  if (RESERVED_SLUGS.has(slug)) return false;
  return true;
}

export function isValidTimezone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("it-IT", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function defaultWeeklyHours(): Record<OnlineBookingDayKey, OnlineBookingDaySchedule> {
  const standardDay: OnlineBookingDaySchedule = {
    enabled: true,
    ranges: [
      { start: "09:00", end: "13:00" },
      { start: "14:30", end: "19:30" },
    ],
  };
  return {
    mon: { enabled: false, ranges: [{ start: "09:00", end: "19:00" }] },
    tue: { enabled: true, ranges: standardDay.ranges.map((r) => ({ ...r })) },
    wed: { enabled: true, ranges: standardDay.ranges.map((r) => ({ ...r })) },
    thu: { enabled: true, ranges: standardDay.ranges.map((r) => ({ ...r })) },
    fri: { enabled: true, ranges: standardDay.ranges.map((r) => ({ ...r })) },
    sat: { enabled: true, ranges: [{ start: "09:00", end: "18:30" }] },
    sun: { enabled: false, ranges: [{ start: "09:00", end: "13:00" }] },
  };
}

export function buildDefaultOnlineBookingConfig(
  salonId: string,
  ownerId: string,
  salonName: string
): OnlineBookingConfigDoc {
  const nowIso = new Date().toISOString();
  const baseSlug = slugifyText(salonName, salonId.slice(0, 6).toLowerCase());
  const shortId = salonId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4) || "01";
  const slug = isValidSlug(baseSlug) ? `${baseSlug.slice(0, 56)}-${shortId}` : `salone-${shortId}`;

  return {
    salonId,
    ownerId,
    enabled: false,
    slug,
    timezone: "Europe/Rome",
    slotDurationMinutes: 30,
    bufferMinutes: 0,
    minAdvanceHours: 2,
    maxAdvanceDays: 30,
    cancelDeadlineHours: 24,
    confirmationMode: "manual_approval",
    holdDurationMinutes: 15,
    maxServicesPerBooking: 0,
    allowAnyStaff: true,
    showPrices: true,
    weeklyHours: defaultWeeklyHours(),
    closedDates: [],
    enabledServiceIds: [],
    enabledStaffNames: [],
    staffDaysOff: {},
    welcomeMessage: "",
    privacyPolicyUrl: "",
    notificationEmail: "",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr || "").trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatMinutesToTime(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function getDayKeyForDate(dateStr: string): OnlineBookingDayKey {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const map: OnlineBookingDayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  return map[utcDay] || "mon";
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

export function formatItalianDate(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("it-IT", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

/**
 * Returns current local date & time inside a given IANA timezone.
 */
export function getNowInTimezone(timezone: string): {
  dateStr: string;
  minutesFromMidnight: number;
  utcMs: number;
} {
  const tz = isValidTimezone(timezone) ? timezone : "Europe/Rome";
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const rawHour = Number(get("hour"));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get("minute"));

  return {
    dateStr: `${year}-${month}-${day}`,
    minutesFromMidnight: hour * 60 + minute,
    utcMs: now.getTime(),
  };
}

/**
 * Converts a salon-local (YYYY-MM-DD, HH:MM) inside IANA timezone into exact UTC ms (DST-safe).
 */
export function localDateTimeToUtcMs(dateStr: string, timeStr: string, timezone: string): number {
  const tz = isValidTimezone(timezone) ? timezone : "Europe/Rome";
  const [y, m, d] = dateStr.split("-").map(Number);
  const mins = parseTimeToMinutes(timeStr) ?? 0;
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;

  // Initial UTC guess matching wall clock
  const wallUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0);
  const guessDate = new Date(wallUtcMs);

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(guessDate);

  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value || "0");
  const tzHour = getNum("hour") === 24 ? 0 : getNum("hour");
  const renderedAsUtc = Date.UTC(
    getNum("year"),
    getNum("month") - 1,
    getNum("day"),
    tzHour,
    getNum("minute"),
    getNum("second")
  );
  const offsetMs = renderedAsUtc - wallUtcMs;
  return wallUtcMs - offsetMs;
}

export function normalizeStaffName(raw?: string | null): string {
  return String(raw || "").trim().toLowerCase();
}

export function isWildcardStaffName(raw?: string | null): boolean {
  const norm = normalizeStaffName(raw);
  return (
    !norm ||
    norm === "qualsiasi" ||
    norm === "staff" ||
    norm === "qualsiasi operatore" ||
    norm === "primo disponibile" ||
    norm === "any"
  );
}

export function normalizePhoneDigits(raw?: string | null): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("0039") && digits.length >= 13) return digits.slice(4);
  if (digits.startsWith("39") && digits.length >= 11) return digits.slice(2);
  return digits;
}

export function normalizeNameTokens(raw?: string | null): string[] {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function namesMatchExactOrReversed(nameA: string, nameB: string): boolean {
  const a = normalizeNameTokens(nameA);
  const b = normalizeNameTokens(nameB);
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  if (a.join(" ") === b.join(" ")) return true;
  if (a.length === 2 && a[0] === b[1] && a[1] === b[0]) return true;
  return false;
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function isProOrHigherPlanServer(plan?: string | null): boolean {
  const p = String(plan || "").trim().toLowerCase();
  return p === "pro" || p === "elite_ai" || p === "unlimited";
}

/**
 * Resolves the deduplicated list of bookable staff names for a salon (excluding receptionists).
 * Uses the exact same email-first deduplication and strict salonIds membership rules as TeamScreen and AppointmentsScreen.
 */
export async function getEligibleStaffForSalon(
  db: Firestore,
  ownerId: string,
  salonId: string,
  config: OnlineBookingConfigDoc,
  _salonNameFallback?: string
): Promise<string[]> {
  const teamSnap = await db.collection("team").where("ownerId", "==", ownerId).get();

  // 1. Sort by document ID ascending (matching Firebase Web SDK __name__ ordering in TeamScreen & AppointmentsScreen)
  // and deduplicate by email FIRST (preferring canonical doc.id === emailKey over UID mirror docs)
  const sortedDocs = [...teamSnap.docs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const uniqueMap = new Map<string, { id: string; data: Record<string, any> }>();
  for (const docSnap of sortedDocs) {
    const d = (docSnap.data() || {}) as Record<string, any>;
    const emailKey = String(d.email || "").trim().toLowerCase();
    if (emailKey) {
      const existing = uniqueMap.get(emailKey);
      if (!existing || docSnap.id === emailKey) {
        uniqueMap.set(emailKey, { id: docSnap.id, data: d });
      }
    } else {
      uniqueMap.set(docSnap.id, { id: docSnap.id, data: d });
    }
  }

  // 2. Filter strictly by salon membership and non-receptionist role
  const seenNames = new Set<string>();
  const allSalonStaff: string[] = [];

  for (const { data: d } of uniqueMap.values()) {
    const roleLower = String(d.role || "").trim().toLowerCase();
    const accountType = String(d.accountType || "").trim().toLowerCase();
    if (roleLower === "receptionist" || accountType === "receptionist") continue;

    const salonIds = Array.isArray(d.salonIds) ? d.salonIds.map(String) : [];
    if (!salonIds.includes(salonId)) continue;

    const displayName = String(d.name || "").trim();
    if (!displayName) continue;

    const normName = normalizeStaffName(displayName);
    if (!normName || seenNames.has(normName)) continue;
    seenNames.add(normName);
    allSalonStaff.push(displayName);
  }

  allSalonStaff.sort((a, b) => a.localeCompare(b));

  if (Array.isArray(config.enabledStaffNames) && config.enabledStaffNames.length > 0) {
    const allowedNorm = new Set(config.enabledStaffNames.map(normalizeStaffName));
    return allSalonStaff.filter((name) => allowedNorm.has(normalizeStaffName(name)));
  }

  return allSalonStaff;
}

export interface BusyInterval {
  staffName: string;
  startMin: number;
  endMin: number;
  sourceId: string;
  kind: "appointment" | "hold" | "pending_approval";
}

/**
 * Loads all active busy intervals for (salonId, date) from real appointments and active online booking requests.
 */
export async function loadBusyIntervalsForSalonDate(
  db: Firestore,
  salonId: string,
  dateStr: string,
  fallbackDurationMinutes: number,
  excludeRequestId?: string
): Promise<BusyInterval[]> {
  const nowIso = new Date().toISOString();
  const [apptsSnap, reqsSnap] = await Promise.all([
    db.collection("appointments").where("salonId", "==", salonId).where("date", "==", dateStr).get(),
    db
      .collection("online_booking_requests")
      .where("salonId", "==", salonId)
      .where("date", "==", dateStr)
      .get(),
  ]);

  const intervals: BusyInterval[] = [];

  for (const docSnap of apptsSnap.docs) {
    const a = docSnap.data() || {};
    if (a.status === "cancelled") continue;
    const startMin = parseTimeToMinutes(a.time);
    if (startMin === null) continue;
    const dur = Math.max(5, Number(a.duration || fallbackDurationMinutes || 30));
    intervals.push({
      staffName: String(a.staffName || "").trim(),
      startMin,
      endMin: startMin + dur,
      sourceId: docSnap.id,
      kind: "appointment",
    });
  }

  for (const docSnap of reqsSnap.docs) {
    if (excludeRequestId && docSnap.id === excludeRequestId) continue;
    const r = docSnap.data() || {};
    const status = String(r.status || "");
    const isActiveHold =
      status === "pending_email" && typeof r.holdExpiresAt === "string" && r.holdExpiresAt > nowIso;
    const isPendingApproval = status === "pending_approval";
    if (!isActiveHold && !isPendingApproval) continue;

    const startMin = parseTimeToMinutes(r.time);
    if (startMin === null) continue;
    const dur = Math.max(5, Number(r.durationMinutes || fallbackDurationMinutes || 30));
    intervals.push({
      staffName: String(r.staffName || "").trim(),
      startMin,
      endMin: startMin + dur,
      sourceId: docSnap.id,
      kind: isPendingApproval ? "pending_approval" : "hold",
    });
  }

  return intervals;
}

/**
 * Determines which staff members from `workingStaff` are completely free for the entire interval [startMin, endMin).
 * Guarantees strict per-staff interval overlap checking regardless of appointment durations.
 */
export function getFreeStaffForInterval(
  workingStaff: string[],
  busyIntervals: BusyInterval[],
  startMin: number,
  endMin: number
): string[] {
  if (workingStaff.length === 0) return [];

  const overlapping = busyIntervals.filter((b) =>
    intervalsOverlap(startMin, endMin, b.startMin, b.endMin)
  );

  let wildcardBusyCount = 0;
  const busySpecificStaff = new Set<string>();

  for (const item of overlapping) {
    if (isWildcardStaffName(item.staffName)) {
      wildcardBusyCount += 1;
    } else {
      const staffParts = String(item.staffName || "")
        .split(",")
        .map((part) => normalizeStaffName(part))
        .filter(Boolean);
      for (const normPart of staffParts) {
        busySpecificStaff.add(normPart);
      }
    }
  }

  const specificallyFree = workingStaff.filter(
    (name) => !busySpecificStaff.has(normalizeStaffName(name))
  );

  // If manual wildcard appointments exist without assigned staff, reserve capacity slots fairly
  if (wildcardBusyCount > 0) {
    if (specificallyFree.length <= wildcardBusyCount) {
      return [];
    }
    return specificallyFree.slice(0, specificallyFree.length - wildcardBusyCount);
  }

  return specificallyFree;
}

export interface ComputedSlot {
  time: string;
  availableStaff: string[];
}

export function getWorkingStaffForDay(
  eligibleStaff: string[],
  config: OnlineBookingConfigDoc,
  dayKey: OnlineBookingDayKey
): string[] {
  const daysOffMap = config.staffDaysOff || {};
  return eligibleStaff.filter((name) => {
    const offList =
      daysOffMap[name] ||
      Object.entries(daysOffMap).find(([k]) => normalizeStaffName(k) === normalizeStaffName(name))?.[1] ||
      [];
    return !Array.isArray(offList) || !offList.includes(dayKey);
  });
}

/**
 * Generates all candidate start minutes for a day strictly using owner's slotDurationMinutes & bufferMinutes.
 * Service durations never alter slot generation.
 */
export function generateCandidateSlotsForDay(
  config: OnlineBookingConfigDoc,
  dateStr: string
): number[] {
  if (!isValidDateStr(dateStr)) return [];
  if (Array.isArray(config.closedDates) && config.closedDates.includes(dateStr)) {
    return [];
  }

  const tz = isValidTimezone(config.timezone) ? config.timezone : "Europe/Rome";
  const nowInfo = getNowInTimezone(tz);
  const maxDateStr = addDaysToDateStr(nowInfo.dateStr, Math.max(1, Number(config.maxAdvanceDays || 30)));
  if (dateStr < nowInfo.dateStr || dateStr > maxDateStr) {
    return [];
  }

  const dayKey = getDayKeyForDate(dateStr);
  const schedule = config.weeklyHours?.[dayKey];
  if (!schedule || !schedule.enabled || !Array.isArray(schedule.ranges) || schedule.ranges.length === 0) {
    return [];
  }

  const slotDuration = Math.max(10, Math.min(240, Number(config.slotDurationMinutes || 30)));
  const buffer = Math.max(0, Math.min(60, Number(config.bufferMinutes || 0)));
  const step = slotDuration + buffer;
  const minAdvanceMs = Math.max(0, Number(config.minAdvanceHours || 0)) * 3600 * 1000;
  const earliestAllowedUtcMs = nowInfo.utcMs + minAdvanceMs;

  const uniqueStarts = new Set<number>();
  for (const range of schedule.ranges) {
    const rStart = parseTimeToMinutes(range.start);
    const rEnd = parseTimeToMinutes(range.end);
    if (rStart === null || rEnd === null || rEnd <= rStart) continue;

    for (let cursor = rStart; cursor + slotDuration <= rEnd; cursor += step) {
      const slotUtcMs = localDateTimeToUtcMs(dateStr, formatMinutesToTime(cursor), tz);
      if (slotUtcMs < earliestAllowedUtcMs) continue;
      uniqueStarts.add(cursor);
    }
  }

  return Array.from(uniqueStarts).sort((a, b) => a - b);
}

/**
 * Checks whether an interval [startMin, endMin) stays within one of the salon's open ranges for that date.
 */
export function isIntervalWithinSalonHours(
  config: OnlineBookingConfigDoc,
  dateStr: string,
  startMin: number,
  endMin: number
): boolean {
  if (Array.isArray(config.closedDates) && config.closedDates.includes(dateStr)) return false;
  const dayKey = getDayKeyForDate(dateStr);
  const schedule = config.weeklyHours?.[dayKey];
  if (!schedule || !schedule.enabled || !Array.isArray(schedule.ranges)) return false;

  return schedule.ranges.some((range) => {
    const rStart = parseTimeToMinutes(range.start);
    const rEnd = parseTimeToMinutes(range.end);
    if (rStart === null || rEnd === null) return false;
    return startMin >= rStart && endMin <= rEnd;
  });
}

export async function computeAvailableSlotsForDate(
  db: Firestore,
  config: OnlineBookingConfigDoc,
  dateStr: string,
  salonNameFallback?: string,
  requestedStaffFilter?: string
): Promise<{
  slots: ComputedSlot[];
  workingStaff: string[];
  eligibleStaff: string[];
  isClosedDay: boolean;
}> {
  const eligibleStaff = await getEligibleStaffForSalon(
    db,
    config.ownerId,
    config.salonId,
    config,
    salonNameFallback
  );
  const dayKey = getDayKeyForDate(dateStr);
  const workingStaff = getWorkingStaffForDay(eligibleStaff, config, dayKey);
  const candidateStarts = generateCandidateSlotsForDay(config, dateStr);

  if (candidateStarts.length === 0 || workingStaff.length === 0) {
    return {
      slots: [],
      workingStaff,
      eligibleStaff,
      isClosedDay: candidateStarts.length === 0,
    };
  }

  const slotDuration = Math.max(10, Math.min(240, Number(config.slotDurationMinutes || 30)));
  const busyIntervals = await loadBusyIntervalsForSalonDate(
    db,
    config.salonId,
    dateStr,
    slotDuration
  );

  const filterNorm =
    requestedStaffFilter && !isWildcardStaffName(requestedStaffFilter)
      ? normalizeStaffName(requestedStaffFilter)
      : null;

  const slots: ComputedSlot[] = [];
  for (const startMin of candidateStarts) {
    const endMin = startMin + slotDuration;
    let freeStaff = getFreeStaffForInterval(workingStaff, busyIntervals, startMin, endMin);
    if (filterNorm) {
      freeStaff = freeStaff.filter((s) => normalizeStaffName(s) === filterNorm);
    }
    if (freeStaff.length > 0) {
      slots.push({
        time: formatMinutesToTime(startMin),
        availableStaff: freeStaff,
      });
    }
  }

  return {
    slots,
    workingStaff,
    eligibleStaff,
    isClosedDay: false,
  };
}

/**
 * Picks the least-loaded free staff member for the day when customer selects "Primo disponibile".
 */
export function pickBalancedStaff(
  freeStaff: string[],
  busyIntervals: BusyInterval[]
): string {
  if (freeStaff.length <= 1) return freeStaff[0] || "";
  const counts = new Map<string, number>();
  for (const s of freeStaff) counts.set(normalizeStaffName(s), 0);
  for (const b of busyIntervals) {
    const staffParts = String(b.staffName || "")
      .split(",")
      .map((part) => normalizeStaffName(part))
      .filter(Boolean);
    for (const key of staffParts) {
      if (counts.has(key)) {
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
  }
  return [...freeStaff].sort(
    (a, b) => (counts.get(normalizeStaffName(a)) || 0) - (counts.get(normalizeStaffName(b)) || 0)
  )[0];
}

export interface CustomerMatchResult {
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerMatchStatus:
    | "matched_email"
    | "matched_phone"
    | "matched_name_enriched"
    | "homonym_review"
    | "created_new";
  homonymCandidateIds: string[];
}

/**
 * Matches or creates a salon customer strictly server-side AFTER email verification.
 * - Priority 1: Exact normalized email -> fills missing phone (never overwrites).
 * - Priority 2: Exact normalized phone -> fills missing email (never overwrites).
 * - Priority 3: Exact normalized Name + Surname (or reversed) ->
 *     - Unique non-conflicting match -> links and fills missing email/phone (never overwrites).
 *     - Multiple homonyms OR conflicting contact details -> creates clean new customer and flags `homonym_review`
 *       so Titolare/Receptionist can safely merge in 1 click without ever overwriting another person's data.
 * - Priority 4: No match -> creates clean new customer.
 */
export async function matchOrCreateCustomerAfterEmailVerification(
  db: Firestore,
  params: {
    ownerId: string;
    salonId: string;
    fullName: string;
    email: string;
    phone: string;
  }
): Promise<CustomerMatchResult> {
  const { ownerId, salonId, fullName } = params;
  const emailLower = params.email.trim().toLowerCase();
  const phoneClean = params.phone.trim();
  const phoneDigits = normalizePhoneDigits(phoneClean);
  const nowIso = new Date().toISOString();

  const custSnap = await db.collection("customers").where("ownerId", "==", ownerId).get();
  const allOwnerCustomers = custSnap.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
  const salonCustomers = allOwnerCustomers.filter((c) => String(c.data.salonId || "") === salonId);
  const searchPool = salonCustomers.length > 0 ? salonCustomers : allOwnerCustomers;

  const enrichMissingFields = async (docId: string, existingData: Record<string, any>) => {
    const patch: Record<string, any> = {};
    const existingEmail = String(existingData.email || "").trim();
    const existingPhone = String(existingData.phone || "").trim();
    if (!existingEmail && emailLower) {
      patch.email = emailLower;
    }
    if (!existingPhone && phoneClean) {
      patch.phone = phoneClean;
    }
    if (Object.keys(patch).length > 0) {
      patch.updatedAt = nowIso;
      await db.collection("customers").doc(docId).update(patch);
    }
    return {
      finalName: String(existingData.name || fullName).trim(),
      finalPhone: existingPhone || phoneClean,
    };
  };

  // Priority 1: Email exact match (prefer same salon, fallback across tenant)
  if (emailLower) {
    const emailMatch =
      salonCustomers.find((c) => String(c.data.email || "").trim().toLowerCase() === emailLower) ||
      allOwnerCustomers.find((c) => String(c.data.email || "").trim().toLowerCase() === emailLower);
    if (emailMatch) {
      const { finalName, finalPhone } = await enrichMissingFields(emailMatch.id, emailMatch.data);
      return {
        customerId: emailMatch.id,
        customerName: finalName,
        customerPhone: finalPhone,
        customerMatchStatus: "matched_email",
        homonymCandidateIds: [],
      };
    }
  }

  // Priority 2: Phone normalized match (at least 7 digits)
  if (phoneDigits.length >= 7) {
    const phoneMatch =
      salonCustomers.find((c) => normalizePhoneDigits(c.data.phone) === phoneDigits) ||
      allOwnerCustomers.find((c) => normalizePhoneDigits(c.data.phone) === phoneDigits);
    if (phoneMatch) {
      const { finalName, finalPhone } = await enrichMissingFields(phoneMatch.id, phoneMatch.data);
      return {
        customerId: phoneMatch.id,
        customerName: finalName,
        customerPhone: finalPhone,
        customerMatchStatus: "matched_phone",
        homonymCandidateIds: [],
      };
    }
  }

  // Priority 3: Name + Surname match inside salon (or owner pool)
  const nameMatches = searchPool.filter((c) =>
    namesMatchExactOrReversed(String(c.data.name || ""), fullName)
  );

  if (nameMatches.length === 1) {
    const candidate = nameMatches[0];
    const existingEmail = String(candidate.data.email || "").trim().toLowerCase();
    const existingPhoneDigits = normalizePhoneDigits(candidate.data.phone);

    const emailConflicts = Boolean(existingEmail && emailLower && existingEmail !== emailLower);
    const phoneConflicts = Boolean(
      existingPhoneDigits.length >= 7 && phoneDigits.length >= 7 && existingPhoneDigits !== phoneDigits
    );

    if (!emailConflicts && !phoneConflicts) {
      const { finalName, finalPhone } = await enrichMissingFields(candidate.id, candidate.data);
      return {
        customerId: candidate.id,
        customerName: finalName,
        customerPhone: finalPhone,
        customerMatchStatus: "matched_name_enriched",
        homonymCandidateIds: [],
      };
    }
  }

  // Homonym (multiple same-name customers OR single same-name customer with conflicting email/phone)
  if (nameMatches.length >= 1) {
    const newRef = await db.collection("customers").add({
      ownerId,
      salonId,
      name: fullName.slice(0, 128),
      phone: phoneClean.slice(0, 32),
      email: emailLower.slice(0, 128),
      notes: "",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    return {
      customerId: newRef.id,
      customerName: fullName,
      customerPhone: phoneClean,
      customerMatchStatus: "homonym_review",
      homonymCandidateIds: nameMatches.slice(0, 8).map((m) => m.id),
    };
  }

  // Priority 4: Brand new customer
  const newRef = await db.collection("customers").add({
    ownerId,
    salonId,
    name: fullName.slice(0, 128),
    phone: phoneClean.slice(0, 32),
    email: emailLower.slice(0, 128),
    notes: "",
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  return {
    customerId: newRef.id,
    customerName: fullName,
    customerPhone: phoneClean,
    customerMatchStatus: "created_new",
    homonymCandidateIds: [],
  };
}

// --- BRANDED TRANSACTIONAL EMAIL TEMPLATES (ALL ESCAPED) ---

function wrapEmailLayout(title: string, subtitle: string, bodyHtml: string, footerNote: string): string {
  return `
<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
          <tr>
            <td style="background:#1a2035;padding:24px 28px;color:#ffffff;">
              <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#bfdbfe;margin-bottom:6px;">${escapeHtml(subtitle)}</div>
              <div style="font-size:20px;font-weight:700;line-height:1.3;">${escapeHtml(title)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px;font-size:15px;line-height:1.6;color:#334155;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.5;">
              ${footerNote}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

export function buildBookingVerificationEmail(params: {
  salonName: string;
  salonAddress?: string;
  customerName: string;
  serviceNames: string[];
  staffName: string;
  date: string;
  time: string;
  confirmUrl: string;
  holdMinutes: number;
  requiresSalonApproval: boolean;
}) {
  const dateLabel = formatItalianDate(params.date);
  const servicesLabel = params.serviceNames.join(", ");
  const bodyHtml = `
    <p style="margin:0 0 14px;">Ciao <strong>${escapeHtml(params.customerName)}</strong>,</p>
    <p style="margin:0 0 18px;">abbiamo riservato temporaneamente il tuo orario per <strong>${params.holdMinutes} minuti</strong>. Per completare ${
      params.requiresSalonApproval ? "la tua richiesta di prenotazione" : "la tua prenotazione"
    }, clicca sul pulsante qui sotto:</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:0 0 22px;">
      <tr><td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#1e293b;">
        <div><strong>Salone:</strong> ${escapeHtml(params.salonName)}${params.salonAddress ? ` — ${escapeHtml(params.salonAddress)}` : ""}</div>
        <div><strong>Data e ora:</strong> ${escapeHtml(dateLabel)} alle <strong>${escapeHtml(params.time)}</strong></div>
        <div><strong>Servizi:</strong> ${escapeHtml(servicesLabel)}</div>
        <div><strong>Operatore:</strong> ${escapeHtml(params.staffName)}</div>
      </td></tr>
    </table>
    <div style="text-align:center;margin:24px 0;">
      <a href="${escapeHtml(params.confirmUrl)}" style="display:inline-block;background:#1a3a8f;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:10px;">
        Conferma prenotazione
      </a>
    </div>
    <p style="margin:0;font-size:13px;color:#64748b;">
      Il link scade tra ${params.holdMinutes} minuti. Se non hai richiesto tu questa prenotazione puoi ignorare questa email e lo slot tornerà automaticamente libero.
    </p>
  `;
  return {
    subject: `Conferma la tua prenotazione da ${params.salonName} (${params.date} ore ${params.time})`,
    html: wrapEmailLayout(
      "Conferma la tua prenotazione",
      params.salonName,
      bodyHtml,
      `Servizio di prenotazione gestito per conto di <strong>${escapeHtml(params.salonName)}</strong> tramite SforbiciaSmart.`
    ),
  };
}

export function buildPendingApprovalCustomerEmail(params: {
  salonName: string;
  customerName: string;
  serviceNames: string[];
  staffName: string;
  date: string;
  time: string;
}) {
  const dateLabel = formatItalianDate(params.date);
  const bodyHtml = `
    <p style="margin:0 0 14px;">Ciao <strong>${escapeHtml(params.customerName)}</strong>,</p>
    <p style="margin:0 0 18px;">la tua email è stata verificata! La richiesta di appuntamento è stata inviata a <strong>${escapeHtml(params.salonName)}</strong> ed è ora <strong>in attesa di conferma dal salone</strong>.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:0 0 18px;">
      <tr><td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#1e293b;">
        <div><strong>Data e ora:</strong> ${escapeHtml(dateLabel)} alle <strong>${escapeHtml(params.time)}</strong></div>
        <div><strong>Servizi richiesti:</strong> ${escapeHtml(params.serviceNames.join(", "))}</div>
        <div><strong>Operatore:</strong> ${escapeHtml(params.staffName)}</div>
      </td></tr>
    </table>
    <p style="margin:0;font-size:14px;color:#475569;">Riceverai un'email definitiva non appena il salone avrà confermato il tuo appuntamento.</p>
  `;
  return {
    subject: `Richiesta ricevuta da ${params.salonName} — in attesa di conferma`,
    html: wrapEmailLayout(
      "Richiesta inviata al salone",
      params.salonName,
      bodyHtml,
      `Titolare del trattamento: <strong>${escapeHtml(params.salonName)}</strong>.`
    ),
  };
}

export function buildConfirmedCustomerEmail(params: {
  salonName: string;
  salonAddress?: string;
  salonPhone?: string;
  customerName: string;
  serviceNames: string[];
  staffName: string;
  date: string;
  time: string;
  cancelUrl?: string;
  cancelDeadlineHours?: number;
}) {
  const dateLabel = formatItalianDate(params.date);
  const cancelBlock = params.cancelUrl
    ? `<div style="margin-top:22px;padding-top:18px;border-top:1px solid #e2e8f0;font-size:13px;color:#64748b;">
         Non puoi più venire? Puoi annullare in autonomia${
           params.cancelDeadlineHours && params.cancelDeadlineHours > 0
             ? ` fino a ${params.cancelDeadlineHours} ore prima dell'appuntamento`
             : ""
         }:
         <div style="margin-top:10px;">
           <a href="${escapeHtml(params.cancelUrl)}" style="display:inline-block;border:1px solid #cbd5e1;color:#334155;text-decoration:none;font-weight:600;font-size:13px;padding:9px 16px;border-radius:8px;">
             Annulla prenotazione
           </a>
         </div>
       </div>`
    : "";

  const bodyHtml = `
    <p style="margin:0 0 14px;">Ciao <strong>${escapeHtml(params.customerName)}</strong>,</p>
    <p style="margin:0 0 18px;">il tuo appuntamento da <strong>${escapeHtml(params.salonName)}</strong> è <strong>confermato</strong>.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;margin:0 0 18px;">
      <tr><td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#14532d;">
        <div><strong>Salone:</strong> ${escapeHtml(params.salonName)}${params.salonAddress ? ` — ${escapeHtml(params.salonAddress)}` : ""}</div>
        ${params.salonPhone ? `<div><strong>Telefono salone:</strong> ${escapeHtml(params.salonPhone)}</div>` : ""}
        <div><strong>Data e ora:</strong> ${escapeHtml(dateLabel)} alle <strong>${escapeHtml(params.time)}</strong></div>
        <div><strong>Servizi:</strong> ${escapeHtml(params.serviceNames.join(", "))}</div>
        <div><strong>Operatore:</strong> ${escapeHtml(params.staffName)}</div>
      </td></tr>
    </table>
    <p style="margin:0;font-size:14px;color:#475569;">Ti aspettiamo in salone!</p>
    ${cancelBlock}
  `;
  return {
    subject: `Appuntamento confermato da ${params.salonName} (${params.date} ore ${params.time})`,
    html: wrapEmailLayout(
      "Appuntamento confermato",
      params.salonName,
      bodyHtml,
      `Titolare del trattamento: <strong>${escapeHtml(params.salonName)}</strong>.`
    ),
  };
}

export function buildRejectedCustomerEmail(params: {
  salonName: string;
  salonPhone?: string;
  customerName: string;
  serviceNames: string[];
  date: string;
  time: string;
  reason?: string;
  rebookUrl?: string;
}) {
  const dateLabel = formatItalianDate(params.date);
  const bodyHtml = `
    <p style="margin:0 0 14px;">Ciao <strong>${escapeHtml(params.customerName)}</strong>,</p>
    <p style="margin:0 0 16px;">purtroppo <strong>${escapeHtml(params.salonName)}</strong> non ha potuto confermare la richiesta per <strong>${escapeHtml(dateLabel)} alle ${escapeHtml(params.time)}</strong> (${escapeHtml(params.serviceNames.join(", "))}).</p>
    ${
      params.reason
        ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin:0 0 18px;font-size:14px;color:#334155;"><strong>Messaggio del salone:</strong> ${escapeHtml(params.reason)}</div>`
        : ""
    }
    ${
      params.rebookUrl
        ? `<div style="text-align:center;margin:20px 0;"><a href="${escapeHtml(params.rebookUrl)}" style="display:inline-block;background:#1a3a8f;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">Scegli un altro orario</a></div>`
        : ""
    }
    ${
      params.salonPhone
        ? `<p style="margin:0;font-size:13px;color:#64748b;">Per qualsiasi esigenza puoi contattare il salone al numero <strong>${escapeHtml(params.salonPhone)}</strong>.</p>`
        : ""
    }
  `;
  return {
    subject: `Aggiornamento sulla tua richiesta da ${params.salonName}`,
    html: wrapEmailLayout(
      "Orario non disponibile",
      params.salonName,
      bodyHtml,
      `Messaggio inviato per conto di <strong>${escapeHtml(params.salonName)}</strong>.`
    ),
  };
}

export function buildSalonAlertEmail(params: {
  salonName: string;
  type: "new_confirmed" | "needs_approval" | "cancelled_by_customer";
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  serviceNames: string[];
  staffName: string;
  date: string;
  time: string;
  notes?: string;
  hasHomonymAlert?: boolean;
  appUrl: string;
}) {
  const dateLabel = formatItalianDate(params.date);
  const titleMap = {
    new_confirmed: "Nuova prenotazione online confermata",
    needs_approval: "Nuova prenotazione online da approvare",
    cancelled_by_customer: "Prenotazione online annullata dal cliente",
  };
  const introMap = {
    new_confirmed: "Un cliente ha confermato via email una nuova prenotazione online. L'appuntamento è già stato registrato in agenda.",
    needs_approval: "Un cliente ha verificato la propria email e richiesto un appuntamento online. Accedi a SforbiciaSmart per approvarlo (eventualmente regolando la durata) o rifiutarlo.",
    cancelled_by_customer: "Un cliente ha annullato la propria prenotazione online. Lo slot è stato liberato automaticamente in agenda.",
  };
  const homonymBlock = params.hasHomonymAlert
    ? `<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:12px 14px;margin:0 0 16px;font-size:13px;color:#92400e;"><strong>Possibile omonimo rilevato:</strong> nel pannello Prenotazioni Online puoi verificare se unire questa scheda a un cliente già esistente.</div>`
    : "";

  const bodyHtml = `
    <p style="margin:0 0 16px;">${introMap[params.type]}</p>
    ${homonymBlock}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:0 0 20px;">
      <tr><td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#1e293b;">
        <div><strong>Sede:</strong> ${escapeHtml(params.salonName)}</div>
        <div><strong>Cliente:</strong> ${escapeHtml(params.customerName)} (${escapeHtml(params.customerPhone)} · ${escapeHtml(params.customerEmail)})</div>
        <div><strong>Data e ora:</strong> ${escapeHtml(dateLabel)} alle <strong>${escapeHtml(params.time)}</strong></div>
        <div><strong>Servizi:</strong> ${escapeHtml(params.serviceNames.join(", "))}</div>
        <div><strong>Operatore:</strong> ${escapeHtml(params.staffName)}</div>
        ${params.notes ? `<div><strong>Note cliente:</strong> ${escapeHtml(params.notes)}</div>` : ""}
      </td></tr>
    </table>
    <div style="text-align:center;margin:20px 0 8px;">
      <a href="${escapeHtml(params.appUrl)}" style="display:inline-block;background:#1a3a8f;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">
        Apri SforbiciaSmart
      </a>
    </div>
  `;

  return {
    subject: `[${params.salonName}] ${titleMap[params.type]} — ${params.date} ${params.time}`,
    html: wrapEmailLayout(
      titleMap[params.type],
      "SforbiciaSmart · Prenotazioni Online",
      bodyHtml,
      "Notifica automatica dal tuo gestionale SforbiciaSmart."
    ),
  };
}
