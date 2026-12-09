import React from "react";
import { Lock, ArrowRight, Check } from "lucide-react";
import { detectIsMobileApp } from "../lib/platform";

interface PremiumGateProps {
  featureName: string;
  description: string;
  setCurrentTab?: (tab: string) => void;
}

export default function PremiumGate({
  featureName,
  description,
  setCurrentTab,
}: PremiumGateProps) {
  const isNativeApp = detectIsMobileApp();
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 text-center min-h-[500px] animate-pageFade">
      <div className="bg-white max-w-lg w-full border border-slate-200/80 rounded-3xl p-8 md:p-10 shadow-2xs relative overflow-hidden space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600 mx-auto shadow-2xs">
          <Lock className="w-8 h-8" />
        </div>

        <div className="space-y-2.5">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] text-[#1a3a8f] text-[10px] font-bold uppercase tracking-wider border border-[#1a3a8f]/10 shadow-2xs">
            Funzionalità Avanzata
          </span>
          <h3 className="text-2xl font-bold text-[#1a2035] tracking-tight leading-tight">
            {isNativeApp ? featureName : `Sblocca ${featureName}`}
          </h3>
          <p className="text-slate-500 text-xs sm:text-sm leading-relaxed max-w-md mx-auto">
            {description}
          </p>
        </div>

        <div className="border-t border-slate-100 pt-6">
          <div className="bg-slate-50/80 rounded-2xl p-5 text-left border border-slate-200/70">
            <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-3">
              {isNativeApp
                ? "Funzionalità incluse in questa sezione:"
                : "Vantaggi dei piani Pro (€20) & Elite AI (€40):"}
            </span>
            <ul className="space-y-2.5 text-xs text-slate-600">
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  Prenotazioni Online 24/7 con link dedicato e QR Code per ogni sede.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  {isNativeApp
                    ? "Gestione multi-sede e coordinamento operativo centralizzato."
                    : "Gestione fino a 3 sedi (Pro) o sedi illimitate (Elite AI)."}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  Clienti inattivi, Waitlist automatica WhatsApp e AI Up-selling.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>Reportistica di performance ed esportazioni Excel illimitate.</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  {isNativeApp
                    ? "Consulenza Look Studio AI con simulazione fotografica in poltrona."
                    : "Consulenza Look Studio AI (150 crediti/mese) inclusa nel piano Elite AI."}
                </span>
              </li>
            </ul>
          </div>
        </div>

        {isNativeApp ? (
          <p className="text-xs text-slate-500 font-semibold bg-slate-50/80 border border-slate-200/70 rounded-2xl px-4 py-3">
            Questa sezione non è attiva sul profilo attuale del tuo account.
          </p>
        ) : (
          setCurrentTab && (
            <button
              type="button"
              onClick={() => setCurrentTab("account_info")}
              className="w-full bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white font-bold uppercase tracking-wider py-3.5 px-6 rounded-2xl shadow-2xs transition-all flex items-center justify-center gap-2 cursor-pointer text-xs"
            >
              <span>Scopri i piani Pro &amp; Elite AI</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )
        )}
      </div>
    </div>
  );
}
