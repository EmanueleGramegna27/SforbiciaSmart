import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";

export type NotificationType = "success" | "error" | "warning" | "info";

export interface ToastAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface ToastItem {
  id: string;
  type: NotificationType;
  title?: string;
  message: string;
  action?: ToastAction;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "warning" | "danger" | "primary";
}

interface NotificationContextValue {
  notify: (options: {
    type?: NotificationType;
    title?: string;
    message: string;
    durationMs?: number;
    action?: ToastAction;
  }) => void;
  showSuccess: (message: string, title?: string, action?: ToastAction) => void;
  showError: (message: string, title?: string) => void;
  showWarning: (message: string, title?: string) => void;
  showInfo: (message: string, title?: string, action?: ToastAction) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | undefined>(undefined);

export function useNotification(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error("useNotification must be used within a NotificationProvider");
  }
  return ctx;
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
  } | null>(null);

  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const dismissToast = useCallback((id: string) => {
    if (timersRef.current[id]) {
      clearTimeout(timersRef.current[id]);
      delete timersRef.current[id];
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    ({
      type = "info",
      title,
      message,
      durationMs = 5500,
      action,
    }: {
      type?: NotificationType;
      title?: string;
      message: string;
      durationMs?: number;
      action?: ToastAction;
    }) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-2), { id, type, title, message, action }]);

      if (durationMs > 0) {
        timersRef.current[id] = setTimeout(() => {
          dismissToast(id);
        }, durationMs);
      }
    },
    [dismissToast]
  );

  const showSuccess = useCallback(
    (message: string, title?: string, action?: ToastAction) =>
      notify({ type: "success", title, message, action }),
    [notify]
  );

  const showError = useCallback(
    (message: string, title?: string) =>
      notify({ type: "error", title: title || "Operazione non riuscita", message, durationMs: 7000 }),
    [notify]
  );

  const showWarning = useCallback(
    (message: string, title?: string) =>
      notify({ type: "warning", title: title || "Attenzione", message, durationMs: 6500 }),
    [notify]
  );

  const showInfo = useCallback(
    (message: string, title?: string, action?: ToastAction) =>
      notify({ type: "info", title, message, action }),
    [notify]
  );

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ options, resolve });
    });
  }, []);

  const handleConfirmResult = useCallback(
    (result: boolean) => {
      if (confirmState) {
        confirmState.resolve(result);
        setConfirmState(null);
      }
    },
    [confirmState]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && confirmState) {
        handleConfirmResult(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmState, handleConfirmResult]);

  useEffect(() => {
    return () => {
      Object.keys(timersRef.current).forEach((id) => clearTimeout(timersRef.current[id]));
    };
  }, []);

  const getToastStyles = (type: NotificationType) => {
    switch (type) {
      case "success":
        return {
          container: "bg-white border-emerald-200 text-[#1a2035]",
          iconWrap: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
          Icon: CheckCircle2,
          label: "Conferma",
        };
      case "error":
        return {
          container: "bg-white border-rose-200 text-[#1a2035]",
          iconWrap: "bg-rose-50 text-rose-700 border-rose-200/80",
          Icon: XCircle,
          label: "Errore",
        };
      case "warning":
        return {
          container: "bg-white border-amber-200 text-[#1a2035]",
          iconWrap: "bg-amber-50 text-amber-700 border-amber-200/80",
          Icon: AlertTriangle,
          label: "Avviso",
        };
      default:
        return {
          container: "bg-white border-slate-200 text-[#1a2035]",
          iconWrap: "bg-[#eef2ff] text-[#1a3a8f] border-[#1a3a8f]/15",
          Icon: Info,
          label: "Informazione",
        };
    }
  };

  return (
    <NotificationContext.Provider
      value={{ notify, showSuccess, showError, showWarning, showInfo, confirm }}
    >
      {children}

      {/* Non-blocking In-App Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 z-[10000] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
        >
          {toasts.map((toast) => {
            const { container, iconWrap, Icon, label } = getToastStyles(toast.type);
            return (
              <div
                key={toast.id}
                role={toast.type === "error" ? "alert" : "status"}
                className={`pointer-events-auto rounded-2xl border p-3.5 shadow-lg flex items-start gap-3 transition-all animate-fadeIn ${container}`}
              >
                <div className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${iconWrap}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-bold text-[#1a2035]">
                    {toast.title || label}
                  </p>
                  <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed break-words">
                    {toast.message}
                  </p>
                  {toast.action && (
                    <div className="pt-1">
                      {toast.action.href ? (
                        <a
                          href={toast.action.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => dismissToast(toast.id)}
                          className="inline-flex items-center text-xs font-bold text-[#1a3a8f] hover:underline"
                        >
                          {toast.action.label}
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            toast.action?.onClick?.();
                            dismissToast(toast.id);
                          }}
                          className="inline-flex items-center text-xs font-bold text-[#1a3a8f] hover:underline cursor-pointer"
                        >
                          {toast.action.label}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Chiudi notifica"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Accessible In-App Confirmation Dialog */}
      {confirmState && (
        <div
          className="fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
        >
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
                  confirmState.options.tone === "danger"
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : confirmState.options.tone === "warning"
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : "bg-[#eef2ff] text-[#1a3a8f] border-[#1a3a8f]/15"
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3 id="confirm-dialog-title" className="text-base font-bold text-[#1a2035]">
                  {confirmState.options.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                  {confirmState.options.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleConfirmResult(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer min-h-[40px]"
              >
                {confirmState.options.cancelLabel || "Annulla"}
              </button>
              <button
                type="button"
                onClick={() => handleConfirmResult(true)}
                className={`px-5 py-2.5 rounded-xl text-white text-xs font-bold transition-colors cursor-pointer min-h-[40px] ${
                  confirmState.options.tone === "danger"
                    ? "bg-rose-600 hover:bg-rose-700"
                    : confirmState.options.tone === "warning"
                    ? "bg-amber-600 hover:bg-amber-700"
                    : "bg-[#1a3a8f] hover:bg-[#132c6e]"
                }`}
              >
                {confirmState.options.confirmLabel || "Conferma"}
              </button>
            </div>
          </div>
        </div>
      )}
    </NotificationContext.Provider>
  );
}
