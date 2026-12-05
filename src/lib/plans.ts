export interface PlanLimit {
  name: string;
  priceMonthly: string;
  priceYearly: string;
  yearlyTotal: string;
  maxSalons: number;
  maxStaff: number;
  /** Per-section monthly Excel export limit (Option B: 1/month per section on Free, Infinity on Pro/Elite). */
  maxReportsPerMonth: number;
  maxLookSimulationsPerMonth: number;
  hasReceptionistAccount: boolean;
  hasOperatorAccount: boolean;
  hasTechnicalSheetsHistory: boolean;
  hasCommissions: boolean;
  hasPerformanceHistory: boolean;
  hasNetProfitTracking: boolean;
  hasSalonAnalyst: boolean;
  hasAI: boolean;
  hasLookStudio: boolean;
  hasBulkImport: boolean;
  hasCustomPrices: boolean;
  hasEmailReminders24h: boolean;
  hasGrowthEmails: boolean;
  hasWaitlist: boolean;
  hasInactiveClients: boolean;
  hasAiUpsell: boolean;
  hasVoiceBooking: boolean;
  hasOnlineBooking: boolean;
  showDisplayAds: boolean;
}

const FREE_PLAN_LIMIT: PlanLimit = {
  name: "Gratis",
  priceMonthly: "0,00",
  priceYearly: "0,00",
  yearlyTotal: "0,00",
  maxSalons: 1,
  maxStaff: 2,
  maxReportsPerMonth: 1,
  maxLookSimulationsPerMonth: 0,
  hasReceptionistAccount: false,
  hasOperatorAccount: false,
  hasTechnicalSheetsHistory: false,
  hasCommissions: false,
  hasPerformanceHistory: false,
  hasNetProfitTracking: false,
  hasSalonAnalyst: false,
  hasAI: false,
  hasLookStudio: false,
  hasBulkImport: false,
  hasCustomPrices: false,
  hasEmailReminders24h: false,
  hasGrowthEmails: false,
  hasWaitlist: false,
  hasInactiveClients: false,
  hasAiUpsell: false,
  hasVoiceBooking: false,
  hasOnlineBooking: false,
  showDisplayAds: true,
};

const PRO_PLAN_LIMIT: PlanLimit = {
  name: "Pro",
  priceMonthly: "20,00",
  priceYearly: "18,00",
  yearlyTotal: "216,00",
  maxSalons: 3,
  maxStaff: Infinity,
  maxReportsPerMonth: Infinity,
  maxLookSimulationsPerMonth: 0,
  hasReceptionistAccount: true,
  hasOperatorAccount: true,
  hasTechnicalSheetsHistory: true,
  hasCommissions: true,
  hasPerformanceHistory: true,
  hasNetProfitTracking: true,
  hasSalonAnalyst: false,
  hasAI: false,
  hasLookStudio: false,
  hasBulkImport: true,
  hasCustomPrices: true,
  hasEmailReminders24h: true,
  hasGrowthEmails: false,
  hasWaitlist: true,
  hasInactiveClients: false,
  hasAiUpsell: false,
  hasVoiceBooking: true,
  hasOnlineBooking: true,
  showDisplayAds: false,
};

const ELITE_AI_PLAN_LIMIT: PlanLimit = {
  name: "Elite AI",
  priceMonthly: "40,00",
  priceYearly: "35,00",
  yearlyTotal: "420,00",
  maxSalons: Infinity,
  maxStaff: Infinity,
  maxReportsPerMonth: Infinity,
  maxLookSimulationsPerMonth: 150,
  hasReceptionistAccount: true,
  hasOperatorAccount: true,
  hasTechnicalSheetsHistory: true,
  hasCommissions: true,
  hasPerformanceHistory: true,
  hasNetProfitTracking: true,
  hasSalonAnalyst: true,
  hasAI: true,
  hasLookStudio: true,
  hasBulkImport: true,
  hasCustomPrices: true,
  hasEmailReminders24h: true,
  hasGrowthEmails: true,
  hasWaitlist: true,
  hasInactiveClients: true,
  hasAiUpsell: true,
  hasVoiceBooking: true,
  hasOnlineBooking: true,
  showDisplayAds: false,
};

const UNLIMITED_PLAN_LIMIT: PlanLimit = {
  name: "VIP Accesso Illimitato",
  priceMonthly: "0,00",
  priceYearly: "0,00",
  yearlyTotal: "0,00",
  maxSalons: Infinity,
  maxStaff: Infinity,
  maxReportsPerMonth: Infinity,
  maxLookSimulationsPerMonth: Infinity,
  hasReceptionistAccount: true,
  hasOperatorAccount: true,
  hasTechnicalSheetsHistory: true,
  hasCommissions: true,
  hasPerformanceHistory: true,
  hasNetProfitTracking: true,
  hasSalonAnalyst: true,
  hasAI: true,
  hasLookStudio: true,
  hasBulkImport: true,
  hasCustomPrices: true,
  hasEmailReminders24h: true,
  hasGrowthEmails: true,
  hasWaitlist: true,
  hasInactiveClients: true,
  hasAiUpsell: true,
  hasVoiceBooking: true,
  hasOnlineBooking: true,
  showDisplayAds: false,
};

export const PLAN_LIMITS: Record<string, PlanLimit> = {
  free: FREE_PLAN_LIMIT,
  // Legacy keys mapped to Gratis for backward compatibility with existing Firestore documents
  solo_pro: FREE_PLAN_LIMIT,
  network: FREE_PLAN_LIMIT,
  pro: PRO_PLAN_LIMIT,
  elite_ai: ELITE_AI_PLAN_LIMIT,
  unlimited: UNLIMITED_PLAN_LIMIT,
};

export const DEFAULT_PLAN = "free";

export type NormalizedPlanKey = "free" | "pro" | "elite_ai" | "unlimited";

export function normalizePlanKey(plan?: string | null): NormalizedPlanKey {
  if (plan === "pro") return "pro";
  if (plan === "elite_ai") return "elite_ai";
  if (plan === "unlimited") return "unlimited";
  return "free";
}

export function getPlanLimits(plan?: string | null): PlanLimit {
  return PLAN_LIMITS[normalizePlanKey(plan)] || FREE_PLAN_LIMIT;
}

/**
 * Returns true if the user has Pro (€20/m or €18/m yearly), Elite AI (€40/m or €35/m yearly), or VIP Unlimited.
 * Unlocks: Zero Ads, up to 3 salons, Unlimited Staff + Receptionist accounts, Collaborator Commissions,
 * Full Performance History + Net Profit & Custom Expenses, Unlimited Excel Exports, Bulk Excel Import,
 * Custom VIP Prices, 24h Appointment Reminder Emails, and WhatsApp Waitlist.
 */
export function isProOrHigher(plan?: string | null): boolean {
  const key = normalizePlanKey(plan);
  return key === "pro" || key === "elite_ai" || key === "unlimited";
}

/**
 * Legacy alias for isProOrHigher (kept for backward compatibility across report & waitlist checks).
 */
export function isElitePlan(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

/**
 * Returns true strictly for Elite AI (€40/m or €35/m yearly) or VIP Unlimited.
 * Unlocks: Unlimited salons, Salon Analyst Dashboard (Empty Chairs Heatmap, Retail & Avg Ticket per Staff,
 * Cancellations & No-Show Impact), Post-checkout Google Review Emails, Birthday Gift Emails,
 * Inactive Clients Recovery & Flash WhatsApp Promos, AI Checkout Up-selling, and AI Look Studio (150 credits/mo).
 */
export function isEliteAIPlan(plan?: string | null): boolean {
  const key = normalizePlanKey(plan);
  return key === "elite_ai" || key === "unlimited";
}

export function hasReceptionistAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasOperatorAccountAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasTechnicalSheetsAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasCommissionsAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasPerformanceHistoryAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasNetProfitAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasSalonAnalystAccess(plan?: string | null): boolean {
  return isEliteAIPlan(plan);
}

export function hasBulkImportAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasCustomPricesAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasEmailReminders24hAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasWaitlistAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasGrowthEmailsAccess(plan?: string | null): boolean {
  return isEliteAIPlan(plan);
}

export function hasInactiveClientsAccess(plan?: string | null): boolean {
  return isEliteAIPlan(plan);
}

export function hasAiUpsellAccess(plan?: string | null): boolean {
  return isEliteAIPlan(plan);
}

export function hasLookStudioAccess(plan?: string | null): boolean {
  return isEliteAIPlan(plan);
}

export function hasVoiceBookingAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

export function hasOnlineBookingAccess(plan?: string | null): boolean {
  return isProOrHigher(plan);
}

/**
 * Display ads (Google AdSense on Web, AdMob on native mobile app) are shown ONLY on the Free plan.
 */
export function shouldShowDisplayAds(plan?: string | null): boolean {
  return normalizePlanKey(plan) === "free";
}
