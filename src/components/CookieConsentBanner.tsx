import React, { useEffect, useState } from "react";
import { Cookie, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import {
  getCookieConsent,
  saveCookieConsent,
  isExternalGoogleCmpActive,
  OPEN_COOKIE_PREFERENCES_EVENT,
} from "../lib/cookieConsent";
import { detectIsMobileApp } from "../lib/platform";

export default function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const [advertisingEnabled, setAdvertisingEnabled] = useState(false);

  useEffect(() => {
    // Native iOS / Android apps use platform-native consent (AdMob UMP / ATT), not web cookie banners
    if (detectIsMobileApp()) return;

    const existing = getCookieConsent();
    if (existing) {
      setAdvertisingEnabled(existing.advertising);
    } else if (!isExternalGoogleCmpActive()) {
      // Delay slightly so initial page paint feels effortless
      const timer = window.setTimeout(() => {
        if (!isExternalGoogleCmpActive() && !getCookieConsent()) {
          setVisible(true);
        }
      }, 450);
      return () => window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    const handleOpenPreferences = () => {
      if (detectIsMobileApp()) return;
      const current = getCookieConsent();
      setAdvertisingEnabled(Boolean(current?.advertising));
      setShowCustomize(true);
      setVisible(true);
    };
    window.addEventListener(OPEN_COOKIE_PREFERENCES_EVENT, handleOpenPreferences);
    return () => window.removeEventListener(OPEN_COOKIE_PREFERENCES_EVENT, handleOpenPreferences);
  }, []);

  if (!visible) return null;

  const handleAcceptAll = () => {
    saveCookieConsent(true);
    setAdvertisingEnabled(true);
    setShowCustomize(false);
    setVisible(false);
  };

  const handleRejectNonEssential = () => {
    saveCookieConsent(false);
    setAdvertisingEnabled(false);
    setShowCustomize(false);
    setVisible(false);
  };

  const handleSaveCustom = () => {
    saveCookieConsent(advertisingEnabled);
    setShowCustomize(false);
    setVisible(false);
  };

  const openCookiePolicy = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    window.history.pushState({}, "", "/cookie");
    window.dispatchEvent(new CustomEvent("sforbicia:navigate"));
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Preferenze Cookie e Privacy"
      className="fixed bottom-3 inset-x-3 sm:bottom-5 sm:left-auto sm:right-5 sm:max-w-[440px] z-[95] animate-fadeIn"
    >
      <div className="bg-white border border-slate-200/90 rounded-3xl shadow-2xl shadow-slate-900/15 p-4 sm:p-5 space-y-3.5 text-[#1a2035]">
        {/* Header + Garante-compliant Close (X) = Essential Only */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center shrink-0 border border-[#1a3a8f]/15">
              <Cookie className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#1a2035] leading-tight">
                Rispettiamo la tua privacy
              </h3>
              <p className="text-[11px] text-slate-600">
                Preferenze Cookie · GDPR UE 2016/679
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRejectNonEssential}
            aria-label="Chiudi e mantieni solo i cookie tecnici essenziali"
            title="Chiudi mantenendo solo i cookie essenziali"
            className="p-1.5 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Concise Italian explanation */}
        <p className="text-xs text-slate-600 leading-relaxed">
          Usiamo cookie tecnici essenziali per il funzionamento sicuro del gestionale e, solo con il tuo consenso, cookie pubblicitari sul Piano Gratis. Puoi modificare la scelta in qualsiasi momento dalla{" "}
          <a
            href="/cookie"
            onClick={openCookiePolicy}
            className="text-[#1a3a8f] font-semibold underline hover:text-[#132c6e]"
          >
            Cookie Policy
          </a>
          .
        </p>

        {/* Optional granular customization panel */}
        {showCustomize && (
          <div className="space-y-2 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-200/70">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1a2035] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Cookie tecnici essenziali</span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Accesso sicuro, sessione e preferenze operative del salone.
                </p>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg shrink-0">
                Sempre attivi
              </span>
            </div>

            <label className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-200/70 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1a2035]">
                  Cookie pubblicitari (solo Piano Gratis)
                </div>
                <p className="text-[11px] text-slate-600">
                  Mostra annunci pertinenti sul Piano Gratis (disattivati su Pro ed Elite AI).
                </p>
              </div>
              <input
                type="checkbox"
                checked={advertisingEnabled}
                onChange={(e) => setAdvertisingEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#1a3a8f] rounded cursor-pointer shrink-0"
              />
            </label>
          </div>
        )}

        {/* Action buttons: equal visual weight for Reject / Accept per Italian Garante guidelines */}
        {showCustomize ? (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleRejectNonEssential}
              className="min-h-[42px] px-3 py-2 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-[#1a2035] text-xs font-bold transition-colors cursor-pointer"
            >
              Solo essenziali
            </button>
            <button
              type="button"
              onClick={handleSaveCustom}
              className="min-h-[42px] px-3 py-2 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Salva preferenze
            </button>
          </div>
        ) : (
          <div className="space-y-2 pt-0.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleRejectNonEssential}
                className="min-h-[42px] px-3 py-2 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-[#1a2035] text-xs font-bold transition-colors cursor-pointer"
              >
                Solo essenziali
              </button>
              <button
                type="button"
                onClick={handleAcceptAll}
                className="min-h-[42px] px-3 py-2 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Accetta tutti
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowCustomize(true)}
              className="w-full py-1.5 text-[11px] font-semibold text-slate-600 hover:text-[#1a3a8f] flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Personalizza preferenze</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
