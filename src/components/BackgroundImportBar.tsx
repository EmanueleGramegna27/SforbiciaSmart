import React, { useState } from "react";
import { Loader2, CheckCircle2, AlertTriangle, XCircle, X, ChevronDown, ChevronUp } from "lucide-react";
import { useBackgroundImport } from "../context/ImportContext";

export default function BackgroundImportBar() {
  const { job, dismissJob } = useBackgroundImport();
  const [expanded, setExpanded] = useState(false);

  if (!job) return null;

  const isRunning = job.status === "running";
  const isSuccess = job.status === "success";
  const isWarning = job.status === "warning";
  const isError = job.status === "error";

  const hasDetails =
    (job.notes && job.notes.length > 0) || Boolean(job.errorCause) || Boolean(job.errorSolution);

  const containerTone = isRunning
    ? "bg-white/95 border-[#1a3a8f]/25 text-[#1a2035]"
    : isSuccess
      ? "bg-emerald-50/95 border-emerald-200 text-emerald-950"
      : isWarning
        ? "bg-amber-50/95 border-amber-200 text-amber-950"
        : "bg-rose-50/95 border-rose-200 text-rose-950";

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[1100] w-[calc(100%-24px)] max-w-md pointer-events-none"
    >
      <div
        className={`pointer-events-auto rounded-2xl border shadow-lg backdrop-blur-md px-3.5 py-2.5 transition-all animate-fadeIn ${containerTone}`}
      >
        <div className="flex items-center gap-2.5">
          {/* Status Icon */}
          <div className="shrink-0">
            {isRunning && <Loader2 className="w-4 h-4 text-[#1a3a8f] animate-spin" />}
            {isSuccess && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
            {isWarning && <AlertTriangle className="w-4 h-4 text-amber-600" />}
            {isError && <XCircle className="w-4 h-4 text-rose-600" />}
          </div>

          {/* Main Compact Status */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold truncate">
                {isRunning
                  ? `Import ${job.label} · ${job.percent}%`
                  : isError
                    ? `Errore import ${job.label}`
                    : `Import ${job.label}`}
              </span>
              {isRunning && job.total > 0 && (
                <span className="text-[10px] font-mono font-bold text-[#1a3a8f] shrink-0">
                  {job.processed}/{job.total}
                </span>
              )}
            </div>

            <p className="text-[11px] opacity-80 truncate leading-tight mt-0.5">
              {isRunning
                ? `${job.phaseText} · Puoi continuare a usare l'app`
                : isError
                  ? job.errorCause
                  : job.phaseText}
            </p>

            {/* Slim Progress Track while Running */}
            {isRunning && (
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#1a3a8f] transition-all duration-200 ease-out"
                  style={{ width: `${Math.max(6, Math.min(100, job.percent))}%` }}
                />
              </div>
            )}
          </div>

          {/* Expand Details Toggle (when warnings or error solution exist) */}
          {!isRunning && hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="p-1 rounded-lg hover:bg-black/5 transition-colors cursor-pointer shrink-0"
              title={expanded ? "Nascondi dettagli" : "Mostra dettagli"}
              aria-label={expanded ? "Nascondi dettagli" : "Mostra dettagli"}
            >
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Close Button (only after completion/error) */}
          {!isRunning && (
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                dismissJob();
              }}
              className="p-1 rounded-lg hover:bg-black/5 transition-colors cursor-pointer shrink-0"
              title="Chiudi"
              aria-label="Chiudi notifica importazione"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Always show concise error cause + solution on error, or expandable notes on warning */}
        {!isRunning && (isError || expanded) && hasDetails && (
          <div className="mt-2 pt-2 border-t border-black/10 space-y-1 text-[11px] leading-snug">
            {job.errorCause && (
              <p>
                <strong className="font-bold">Motivo:</strong> {job.errorCause}
              </p>
            )}
            {job.errorSolution && (
              <p>
                <strong className="font-bold">Soluzione:</strong> {job.errorSolution}
              </p>
            )}
            {job.notes.map((note, idx) => (
              <p key={idx} className="opacity-90">
                • {note}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
