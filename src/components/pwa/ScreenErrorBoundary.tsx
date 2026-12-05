import React from "react";
import { WifiOff, RefreshCw, Home, AlertTriangle } from "lucide-react";

interface ScreenErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  onGoHome?: () => void;
  sectionLabel?: string;
}

interface ScreenErrorBoundaryState {
  hasError: boolean;
  isOfflineError: boolean;
  errorMessage: string;
}

export class ScreenErrorBoundary extends React.Component<
  ScreenErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  declare props: ScreenErrorBoundaryProps;
  declare state: ScreenErrorBoundaryState;
  declare setState: (
    state:
      | ScreenErrorBoundaryState
      | Partial<ScreenErrorBoundaryState>
      | ((prevState: ScreenErrorBoundaryState) => ScreenErrorBoundaryState | Partial<ScreenErrorBoundaryState>)
  ) => void;

  constructor(props: ScreenErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      isOfflineError: false,
      errorMessage: "",
    };
  }

  static getDerivedStateFromError(error: unknown): ScreenErrorBoundaryState {
    const rawMsg = error instanceof Error ? error.message : String(error || "");
    const lower = rawMsg.toLowerCase();
    const isChunkOrNetwork =
      (typeof navigator !== "undefined" && !navigator.onLine) ||
      lower.includes("failed to fetch dynamically imported module") ||
      lower.includes("importing a module script failed") ||
      lower.includes("chunkloaderror") ||
      lower.includes("loading chunk") ||
      lower.includes("networkerror") ||
      lower.includes("load failed");

    return {
      hasError: true,
      isOfflineError: isChunkOrNetwork,
      errorMessage: rawMsg,
    };
  }

  componentDidCatch(error: unknown) {
    console.warn("[ScreenErrorBoundary] Caught screen loading error:", error);
  }

  componentDidUpdate(prevProps: ScreenErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, isOfflineError: false, errorMessage: "" });
    }
  }

  handleRetry = () => {
    const isOnline = typeof navigator === "undefined" ? true : navigator.onLine;
    if (this.state.isOfflineError && isOnline) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, isOfflineError: false, errorMessage: "" });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const currentlyOffline = typeof navigator !== "undefined" && !navigator.onLine;

    return (
      <div className="min-h-[45vh] flex items-center justify-center p-4 animate-fadeIn">
        <div className="w-full max-w-md bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-sm text-center space-y-5">
          <div
            className={`w-14 h-14 rounded-2xl mx-auto flex items-center justify-center border ${
              currentlyOffline || this.state.isOfflineError
                ? "bg-amber-50 border-amber-200/80 text-amber-600"
                : "bg-rose-50 border-rose-200/80 text-rose-600"
            }`}
          >
            {currentlyOffline || this.state.isOfflineError ? (
              <WifiOff className="w-7 h-7" />
            ) : (
              <AlertTriangle className="w-7 h-7" />
            )}
          </div>

          <div className="space-y-1.5">
            <h3 className="text-lg font-bold text-[#1a2035] tracking-tight">
              {currentlyOffline
                ? "Sezione non ancora salvata offline"
                : this.state.isOfflineError
                ? "Aggiornamento sezione necessario"
                : "Impossibile aprire questa sezione"}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              {currentlyOffline
                ? `Sei attualmente offline e ${this.props.sectionLabel ? `la sezione "${this.props.sectionLabel}"` : "questa sezione"} richiede una breve connessione per il primo caricamento. Le altre sezioni (Dashboard, Agenda, Clienti) restano attive.`
                : "Si è verificato un problema momentaneo nel caricamento del modulo. Puoi riprovare subito senza perdere alcun dato."}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="w-full sm:w-auto px-5 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{currentlyOffline ? "Riprova" : "Ricarica Sezione"}</span>
            </button>

            {this.props.onGoHome && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, isOfflineError: false, errorMessage: "" });
                  this.props.onGoHome?.();
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Home className="w-4 h-4" />
                <span>Torna alla Dashboard</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

export default ScreenErrorBoundary;
