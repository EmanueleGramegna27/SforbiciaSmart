export interface Salon {
  id: string;
  name: string;
  address: string;
  phone: string;
  hours: string;
  ownerId: string;
  partitaIva?: string;
  useMainCompanyInfo?: boolean;
  googleReviewUrl?: string;
  sedeLegale?: string;
  createdAt?: any;
}

export interface BusinessSettings {
  ownerId: string;
  partitaIvaPrincipale: string;
  sedeLegale: string;
  ownerNome?: string;
  ownerTelefono?: string;
  ragioneSociale?: string;
  codiceFiscale?: string;
  via?: string;
  citta?: string;
  cap?: string;
  provincia?: string;
  sdi?: string;
  pec?: string;
  userPlan?: string;
  subscriptionStatus?: string;
  trialStartDate?: string;
  trialEndDate?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  billingCycle?: "monthly" | "yearly" | "";
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: string;
  stripeApiKey?: string;
  stripePublishableKey?: string;
  stripeEnvironment?: string;
  stripeWebhookSecret?: string;
  smtpHost?: string;
  smtpPort?: string;
  smtpUsername?: string;
  smtpPassword?: string;
  smtpFromName?: string;
  smtpFromAddr?: string;
  inactivityDaysThreshold?: number;
  aiCreditsUsed?: number;
  aiCreditsMonth?: string;
  emailRemindersEnabled?: boolean;
  birthdayEmailsEnabled?: boolean;
  birthdayGiftMessage?: string;
  reviewEmailsEnabled?: boolean;
  reviewEmailCooldownDays?: number;
  estimatedTaxRate?: number;
  updatedAt?: any;
}

export interface Category {
  id: string;
  name: string;
  ownerId: string;
  createdAt?: any;
}

export interface Service {
  id: string;
  name: string;
  price: number;
  duration: number;
  categoryId: string;
  categoryName?: string;
  salonIds: string[];
  ownerId: string;
  commissionPercentage?: number;
  createdAt?: any;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  salonId: string;
  notes?: string;
  birthDate?: string;
  lastBirthdayEmailYear?: number;
  lastBirthdayEmailSentAt?: string;
  lastReviewEmailSentAt?: string;
  ownerId: string;
  createdAt?: any;
}

export interface ProductSaleItem {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  staffName?: string;
  commissionPercentage?: number;
  commissionEarned?: number;
}

export interface Appointment {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  serviceId: string;
  serviceName: string;
  salonId: string;
  staffName: string;
  date: string;
  time: string;
  duration: number;
  price: number;
  status: "confirmed" | "pending" | "cancelled" | "completed";
  paymentMethod?: "bancomat" | "contanti";
  reminder24hSentAt?: string;
  reminder24hChannel?: string;
  reviewEmailSentAt?: string;
  source?: string;
  onlineBookingRequestId?: string;
  ownerId: string;
  createdAt?: any;
  productsPrice?: number;
  productsSold?: ProductSaleItem[];
  servicesPerformed?: {
    serviceId: string;
    serviceName: string;
    price: number;
    staffName: string;
    commissionPercentage: number;
    commissionEarned: number;
  }[];
}

export interface CustomPrice {
  id: string;
  customerId: string;
  serviceId: string;
  serviceName: string;
  price: number;
  ownerId: string;
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
  tenant_id: string;
  emailVerified?: boolean;
  verificationSentAt?: string;
  emailVerifiedAt?: string;
  legalConsentAcceptedAt?: string;
  legalConsentVersion?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ReceptionistPermissions {
  canExportExcel?: boolean;
  canManageInventory?: boolean;
  canManageServices?: boolean;
  canUseLookStudio?: boolean;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  phone: string;
  email: string;
  uid?: string;
  salonIds: string[];
  ownerId: string;
  accountType?: "receptionist" | "operator";
  portalAccess?: boolean;
  permissions?: ReceptionistPermissions;
}

export interface TechnicalSheet {
  id: string;
  ownerId: string;
  salonId: string;
  customerId: string;
  customerName: string;
  date: string;
  notes: string;
  authorName: string;
  authorRole: "owner" | "receptionist" | "operator";
  createdByUid: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Campaign {
  id: string;
  name: string;
  type: "sms" | "email";
  targetGroup: string;
  sentDate: string;
  deliveryRate: string;
  openRate: string;
  bookingsCount: number;
  text: string;
  ownerId: string;
  createdAt?: any;
}

export interface WaitlistEntry {
  id: string;
  ownerId: string;
  salonId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  serviceId: string;
  serviceIds?: string[];
  serviceName: string;
  serviceDuration: number;
  price: number;
  staffName?: string;
  preferredDate: string;
  preferredTime: string;
  toleranceMinutes: number;
  linkedAppointmentId?: string;
  linkedAppointmentIds?: string[];
  currentAppointmentDate?: string;
  currentAppointmentTime?: string;
  claimedAppointmentId?: string;
  claimedAt?: string;
  previousAppointmentsCleaned?: boolean;
  status: "waiting" | "offered" | "accepted" | "declined" | "expired" | "cancelled";
  token?: string;
  offeredAt?: string;
  offeredExpiresAt?: string;
  offeredSlot?: {
    cancelledAppointmentId?: string;
    date: string;
    time: string;
    staffName: string;
    duration: number;
  };
  notes?: string;
  createdAt?: any;
}

export interface WinbackPromo {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  salonId?: string;
  salonName?: string;
  offerType: "percentage" | "fixed" | "free_service";
  offerValue: string;
  offerLabel: string;
  promoCode: string;
  durationHours: number;
  createdAt: string;
  expiresAt: string;
  messageText: string;
  status: "active" | "redeemed" | "expired" | "cancelled";
  daysInactiveAtSend?: number;
}

export interface SalonExpense {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  amount: number;
  salonId: string; // "all" for general business expense, or specific salonId
  notes?: string;
  createdAt?: any;
  updatedAt?: any;
}

export type OnlineBookingDayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface OnlineBookingTimeRange {
  start: string;
  end: string;
}

export interface OnlineBookingDaySchedule {
  enabled: boolean;
  ranges: OnlineBookingTimeRange[];
}

export interface OnlineBookingConfig {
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
  createdAt?: string;
  updatedAt?: string;
}

export type OnlineBookingRequestStatus =
  | "pending_email"
  | "pending_approval"
  | "confirmed"
  | "rejected"
  | "cancelled_by_customer"
  | "expired";

export interface HomonymCandidateSummary {
  id: string;
  name: string;
  phone: string;
  email?: string;
}

export interface OnlineBookingRequest {
  id: string;
  ownerId: string;
  salonId: string;
  salonName: string;
  slug: string;
  serviceIds: string[];
  serviceNames: string[];
  totalPrice: number;
  staffName: string;
  requestedAnyStaff: boolean;
  date: string;
  time: string;
  durationMinutes: number;
  baseSlotDurationMinutes: number;
  firstName: string;
  lastName: string;
  customerFullName: string;
  customerEmail: string;
  customerPhone: string;
  notes?: string;
  status: OnlineBookingRequestStatus;
  holdExpiresAt?: string;
  customerId?: string;
  customerMatchStatus?:
    | "matched_email"
    | "matched_phone"
    | "matched_name_enriched"
    | "homonym_review"
    | "created_new";
  homonymCandidateIds?: string[];
  homonymCandidates?: HomonymCandidateSummary[];
  homonymResolved?: boolean;
  appointmentId?: string;
  rejectionReason?: string;
  emailVerifiedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt?: string;
}





