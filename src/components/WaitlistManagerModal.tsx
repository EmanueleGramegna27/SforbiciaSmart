import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "../context/BusinessContext";
import { doc, deleteDoc } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { WaitlistEntry } from "../types";
import { 
  X, 
  Clock, 
  Store, 
  Trash2, 
  Plus, 
  Search, 
  Timer, 
  CheckCircle2, 
  XCircle, 
  CalendarCheck,
  Send,
  HelpCircle,
  Filter
} from "lucide-react";

interface WaitlistManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  waitlistEntries: WaitlistEntry[];
  onOpenNewWaitlistModal: () => void;
}

export default function WaitlistManagerModal({
  isOpen,
  onClose,
  waitlistEntries,
  onOpenNewWaitlistModal,
}: WaitlistManagerModalProps) {
  const { salons, customers } = useBusiness();
  const [selectedSalonId, setSelectedSalonId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"waiting" | "offered" | "history">("waiting");
  const [now, setNow] = useState(() => Date.now());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const salonsMap = useMemo(() => {
    const map: Record<string, string> = {};
    salons.forEach((s) => {
      map[s.id] = s.name;
    });
    return map;
  }, [salons]);

  // Enrich waitlist entries with live customer data from rubrica (Single Source of Truth)
  const liveWaitlistEntries = useMemo(() => {
    return waitlistEntries.map((entry) => {
      const byId = customers.find((c) => c.id === entry.customerId);
      const byName = !byId
        ? customers.find(
            (c) =>
              (!c.salonId || c.salonId === entry.salonId) &&
              c.name.trim().toLowerCase() === (entry.customerName || "").trim().toLowerCase()
          )
        : undefined;
      const liveCust = byId || byName;
      if (!liveCust) return entry;
      return {
        ...entry,
        customerId: liveCust.id,
        customerName: liveCust.name || entry.customerName,
        customerPhone: liveCust.phone || entry.customerPhone,
      };
    });
  }, [waitlistEntries, customers]);

  const filteredEntries = useMemo(() => {
    return liveWaitlistEntries.filter((entry) => {
      if (selectedSalonId !== "all" && entry.salonId !== selectedSalonId) return false;
      if (activeTab === "waiting" && entry.status !== "waiting") return false;
      if (activeTab === "offered" && entry.status !== "offered") return false;
      if (activeTab === "history" && (entry.status === "waiting" || entry.status === "offered")) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = entry.customerName.toLowerCase().includes(q);
        const matchPhone = entry.customerPhone.includes(q);
        const matchService = entry.serviceName.toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchService) return false;
      }
      return true;
    });
  }, [liveWaitlistEntries, selectedSalonId, activeTab, searchQuery]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, "waitlist", id));
      setConfirmDeleteId(null);
    } catch (err: any) {
      console.error("Error deleting waitlist entry:", err);
      handleFirestoreError(err, OperationType.DELETE, `waitlist/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  if (!isOpen) return null;

  const waitingCount = waitlistEntries.filter((w) => w.status === "waiting").length;
  const offeredCount = waitlistEntries.filter((w) => w.status === "offered").length;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center p-3 sm:p-6 pt-8 sm:pt-14 bg-slate-950/60 backdrop-blur-xs animate-fadeIn overflow-y-auto"
      onClick={onClose}
    >
      <div 
        className="bg-white border border-slate-200/80 rounded-3xl shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[85vh] animate-scaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center border border-[#1a3a8f]/10 shadow-2xs shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[10px] text-[#1a3a8f] font-bold uppercase tracking-wider block">
                Gestione Richieste
              </span>
              <h3 className="text-sm sm:text-base font-bold text-[#1a2035] leading-tight truncate">
                Lista d'Attesa & Anticipi Saloni
              </h3>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNewWaitlistModal();
              }}
              className="bg-[#1a3a8f] hover:bg-[#132c6e] text-white px-3 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Nuova Richiesta</span>
              <span className="sm:hidden">Nuova</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filters and Tabs Bar */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-100 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          {/* Tabs */}
          <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-2xl overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveTab("waiting")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "waiting"
                  ? "bg-white text-[#1a3a8f] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              In Coda ({waitingCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("offered")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap ${
                activeTab === "offered"
                  ? "bg-white text-amber-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>Offerte in Corso</span>
              {offeredCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "history"
                  ? "bg-white text-slate-800 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Storico Risolti
            </button>
          </div>

          {/* Sede selector & Search */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              value={selectedSalonId}
              onChange={(e) => setSelectedSalonId(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 outline-none cursor-pointer flex-1 sm:flex-none min-w-0"
            >
              <option value="all">Tutti i Saloni</option>
              {salons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <div className="relative flex-1 sm:flex-none">
              <input
                type="text"
                placeholder="Cerca cliente..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 pl-7 text-xs font-medium text-slate-700 outline-none w-full sm:w-44 focus:ring-1 focus:ring-[#1a3a8f]/30"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-2.5" />
            </div>
          </div>
        </div>

        {/* List Content */}
        <div className="overflow-y-auto p-6 space-y-3 flex-1 text-xs">
          {filteredEntries.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-400 mx-auto">
                <Clock className="w-6 h-6" />
              </div>
              <p className="text-slate-700 font-bold text-sm">
                Nessuna richiesta in questa sezione
              </p>
              <p className="text-slate-400 text-xs">
                {activeTab === "waiting"
                  ? "Non ci sono clienti in attesa di un posto libero."
                  : activeTab === "offered"
                  ? "Nessuna proposta WhatsApp con timer attualmente aperta."
                  : "Nessun record nello storico recente."}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredEntries.map((item, idx) => {
                const isOffered = item.status === "offered";
                const expiresTime = item.offeredExpiresAt ? new Date(item.offeredExpiresAt).getTime() : 0;
                const remainingSec = Math.max(0, Math.floor((expiresTime - now) / 1000));
                const mins = Math.floor(remainingSec / 60);
                const secs = remainingSec % 60;
                const isExpired = isOffered && remainingSec === 0;

                return (
                  <div 
                    key={item.id}
                    className="bg-white border border-slate-200/80 rounded-2xl p-4 hover:border-slate-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 text-sm">
                          {item.customerName}
                        </span>
                        <span className="font-mono text-slate-500 text-[11px]">
                          {item.customerPhone}
                        </span>
                        <span className="bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/10 px-2 py-0.5 rounded-full text-[10px] font-bold">
                          {salonsMap[item.salonId] || "Sede"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-slate-600 text-[11px]">
                        <span>✂️ <strong>{item.serviceName}</strong> ({item.serviceDuration} min)</span>
                        <span>•</span>
                        <span>📅 Per il <strong>{item.preferredDate}</strong> alle <strong>{item.preferredTime}</strong> (±{item.toleranceMinutes}m)</span>
                      </div>

                      {item.linkedAppointmentId && (
                        <div className="flex items-center gap-1.5 text-indigo-700 text-[10.5px] font-semibold mt-1">
                          <CalendarCheck className="w-3.5 h-3.5 text-indigo-600" />
                          <span>
                            Anticipo: ha appuntamento il {item.currentAppointmentDate} ore {item.currentAppointmentTime}
                          </span>
                        </div>
                      )}

                      {item.notes && (
                        <p className="text-[11px] text-slate-500 italic mt-0.5">
                          Nota: "{item.notes}"
                        </p>
                      )}
                    </div>

                    {/* Right status and actions */}
                    <div className="flex items-center gap-3 shrink-0 justify-between sm:justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                      {item.status === "waiting" && (
                        <span className="bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold px-2.5 py-1 rounded-xl">
                          In Coda
                        </span>
                      )}

                      {item.status === "offered" && (
                        <div>
                          {isExpired ? (
                            <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold px-2.5 py-1 rounded-xl">
                              15m Scaduti
                            </span>
                          ) : (
                            <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1 font-mono">
                              <Timer className="w-3 h-3 text-amber-700 animate-pulse" />
                              {mins}:{secs < 10 ? `0${secs}` : secs}
                            </span>
                          )}
                        </div>
                      )}

                      {item.status === "accepted" && (
                        <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Confermato
                        </span>
                      )}

                      {item.status === "declined" && (
                        <span className="bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold px-2.5 py-1 rounded-xl flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5 text-slate-400" />
                          Rifiutato
                        </span>
                      )}

                      {confirmDeleteId === item.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => handleDelete(item.id)}
                            className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold rounded-xl transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                          >
                            {deletingId === item.id ? "..." : "Elimina"}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-bold rounded-xl transition-all cursor-pointer"
                          >
                            Annulla
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-2 text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-all cursor-pointer active:scale-95"
                          title="Rimuovi dalla lista d'attesa"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer info */}
        <div className="px-6 py-3 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
          <span>
            {waitlistEntries.length} richieste totali registrate nel sistema
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-all cursor-pointer text-xs"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
