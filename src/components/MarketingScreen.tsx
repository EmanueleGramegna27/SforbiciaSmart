import React, { useState, useEffect, useMemo, Suspense, lazy } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import {
  getPlanLimits,
  hasInactiveClientsAccess,
  hasLookStudioAccess,
  normalizePlanKey,
} from "../lib/plans";
import { Appointment } from "../types";
import {
  Sparkles,
  Timer,
  UserX,
  Lock,
  Scissors,
  Loader2,
  Star,
  TrendingUp,
  ArrowRight,
  Cake,
  WifiOff,
} from "lucide-react";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { detectIsMobileApp } from "../lib/platform";
import ScreenErrorBoundary from "./pwa/ScreenErrorBoundary";

const InactiveClientsManager = lazy(() => import("./InactiveClientsManager"));
const HairLookStudio = lazy(() => import("./HairLookStudio"));

interface MarketingScreenProps {
  setCurrentTab?: (tab: string) => void;
}

export default function MarketingScreen({ setCurrentTab }: MarketingScreenProps) {
  const { businessSettings, customers, ownerId, userRole, receptionistPermissions } = useBusiness();
  const isOnline = useNetworkStatus();
  const [activeTab, setActiveTab] = useState<"inactive" | "look_studio">("inactive");

  // Both Inactive Clients Recovery & AI Look Studio are exclusive to Elite AI (€40) / Unlimited
  const canUseInactiveClients = hasInactiveClientsAccess(businessSettings?.userPlan);
  const canUseLookStudio = hasLookStudioAccess(businessSettings?.userPlan);
  const hasFullMarketingAccess = canUseInactiveClients && canUseLookStudio;
  const canAccessLookStudioRole = userRole === "owner" || receptionistPermissions.canUseLookStudio;
  const normalizedPlan = normalizePlanKey(businessSettings?.userPlan);

  // Live teaser metric for Gratis & Pro users: count real inactive clients (>= 60 days without visit & no future booking)
  const [teaserAppointments, setTeaserAppointments] = useState<Appointment[]>([]);
  const [loadingTeaser, setLoadingTeaser] = useState(false);

  useEffect(() => {
    if (hasFullMarketingAccess || !ownerId) {
      setTeaserAppointments([]);
      return;
    }

    setLoadingTeaser(true);
    const q = query(collection(db, "appointments"), where("ownerId", "==", ownerId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Appointment));
        setTeaserAppointments(list);
        setLoadingTeaser(false);
      },
      () => {
        setLoadingTeaser(false);
      }
    );

    return () => unsub();
  }, [hasFullMarketingAccess, ownerId]);

  const liveInactiveTeaserCount = useMemo(() => {
    if (hasFullMarketingAccess || customers.length === 0) return 0;
    const nowMs = Date.now();
    const todayIso = new Date(nowMs).toISOString().split("T")[0];
    const thresholdDays = businessSettings?.inactivityDaysThreshold || 60;

    const appsByCustomer = new Map<string, Appointment[]>();
    teaserAppointments.forEach((app) => {
      if (app.status === "cancelled" || !app.customerId) return;
      const arr = appsByCustomer.get(app.customerId) || [];
      arr.push(app);
      appsByCustomer.set(app.customerId, arr);
    });

    let count = 0;
    customers.forEach((cust) => {
      const custApps = appsByCustomer.get(cust.id) || [];
      const hasFuture = custApps.some((a) => a.date > todayIso);
      if (hasFuture) return;

      const pastApps = custApps
        .filter((a) => a.date <= todayIso)
        .sort((a, b) => b.date.localeCompare(a.date));

      if (pastApps.length > 0 && pastApps[0].date) {
        const lastMs = new Date(pastApps[0].date + "T12:00:00").getTime();
        const daysInactive = Math.floor((nowMs - lastMs) / (1000 * 60 * 60 * 24));
        if (daysInactive >= thresholdDays) {
          count++;
        }
      } else if (cust.createdAt && typeof cust.createdAt === "string") {
        const createdMs = new Date(cust.createdAt).getTime();
        if (!isNaN(createdMs)) {
          const daysSinceCreated = Math.floor((nowMs - createdMs) / (1000 * 60 * 60 * 24));
          if (daysSinceCreated >= thresholdDays) {
            count++;
          }
        }
      }
    });

    return count;
  }, [hasFullMarketingAccess, customers, teaserAppointments, businessSettings?.inactivityDaysThreshold]);

  // Plan Gate with Live Data Teaser if user is on Free or Pro
  if (!hasFullMarketingAccess) {
    const currentPlanName = getPlanLimits(businessSettings?.userPlan).name;
    const isPro = normalizedPlan === "pro";
    const isNativeApp = detectIsMobileApp();

    return (
      <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn py-4 sm:py-6 px-1">
        <div className="text-center space-y-2.5">
          <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-200 text-xs font-bold">
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span>
              {isNativeApp
                ? "Suite Crescita & AI • Profilo Elite AI"
                : "Suite Crescita & Fatturato • Esclusiva Elite AI (€40/mese)"}
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
            Trasforma il Gestionale in un Motore di Incassi
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-2xl mx-auto leading-relaxed">
            {isNativeApp ? (
              <>
                Il tuo profilo attuale è <strong>{currentPlanName}</strong>. Questa suite include il recupero clienti inattivi su WhatsApp, le recensioni Google post check-out, gli auguri di compleanno e lo Specchio Virtuale Look AI per i profili <strong>Elite AI</strong>.
              </>
            ) : isPro ? (
              <>
                Con il tuo piano <strong>Pro</strong> hai già l'operatività perfetta. Passa a <strong>Elite AI (€40/mese)</strong> — solo <strong>+€0,65 al giorno</strong> — per recuperare i clienti inattivi su WhatsApp, scalare le recensioni Google e usare lo Specchio Virtuale Look AI.
              </>
            ) : (
              <>
                Il tuo piano attuale è <strong>{currentPlanName}</strong>. Passa a <strong>Elite AI (€40/mese)</strong> per attivare il recupero automatico dei clienti inattivi, l'Up-selling AI in cassa, le recensioni Google post check-out e lo Specchio Virtuale Look AI.
              </>
            )}
          </p>
        </div>

        {/* Live Data-Driven Teaser Banner */}
        <div className="bg-gradient-to-br from-[#1a3a8f] via-[#163380] to-[#0f2259] text-white rounded-3xl p-5 sm:p-7 shadow-lg shadow-blue-950/15 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/12 border border-white/20 flex items-center justify-center shrink-0">
              <UserX className="w-6 h-6 sm:w-7 sm:h-7 text-amber-300" />
            </div>
            <div className="space-y-1 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-300 block">
                Analisi Live del Tuo Salone
              </span>
              <h3 className="text-lg sm:text-xl font-bold tracking-tight">
                {loadingTeaser ? (
                  "Analisi clienti inattivi in corso..."
                ) : liveInactiveTeaserCount > 0 ? (
                  <>
                    Hai già <span className="text-amber-300 font-mono">{liveInactiveTeaserCount}</span>{" "}
                    {liveInactiveTeaserCount === 1 ? "cliente inattivo" : "clienti inattivi"} da oltre {businessSettings?.inactivityDaysThreshold || 60} giorni
                  </>
                ) : (
                  "Tieni sotto controllo i clienti che smettono di tornare"
                )}
              </h3>
              <p className="text-xs sm:text-sm text-blue-100/90 leading-relaxed">
                {liveInactiveTeaserCount > 0 && !isNativeApp
                  ? "Basta recuperare 1 solo cliente con una Promo Flash WhatsApp per ripagare l'intero abbonamento Elite AI del mese."
                  : "Appena un cliente supera la soglia di inattività che scegli tu, SforbiciaSmart prepara il messaggio WhatsApp con promo a scadenza in 1 clic."}
              </p>
            </div>
          </div>

          {!isNativeApp && userRole === "owner" && setCurrentTab && (
            <button
              type="button"
              onClick={() => setCurrentTab("account_info")}
              className="w-full sm:w-auto justify-center shrink-0 bg-amber-400 hover:bg-amber-300 text-[#1a2035] font-extrabold text-xs uppercase tracking-wider px-6 py-3.5 rounded-2xl shadow-md transition-all cursor-pointer flex items-center gap-2 active:scale-[0.98]"
            >
              <span>Sblocca Elite AI</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Complete Elite AI Growth Suite Breakdown */}
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-[#1a2035]">
                {isNativeApp
                  ? "Strumenti inclusi nel profilo Elite AI"
                  : "Cosa sblocchi subito con Elite AI (€40/mese • €35/m annuale)"}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Include tutto il profilo Pro + tutti gli strumenti automatici di marketing, fidelizzazione e AI.
              </p>
            </div>
            {!isNativeApp && (
              <span className="self-start sm:self-auto inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                Si ripaga con 1 solo cliente
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-left">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1a2035]">
                <UserX className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                <span>Recupero Clienti Inattivi & Promo Flash WA</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Individua automaticamente chi non torna da X giorni e invia promozioni a tempo limitato su WhatsApp con countdown e tracciamento recuperi.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200/70 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1a2035]">
                <Scissors className="w-4 h-4 text-amber-600 shrink-0" />
                <span>AI Consulenza Look (150 crediti/mese)</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Mostra alla cliente l'anteprima realistica Prima & Dopo di taglio, piega o balayage direttamente in poltrona per vendere servizi tecnici ad alto margine.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1a2035]">
                <Star className="w-4 h-4 text-amber-500 shrink-0" />
                <span>Email Recensioni Google + Compleanni</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Invito recensione Google specifico per ogni sede subito dopo il check-out + email auguri di compleanno con omaggio personalizzato.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1a2035]">
                <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>AI Up-selling in Cassa + Sedi Illimitate</span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Consigli intelligenti sui prodotti home-care da proporre al check-out in base allo storico cliente, oltre a sedi operative illimitate.
              </p>
            </div>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            {isNativeApp ? (
              <div className="w-full sm:w-auto bg-slate-50 border border-slate-200 rounded-2xl px-5 py-3 text-xs font-semibold text-slate-600 flex items-center justify-center gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Funzionalità non attiva sul profilo attuale del tuo account.</span>
              </div>
            ) : userRole === "owner" && setCurrentTab ? (
              <button
                type="button"
                onClick={() => setCurrentTab("account_info")}
                className="w-full sm:w-auto bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-2xl px-7 py-3.5 text-xs font-bold uppercase tracking-wider transition shadow-sm shadow-[#1a3a8f]/20 cursor-pointer flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>Attiva Piano Elite AI (€40/mese)</span>
              </button>
            ) : (
              <div className="w-full sm:w-auto bg-slate-50 border border-slate-200 rounded-2xl px-5 py-3 text-xs font-semibold text-slate-600 flex items-center justify-center gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Funzione inclusa nel piano Elite AI — chiedi al titolare di attivarla.</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn max-w-7xl mx-auto pb-12" id="marketing-screen">
      {/* Header Responsive PC, Tablet & Smartphone */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200/70 pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15 text-xs font-semibold tracking-wide">
              <Sparkles className="w-3.5 h-3.5 text-[#1a3a8f]" />
              <span>Strumenti di Crescita & AI ({getPlanLimits(businessSettings?.userPlan).name})</span>
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
            Recupero Clienti & Consulenza Look AI
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl">
            Monitora i clienti inattivi con promozioni a tempo limitato su WhatsApp e simula in poltrona il nuovo taglio o colore prima di eseguirlo.
          </p>
        </div>

        {/* Segmented Control / Tab Bar */}
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-2xl w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar border border-slate-200/60 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("inactive")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "inactive"
                ? "bg-white text-[#1a2035] shadow-xs font-bold"
                : "text-slate-600 hover:text-[#1a2035]"
            }`}
          >
            <Timer className={`w-4 h-4 shrink-0 ${activeTab === "inactive" ? "text-[#1a3a8f]" : "text-slate-400"}`} />
            <span>Clienti Inattivi & Promo</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("look_studio")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "look_studio"
                ? "bg-white text-[#1a2035] shadow-xs font-bold"
                : "text-slate-600 hover:text-[#1a2035]"
            }`}
          >
            {canAccessLookStudioRole ? (
              <Scissors className={`w-4 h-4 shrink-0 ${activeTab === "look_studio" ? "text-[#1a3a8f]" : "text-slate-400"}`} />
            ) : (
              <Lock className="w-3.5 h-3.5 shrink-0 text-amber-500" />
            )}
            <span>AI Consulenza Look (Foto)</span>
          </button>
        </div>
      </div>

      {!isOnline && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200/80 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
          <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Sei offline:</strong> puoi consultare l'elenco clienti inattivi e le tue impostazioni salvate in locale. Le generazioni <strong>Look AI</strong> e l'invio di messaggi richiedono una connessione internet attiva.
          </p>
        </div>
      )}

      {/* Vista 1: Clienti Inattivi & Promo a Tempo Limitato (wa.me) */}
      {activeTab === "inactive" && (
        <ScreenErrorBoundary
          resetKey="marketing-inactive"
          sectionLabel="Clienti Inattivi & Promo"
          onGoHome={setCurrentTab ? () => setCurrentTab("dashboard") : undefined}
        >
          <Suspense
            fallback={
              <div className="py-12 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#1a3a8f]" />
                <span>Caricamento modulo Clienti Inattivi...</span>
              </div>
            }
          >
            <InactiveClientsManager />
          </Suspense>
        </ScreenErrorBoundary>
      )}

      {/* Vista 2: AI Consulenza Look (Foto Taglio & Colore) */}
      {activeTab === "look_studio" && (
        canAccessLookStudioRole ? (
          <ScreenErrorBoundary
            resetKey="marketing-look-studio"
            sectionLabel="AI Consulenza Look"
            onGoHome={setCurrentTab ? () => setCurrentTab("dashboard") : undefined}
          >
            <Suspense
              fallback={
                <div className="py-12 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-[#1a3a8f]" />
                  <span>Caricamento Look Studio AI...</span>
                </div>
              }
            >
              <HairLookStudio />
            </Suspense>
          </ScreenErrorBoundary>
        ) : (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-8 sm:p-10 text-center max-w-xl mx-auto shadow-2xs space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-600 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-[#1a2035] tracking-tight">
                Accesso AI Consulenza Look non abilitato
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                Lo Specchio Virtuale Look AI utilizza i crediti mensili del salone (150/mese) ed è riservato al Titolare salvo delega esplicita. Chiedi al Titolare di abilitare il permesso <strong>AI Consulenza Look</strong> nella scheda <strong>Team</strong>.
              </p>
            </div>
          </div>
        )
      )}
    </div>
  );
}
