export interface CookieConsentState {
  version: number;
  essential: true;
  advertising: boolean;
  updatedAt: string;
}

const CONSENT_STORAGE_KEY = "sforbicia_cookie_consent_v1";
const CONSENT_VERSION = 1;

export const COOKIE_CONSENT_CHANGED_EVENT = "sforbicia:cookie-consent-changed";
export const OPEN_COOKIE_PREFERENCES_EVENT = "sforbicia:open-cookie-preferences";

export function getCookieConsent(): CookieConsentState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.version === CONSENT_VERSION &&
      typeof parsed.advertising === "boolean"
    ) {
      return {
        version: CONSENT_VERSION,
        essential: true,
        advertising: parsed.advertising,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function hasAdvertisingConsent(): boolean {
  const consent = getCookieConsent();
  return Boolean(consent?.advertising);
}

export function saveCookieConsent(advertising: boolean): CookieConsentState {
  const next: CookieConsentState = {
    version: CONSENT_VERSION,
    essential: true,
    advertising,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_CHANGED_EVENT, { detail: next }));
  }
  return next;
}

export function openCookiePreferences(): void {
  if (typeof window === "undefined") return;
  // If Google's official AdSense CMP (Funding Choices / Privacy & Messaging) is active, open it directly
  const win = window as any;
  if (typeof win.googlefc?.showRevocationMessage === "function") {
    try {
      win.googlefc.showRevocationMessage();
      return;
    } catch {
      // Fallback to local modal below
    }
  }
  window.dispatchEvent(new CustomEvent(OPEN_COOKIE_PREFERENCES_EVENT));
}

/**
 * Returns true if Google's official certified CMP (AdSense Privacy & Messaging / TCF v2.2)
 * is active on the page, so the built-in lightweight banner yields automatically without showing duplicates.
 */
export function isExternalGoogleCmpActive(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as any;
  const flag = String((import.meta as any).env?.VITE_GOOGLE_CMP_ACTIVE || "").trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  return typeof win.__tcfapi === "function" || typeof win.googlefc?.callbackQueue !== "undefined";
}
