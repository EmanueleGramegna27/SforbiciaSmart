import React, { useState, useEffect, useMemo } from "react";
import { useBusiness } from "../context/BusinessContext";
import { doc, updateDoc, collection, addDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { Appointment, WaitlistEntry } from "../types";
import { openExternalUrl } from "../lib/navigation";
import { 
  X, 
  Sparkles, 
  Clock, 
  Send, 
  CheckCircle2, 
  CalendarCheck, 
  Store, 
  AlertCircle,
  ExternalLink,
  Phone,
  Timer
} from "lucide-react";

interface WaitlistRecoveryModalProps {
  isOpen: boolean;
  onClose: () => void;
  cancelledAppointment: Appointment;
  waitlistEntries: WaitlistEntry[];
  appointments?: Appointment[];
  onSlotAssigned?: (newAppt: Appointment, freedFutureSlot?: any) => void;
}

function timeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export default function WaitlistRecoveryModal({
  isOpen,
  onClose,
  cancelledAppointment,
  waitlistEntries,
  appointments = [],
  onSlotAssigned,
}: WaitlistRecoveryModalProps) {
  const { salons, customers, ownerId } = useBusiness();
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Update timer every second for countdowns
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const salonObj = useMemo(() => {
    return salons.find((s) => s.id === cancelledAppointment.salonId) || salons[0] || null;
  }, [salons, cancelledAppointment.salonId]);

  const salonName = salonObj?.name || "Salone";
  const slotDuration = cancelledAppointment.duration || 30;
  const slotMinutes = timeToMinutes(cancelledAppointment.time);

  // Filter eligible candidates and enrich with live customer data + existing appointments in this salon
  const eligibleCandidates = useMemo(() => {
    return waitlistEntries
      .filter((entry) => {
        // Must belong to same salon
        if (entry.salonId !== cancelledAppointment.salonId) return false;
        // Must be in waiting or offered state
        if (entry.status !== "waiting" && entry.status !== "offered") return false;
        // Must match date
        if (entry.preferredDate !== cancelledAppointment.date) return false;
        // Must not exceed slot duration
        const entryDuration = entry.serviceDuration || 30;
        if (entryDuration > slotDuration) return false;
        // Must be within tolerance window
        const prefMinutes = timeToMinutes(entry.preferredTime);
        const tol = entry.toleranceMinutes || 30;
        return Math.abs(prefMinutes - slotMinutes) <= tol;
      })
      .map((entry) => {
        const byId = customers.find((c) => c.id === entry.customerId);
        const byName = !byId
          ? customers.find(
              (c) =>
                (!c.salonId || c.salonId === entry.salonId) &&
                c.name.trim().toLowerCase() === (entry.customerName || "").trim().toLowerCase()
            )
          : undefined;
        const liveCust = byId || byName;
        const resolvedId = liveCust?.id || entry.customerId;
        const resolvedName = liveCust?.name || entry.customerName;
        const resolvedPhone = liveCust?.phone || entry.customerPhone;

        // Also find any existing active appointment for this customer in this salon
        const cleanName = (resolvedName || "").trim().toLowerCase();
        const cleanPhone = (resolvedPhone || "").replace(/\D/g, "").replace(/^(0039|39)/, "");
        const matchingAppts = appointments
          .filter((a) => {
            if (a.salonId !== entry.salonId) return false;
            if (a.id === cancelledAppointment.id) return false;
            if (a.status === "cancelled" || a.status === "completed") return false;
            const mId = Boolean(resolvedId && a.customerId === resolvedId);
            const mName = Boolean(cleanName && (a.customerName || "").trim().toLowerCase() === cleanName);
            const aPhone = (a.customerPhone || "").replace(/\D/g, "").replace(/^(0039|39)/, "");
            const mPhone = Boolean(cleanPhone && cleanPhone.length >= 6 && aPhone === cleanPhone);
            return mId || mName || mPhone;
          })
          .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));

        const primaryLinkedAppt = matchingAppts[0];
        const allLinkedIds = Array.from(
          new Set([
            ...(entry.linkedAppointmentId ? [entry.linkedAppointmentId] : []),
            ...(entry.linkedAppointmentIds || []),
            ...matchingAppts.map((a) => a.id),
          ])
        );

        return {
          ...entry,
          customerId: resolvedId,
          customerName: resolvedName,
          customerPhone: resolvedPhone,
          linkedAppointmentId: entry.linkedAppointmentId || primaryLinkedAppt?.id || undefined,
          linkedAppointmentIds: allLinkedIds,
          currentAppointmentDate: entry.currentAppointmentDate || primaryLinkedAppt?.date || undefined,
          currentAppointmentTime: entry.currentAppointmentTime || primaryLinkedAppt?.time || undefined,
        };
      })
      .sort((a, b) => {
        // FIFO order
        const timeA = a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0;
        const timeB = b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0;
        return timeA - timeB;
      });
  }, [waitlistEntries, customers, appointments, cancelledAppointment, slotDuration, slotMinutes]);

  if (!isOpen) return null;

  // Handle WhatsApp Link send (opens wa.me synchronously on user gesture to avoid popup blockers)
  const handleSendWhatsAppProposal = async (candidate: WaitlistEntry) => {
    setActionLoadingId(candidate.id);
    try {
      const token = "wlk_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      // Construct Magic Link with both token and document ID for instant, secure token-verified lookup
      const magicLink = `${window.location.origin}/?waitlist_token=${encodeURIComponent(token)}&waitlist_id=${encodeURIComponent(candidate.id)}`;

      // Build message with real Salon Name
      const message = `Ciao ${candidate.customerName}! Dal *${salonName}*: si è appena liberato un posto per il tuo ${candidate.serviceName} per il ${cancelledAppointment.date} alle ore ${cancelledAppointment.time} con ${cancelledAppointment.staffName || "il nostro staff"}.\n\nClicca qui per confermare o rifiutare il posto entro 15 minuti:\n${magicLink}`;

      const rawPhone = (candidate.customerPhone || "").trim();
      let cleanPhone = rawPhone.replace(/\D/g, "");
      if (cleanPhone.startsWith("00")) {
        cleanPhone = cleanPhone.slice(2);
      }
      const formattedPhone =
        rawPhone.startsWith("+") || cleanPhone.startsWith("39")
          ? cleanPhone
          : `39${cleanPhone}`;
      const waUrl = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;

      // Trigger external WhatsApp navigation synchronously during the user click event
      openExternalUrl(waUrl);

      // Update waitlist entry in Firestore (also syncing latest customer info & salon branding for claim screen)
      await updateDoc(doc(db, "waitlist", candidate.id), {
        customerId: candidate.customerId || "manual",
        customerName: candidate.customerName,
        customerPhone: candidate.customerPhone || "",
        linkedAppointmentId: candidate.linkedAppointmentId || null,
        linkedAppointmentIds: candidate.linkedAppointmentIds || [],
        currentAppointmentDate: candidate.currentAppointmentDate || null,
        currentAppointmentTime: candidate.currentAppointmentTime || null,
        status: "offered",
        token,
        offeredAt: new Date().toISOString(),
        offeredExpiresAt: expiresAt,
        offeredSlot: {
          cancelledAppointmentId: cancelledAppointment.id,
          date: cancelledAppointment.date,
          time: cancelledAppointment.time,
          staffName: cancelledAppointment.staffName || "Staff",
          duration: slotDuration,
          salonName: salonObj?.name || "Salone",
          salonAddress: salonObj?.address || "",
        },
      });
    } catch (err: any) {
      console.error("Error generating waitlist proposal:", err);
      handleFirestoreError(err, OperationType.UPDATE, `waitlist/${candidate.id}`);
    } finally {
      setActionLoadingId(null);
    }
  };

  // Immediate voice assignment
  const handleAssignDirectly = async (candidate: WaitlistEntry) => {
    setActionLoadingId(candidate.id);
    try {
      // 1. Create the new appointment
      const newApptRef = await addDoc(collection(db, "appointments"), {
        ownerId,
        salonId: cancelledAppointment.salonId,
        customerId: candidate.customerId,
        customerName: candidate.customerName,
        customerPhone: candidate.customerPhone,
        serviceId: candidate.serviceId,
        serviceName: candidate.serviceName,
        price: candidate.price,
        duration: candidate.serviceDuration || 30,
        staffName: cancelledAppointment.staffName || "Qualsiasi",
        date: cancelledAppointment.date,
        time: cancelledAppointment.time,
        status: "confirmed",
        notes: "Assegnato direttamente da Lista d'Attesa (Anticipo)",
        createdAt: serverTimestamp(),
      });

      // 2. Mark waitlist entry accepted
      await updateDoc(doc(db, "waitlist", candidate.id), {
        status: "accepted",
        claimedAppointmentId: newApptRef.id,
        claimedAt: new Date().toISOString(),
        previousAppointmentsCleaned: true,
      });

      // 3. Delete all previous appointments for this customer and any cancelled appointment at this slot
      const idsToDelete = new Set<string>();
      if (candidate.linkedAppointmentId) idsToDelete.add(candidate.linkedAppointmentId);
      if (candidate.linkedAppointmentIds) {
        candidate.linkedAppointmentIds.forEach((id) => idsToDelete.add(id));
      }
      if (cancelledAppointment.id && !cancelledAppointment.id.startsWith("cascade_")) {
        idsToDelete.add(cancelledAppointment.id);
      }
      idsToDelete.delete(newApptRef.id);

      let freedFutureSlot = null;
      if (candidate.currentAppointmentDate && candidate.currentAppointmentTime) {
        freedFutureSlot = {
          date: candidate.currentAppointmentDate,
          time: candidate.currentAppointmentTime,
        };
      }

      for (const oldId of idsToDelete) {
        try {
          await deleteDoc(doc(db, "appointments", oldId));
        } catch (e) {
          console.warn("Could not delete old appointment:", oldId, e);
        }
      }

      if (onSlotAssigned) {
        onSlotAssigned(
          {
            id: newApptRef.id,
            ownerId,
            salonId: cancelledAppointment.salonId,
            customerId: candidate.customerId,
            customerName: candidate.customerName,
            customerPhone: candidate.customerPhone,
            serviceId: candidate.serviceId,
            serviceName: candidate.serviceName,
            price: candidate.price,
            duration: candidate.serviceDuration || 30,
            staffName: cancelledAppointment.staffName || "Qualsiasi",
            date: cancelledAppointment.date,
            time: cancelledAppointment.time,
            status: "confirmed",
          },
          freedFutureSlot
        );
      }

      onClose();
    } catch (err: any) {
      console.error("Error assigning slot directly:", err);
      handleFirestoreError(err, OperationType.CREATE, "appointments");
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-fadeIn">
      <div 
        className="bg-white border border-slate-200/80 rounded-3xl shadow-2xl max-w-xl w-full overflow-hidden flex flex-col max-h-[90vh] animate-scaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4.5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-indigo-500/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-amber-100 text-amber-900 border border-amber-300 flex items-center justify-center shadow-2xs shrink-0">
              <Sparkles className="w-5 h-5 text-amber-600" />
            </div>
            <div>
              <span className="text-[10px] text-amber-900 font-bold uppercase tracking-wider block">
                Recupero Posto Liberato
              </span>
              <h3 className="text-base font-bold text-[#1a2035] leading-tight">
                Assegna da Lista d'Attesa
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Slot Summary */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Store className="w-3.5 h-3.5 text-[#1a3a8f]" />
            <span className="font-bold text-[#1a2035]">{salonName}</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] font-bold text-slate-600">
            <span>📅 {cancelledAppointment.date}</span>
            <span>⏰ ore {cancelledAppointment.time}</span>
            <span className="bg-slate-200/80 px-2 py-0.5 rounded-full text-slate-700">
              {slotDuration} min
            </span>
          </div>
        </div>

        {/* Body Content */}
        <div className="overflow-y-auto p-6 space-y-4 text-xs">
          {eligibleCandidates.length === 0 ? (
            <div className="text-center py-8 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 mx-auto">
                <Clock className="w-6 h-6" />
              </div>
              <p className="text-slate-800 font-bold text-sm">
                Nessun cliente in lista d'attesa compatibile
              </p>
              <p className="text-slate-500 text-xs max-w-sm mx-auto leading-relaxed">
                Non ci sono clienti in attesa per la data <strong>{cancelledAppointment.date}</strong> con orario compatibile (<strong>{cancelledAppointment.time} ±30m</strong>) e durata &le; <strong>{slotDuration} min</strong>.
              </p>
              <p className="text-[11px] text-slate-400 italic">
                Lo slot rimane libero in agenda per nuove prenotazioni ordinarie.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-slate-500 font-bold text-[11px]">
                <span>Clienti idonei in coda ordinati per priorità (FIFO):</span>
                <span className="bg-[#eef2ff] text-[#1a3a8f] px-2.5 py-0.5 rounded-full text-[10px]">
                  {eligibleCandidates.length} in attesa
                </span>
              </div>

              {eligibleCandidates.map((c, index) => {
                const isOffered = c.status === "offered";
                const expiresTime = c.offeredExpiresAt ? new Date(c.offeredExpiresAt).getTime() : 0;
                const remainingSec = Math.max(0, Math.floor((expiresTime - now) / 1000));
                const mins = Math.floor(remainingSec / 60);
                const secs = remainingSec % 60;
                const isExpired = isOffered && remainingSec === 0;

                return (
                  <div 
                    key={c.id}
                    className={`border rounded-2xl p-4 space-y-3 transition-all ${
                      index === 0 
                        ? "bg-amber-50/40 border-amber-300/80 shadow-xs ring-1 ring-amber-400/20" 
                        : "bg-white border-slate-200/80 hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="w-5 h-5 rounded-full bg-[#1a3a8f] text-white flex items-center justify-center text-[10px] font-black shrink-0">
                            #{index + 1}
                          </span>
                          <h4 className="font-bold text-[#1a2035] text-sm">
                            {c.customerName}
                          </h4>
                          <span className="font-mono text-slate-500 text-[11px] bg-slate-100 px-2 py-0.5 rounded-lg">
                            {c.customerPhone}
                          </span>
                          {index === 0 && (
                            <span className="bg-amber-400 text-slate-950 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shadow-2xs">
                              Prossimo in Coda
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-slate-600 text-[11px]">
                          <span>✂️ <strong>{c.serviceName}</strong> ({c.serviceDuration} min)</span>
                          <span>•</span>
                          <span>⏰ Voleva ore <strong>{c.preferredTime}</strong> (±{c.toleranceMinutes}m)</span>
                        </div>
                      </div>

                      {/* Status / Countdown */}
                      {isOffered && (
                        <div className="text-right shrink-0">
                          {isExpired ? (
                            <span className="text-[10px] font-bold text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full block">
                              15m Scaduti
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-2.5 py-1 rounded-full flex items-center gap-1 font-mono">
                              <Timer className="w-3 h-3 text-amber-700 animate-pulse" />
                              {mins}:{secs < 10 ? `0${secs}` : secs}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Anticipo Notice if linked appointment exists */}
                    {c.linkedAppointmentId && (
                      <div className="bg-indigo-50/80 border border-indigo-200/70 rounded-xl p-2.5 flex items-center gap-2 text-[10.5px] text-indigo-950 font-medium">
                        <CalendarCheck className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                        <span>
                          Anticipo: se conferma, <strong>libera il posto del {c.currentAppointmentDate} ore {c.currentAppointmentTime}</strong>.
                        </span>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => handleSendWhatsAppProposal(c)}
                        disabled={actionLoadingId === c.id}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-3.5 py-2 rounded-xl flex items-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{isOffered ? "Reinvia WhatsApp wa.me" : "Invia Proposta WhatsApp wa.me"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAssignDirectly(c)}
                        disabled={actionLoadingId === c.id}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] px-3 py-2 rounded-xl flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                      >
                        <Phone className="w-3 h-3 text-slate-500" />
                        <span>Assegna a Voce (Subito)</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-xs">
          <span className="text-slate-400 text-[10px]">
            Primo che conferma si aggiudica lo slot • 15 min per cliente
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-all cursor-pointer text-xs"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
