import React, { useEffect, useRef, useState } from "react";
import { Sparkles, ArrowRight, Megaphone } from "lucide-react";
import { useBusiness } from "../context/BusinessContext";
import { shouldShowDisplayAds } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import {
  COOKIE_CONSENT_CHANGED_EVENT,
  hasAdvertisingConsent,
  isExternalGoogleCmpActive,
} from "../lib/cookieConsent";

interface DisplayAdSlotProps {
  onUpgradeClick?: () => void;
}

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

export default function DisplayAdSlot({ onUpgradeClick }: DisplayAdSlotProps) {
  const { businessSettings, userRole } = useBusiness();
  const adPushedRef = useRef(false);
  const [adConsentGranted, setAdConsentGranted] = useState<boolean>(
    () => hasAdvertisingConsent() || isExternalGoogleCmpActive()
  );

  useEffect(() => {
    const syncConsent = () => {
      setAdConsentGranted(hasAdvertisingConsent() || isExternalGoogleCmpActive());
    };
    window.addEventListener(COOKIE_CONSENT_CHANGED_EVENT, syncConsent);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGED_EVENT, syncConsent);
  }, []);

  const isNativeApp = detectIsMobileApp();
  const showAds = shouldShowDisplayAds(businessSettings?.userPlan);

  const rawClientId = String((import.meta as any).env?.VITE_ADSENSE_CLIENT_ID || "").trim();
  const rawSlotId = String((import.meta as any).env?.VITE_ADSENSE_SLOT_ID || "").trim();
  // NEVER load Google AdSense inside native mobile WebView / App Store / Play Store apps
  // and ONLY load when GDPR advertising consent (or certified Google CMP) is active
  const hasAdSenseConfig =
    !isNativeApp &&
    showAds &&
    adConsentGranted &&
    rawClientId.startsWith("ca-pub-") &&
    /^\d+$/.test(rawSlotId);

  useEffect(() => {
    if (!hasAdSenseConfig) return;

    const scriptId = "sforbiciasmart-adsense-script";
    if (!document.getElementById(scriptId)) {
      const script = document.createElement("script");
      script.id = scriptId;
      script.async = true;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(rawClientId)}`;
      script.crossOrigin = "anonymous";
      document.head.appendChild(script);
    }

    if (!adPushedRef.current) {
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
        adPushedRef.current = true;
      } catch {
        // Ignore AdSense blocker or duplicate push warnings
      }
    }
  }, [hasAdSenseConfig, rawClientId]);

  // Strictly shown ONLY on the Free plan (completely hidden on Pro, Elite AI, and VIP)
  if (!showAds) {
    return null;
  }

  // Native Mobile App (iOS / Android): AdMob-ready discrete banner slot (zero AdSense scripts, zero prices/external checkout links)
  if (isNativeApp) {
    return (
      <aside
        aria-label="Spazio Sponsorizzato Piano Gratis"
        data-ad-provider="admob-ready"
        className="bg-white border border-slate-200/80 rounded-3xl p-4 shadow-2xs"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-slate-100 border border-slate-200/80 flex items-center justify-center text-slate-500 shrink-0">
            <Megaphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <span>Spazio Sponsorizzato</span>
              <span aria-hidden="true">·</span>
              <span>Piano Gratis</span>
            </div>
            <p className="text-xs font-semibold text-slate-600 leading-snug">
              Gli spazi pubblicitari non vengono mostrati sugli account con piano Pro o Elite AI attivo.
            </p>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Spazio Sponsorizzato Piano Gratis"
      className="bg-white border border-slate-200/80 rounded-3xl p-4 sm:p-5 shadow-2xs space-y-3"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-slate-100 border border-slate-200/80 flex items-center justify-center text-slate-600 shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
              <span>Spazio Pubblicitario</span>
              <span aria-hidden="true">·</span>
              <span>Visibile solo sul Piano Gratis</span>
            </div>
            <p className="text-xs sm:text-sm font-bold text-[#1a2035] leading-snug">
              Passa al piano Pro (da 18 €/mese) o Elite AI (da 35 €/mese) per rimuovere gli annunci da tutte le schermate
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Sblocchi Prenotazioni Online 24/7 con QR Code, collaboratori illimitati, Account Receptionist e Operatore, Cronologia Schede Tecniche, Prenotazione Vocale AI, Utile Netto &amp; Spese, Provvigioni, Lista d&apos;Attesa WhatsApp ed Excel illimitati.
            </p>
          </div>
        </div>

        {userRole === "owner" && onUpgradeClick ? (
          <button
            type="button"
            onClick={onUpgradeClick}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Rimuovi Pubblicità (da 18 €/m)</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        ) : (
          <span className="text-xs font-semibold text-slate-500 whitespace-nowrap shrink-0">
            Gestibile dal Titolare in Profilo &amp; Piani
          </span>
        )}
      </div>

      {hasAdSenseConfig && (
        <div className="pt-2 border-t border-slate-100 overflow-hidden">
          <ins
            className="adsbygoogle block w-full"
            data-ad-client={rawClientId}
            data-ad-slot={rawSlotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        </div>
      )}
    </aside>
  );
}
