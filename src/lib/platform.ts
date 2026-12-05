/**
 * Detects whether the application is currently running inside a native mobile shell
 * (iOS App Store / Google Play Store via Capacitor, Cordova, or embedded WebView).
 *
 * Used to enforce Apple App Store (Guideline 3.1.3) and Google Play policies:
 * - Hide external Stripe checkout buttons, pricing amounts, and external billing links inside native apps
 * - Never load Google AdSense scripts inside native mobile apps (prevents AdSense account bans; AdMob handles native ads)
 */
export function detectIsMobileApp(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("platform") === "mobile" || params.get("app") === "true") {
      return true;
    }
  } catch {
    // Ignore URL parsing issues
  }

  const win = window as any;
  if (
    win.Capacitor?.isNativePlatform?.() ||
    win.Capacitor ||
    win.cordova ||
    win.ReactNativeWebView ||
    win.AndroidBridge ||
    win.webkit?.messageHandlers?.capacitor ||
    win.webkit?.messageHandlers?.bridge
  ) {
    return true;
  }

  const ua = navigator.userAgent || navigator.vendor || win.opera || "";
  // Do NOT treat social media in-app browsers (Instagram, Facebook FBAN/FBAV) as the native App Store / Play Store app
  if (/FBAN|FBAV|Instagram|Line\/|Twitter|LinkedInApp/i.test(ua)) {
    return false;
  }
  return /\bwv\b|Capacitor|Cordova/i.test(ua);
}
