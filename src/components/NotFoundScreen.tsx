import React, { useEffect } from "react";
import { ArrowLeft, Home, Scissors } from "lucide-react";

interface NotFoundScreenProps {
  requestedPath: string;
  isAuthenticated: boolean;
  isNativeApp: boolean;
  onGoHome: () => void;
  onNavigatePath?: (path: string) => void;
}

export default function NotFoundScreen({
  requestedPath,
  isAuthenticated,
  isNativeApp,
  onGoHome,
  onNavigatePath,
}: NotFoundScreenProps) {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = "404 - Pagina non trovata | SforbiciaSmart";

    let robotsMeta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const prevRobots = robotsMeta?.getAttribute("content") ?? null;
    let createdMeta = false;

    if (!robotsMeta) {
      robotsMeta = document.createElement("meta");
      robotsMeta.setAttribute("name", "robots");
      document.head.appendChild(robotsMeta);
      createdMeta = true;
    }
    robotsMeta.setAttribute("content", "noindex, follow");

    return () => {
      document.title = prevTitle;
      if (robotsMeta) {
        if (createdMeta) {
          robotsMeta.remove();
        } else if (prevRobots !== null) {
          robotsMeta.setAttribute("content", prevRobots);
        }
      }
    };
  }, []);

  const primaryLabel = isNativeApp
    ? "Torna all'App"
    : isAuthenticated
      ? "Torna al Gestionale"
      : "Torna alla Home";

  const handleGoBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      onGoHome();
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f2f5] text-[#1a2035] flex flex-col items-center justify-center px-4 py-12 font-sans">
      <div className="w-full max-w-lg bg-white border border-slate-200/80 rounded-3xl p-8 sm:p-10 shadow-2xs text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] flex items-center justify-center mx-auto mb-6 shadow-2xs">
          <Scissors className="w-6 h-6" aria-hidden="true" />
        </div>

        <p className="text-5xl sm:text-6xl font-bold tracking-tight text-[#1a3a8f] tabular-nums leading-none mb-3">
          404
        </p>

        <h1 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight text-balance mb-3">
          Pagina non trovata
        </h1>

        <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-md mx-auto mb-5">
          L&apos;indirizzo che hai cercato non esiste oppure è stato spostato.
          Torna alla pagina principale per continuare a usare SforbiciaSmart.
        </p>

        {requestedPath && requestedPath !== "/" && (
          <p
            className="text-xs font-mono font-semibold text-slate-500 bg-slate-50 border border-slate-200/70 rounded-xl px-3 py-1.5 truncate max-w-sm mx-auto mb-7"
            title={requestedPath}
          >
            {requestedPath}
          </p>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={onGoHome}
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white text-xs font-bold uppercase tracking-wider px-6 py-2.5 rounded-2xl transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-2xs"
          >
            <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{primaryLabel}</span>
          </button>

          <button
            type="button"
            onClick={handleGoBack}
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 active:scale-[0.98] text-[#1a2035] border border-slate-200/90 text-xs font-bold uppercase tracking-wider px-5 py-2.5 rounded-2xl transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-2xs"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Pagina precedente</span>
          </button>
        </div>

        {!isNativeApp && onNavigatePath && (
          <nav
            aria-label="Link utili"
            className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-center gap-4 text-xs font-bold text-slate-500"
          >
            <button
              type="button"
              onClick={() => onNavigatePath("/guide")}
              className="hover:text-[#1a3a8f] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              Guide
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigatePath("/contatti")}
              className="hover:text-[#1a3a8f] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              Contatti
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigatePath("/privacy")}
              className="hover:text-[#1a3a8f] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              Privacy
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigatePath("/dpa")}
              className="hover:text-[#1a3a8f] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              DPA
            </button>
          </nav>
        )}
      </div>

      <p className="mt-6 text-xs font-medium text-slate-400">
        SforbiciaSmart · Gestionale per Saloni e Barber Shop
      </p>
    </div>
  );
}
