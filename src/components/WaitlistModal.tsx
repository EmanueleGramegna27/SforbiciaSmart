import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "../context/BusinessContext";
import { collection, addDoc, serverTimestamp } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { Appointment, Service } from "../types";
import { isDayAndTimePossible } from "./BookingModal";
import { 
  X, 
  Clock, 
  Store, 
  User as UserIcon, 
  Scissors, 
  Calendar as CalendarIcon, 
  Sparkles, 
  Check, 
  AlertCircle,
  HelpCircle,
  CalendarCheck,
  Plus
} from "lucide-react";

interface WaitlistModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSalonId?: string;
  initialDate?: string;
  initialTime?: string;
  appointments: Appointment[];
}

export default function WaitlistModal({
  isOpen,
  onClose,
  initialSalonId,
  initialDate,
  initialTime,
  appointments,
}: WaitlistModalProps) {
  const { salons, services, customers, ownerId } = useBusiness();

  const [salonId, setSalonId] = useState(initialSalonId || salons[0]?.id || "");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [preferredDate, setPreferredDate] = useState(initialDate || new Date().toISOString().slice(0, 10));
  const [preferredTime, setPreferredTime] = useState(initialTime || "17:30");
  const [toleranceMinutes, setToleranceMinutes] = useState(30);
  const [notes, setNotes] = useState("");
  
  // Future appointment link (Anticipo)
  const [linkFutureAppointment, setLinkFutureAppointment] = useState(true);
  const [linkedAppt, setLinkedAppt] = useState<Appointment | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync initial salonId if salons load
  useEffect(() => {
    if (initialSalonId) {
      setSalonId(initialSalonId);
    } else if (!salonId && salons.length > 0) {
      setSalonId(salons[0].id);
    }
  }, [salons, initialSalonId, salonId]);

  // Selected salon object
  const currentSalon = useMemo(() => {
    return salons.find((s) => s.id === salonId) || salons[0] || null;
  }, [salons, salonId]);

  // 1. Filtered Customers: only customers belonging to this salon (or without salonId for legacy)
  const salonCustomers = useMemo(() => {
    if (!salonId) return customers;
    return customers.filter((c) => !c.salonId || c.salonId === salonId);
  }, [customers, salonId]);

  // When salon changes, if currently selected customer does not belong to the selected salon, reset customer
  useEffect(() => {
    if (customerId) {
      const isValidForSalon = salonCustomers.some((c) => c.id === customerId);
      if (!isValidForSalon) {
        setCustomerId("");
        setCustomerName("");
        setCustomerPhone("");
      }
    }
  }, [salonId, salonCustomers, customerId]);

  // 2. Filtered Services: only services belonging to this salon
  const salonServices = useMemo(() => {
    if (!salonId) return services;
    return services.filter(
      (s) => !s.salonIds || s.salonIds.length === 0 || s.salonIds.includes(salonId)
    );
  }, [services, salonId]);

  // When salon changes, remove selected services that don't belong to the new salon
  useEffect(() => {
    setSelectedServiceIds((prev) =>
      prev.filter((id) => salonServices.some((s) => s.id === id))
    );
  }, [salonId, salonServices]);

  // 3. Operational check: check if the preferred date and time fit the salon's schedule
  const scheduleCheck = useMemo(() => {
    if (!currentSalon?.hours || !preferredDate || !preferredTime) {
      return { possible: true };
    }
    return isDayAndTimePossible(preferredDate, preferredTime, currentSalon.hours);
  }, [currentSalon, preferredDate, preferredTime]);

  // When customer or salon changes, check if they already have active appointments IN THIS SALON
  const matchingCustomerAppts = useMemo(() => {
    const cleanName = customerName.trim().toLowerCase();
    const cleanPhone = customerPhone.replace(/\D/g, "").replace(/^(0039|39)/, "");
    if (!customerId && !cleanName && !cleanPhone) return [];

    return appointments
      .filter((a) => {
        if (a.salonId !== salonId) return false;
        if (a.status === "cancelled" || a.status === "completed") return false;
        const matchId = Boolean(customerId && a.customerId === customerId);
        const matchName = Boolean(
          cleanName && (a.customerName || "").trim().toLowerCase() === cleanName
        );
        const apptPhone = (a.customerPhone || "").replace(/\D/g, "").replace(/^(0039|39)/, "");
        const matchPhone = Boolean(cleanPhone && cleanPhone.length >= 6 && apptPhone === cleanPhone);
        return matchId || matchName || matchPhone;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  }, [customerId, customerName, customerPhone, salonId, appointments]);

  useEffect(() => {
    if (matchingCustomerAppts.length > 0) {
      setLinkedAppt(matchingCustomerAppts[0]);
      setLinkFutureAppointment(true);
    } else {
      setLinkedAppt(null);
      setLinkFutureAppointment(false);
    }
  }, [matchingCustomerAppts]);

  const selectedServices = useMemo(() => {
    return selectedServiceIds
      .map((id) => salonServices.find((s) => s.id === id))
      .filter((s): s is Service => Boolean(s));
  }, [salonServices, selectedServiceIds]);

  const totalDuration = useMemo(() => {
    return selectedServices.reduce((acc, s) => acc + (s.duration || 0), 0);
  }, [selectedServices]);

  const totalPrice = useMemo(() => {
    return selectedServices.reduce((acc, s) => acc + (s.price || 0), 0);
  }, [selectedServices]);

  const combinedServiceNames = useMemo(() => {
    if (selectedServices.length === 0) return "";
    return selectedServices.map((s) => s.name).join(" + ");
  }, [selectedServices]);

  const toggleService = (id: string) => {
    setSelectedServiceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const removeService = (id: string) => {
    setSelectedServiceIds((prev) => prev.filter((item) => item !== id));
  };

  const handleCustomerSelect = (id: string) => {
    setCustomerId(id);
    const cust = salonCustomers.find((c) => c.id === id);
    if (cust) {
      setCustomerName(cust.name);
      setCustomerPhone(cust.phone || "");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!salonId || !customerName.trim() || !customerPhone.trim() || selectedServiceIds.length === 0) {
      setError("Compila tutti i campi obbligatori (Salone, Cliente e almeno un Trattamento).");
      return;
    }

    if (!scheduleCheck.possible) {
      setError(scheduleCheck.reason || "L'orario o la data scelti non sono compatibili con gli orari di apertura del salone.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const waitlistPayload = {
        ownerId,
        salonId,
        customerId: customerId || "manual_" + Date.now(),
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        serviceId: selectedServiceIds[0] || "",
        serviceIds: selectedServiceIds,
        serviceName: combinedServiceNames || "Trattamento",
        serviceDuration: totalDuration || 30,
        price: totalPrice || 0,
        staffName: "Qualsiasi",
        preferredDate,
        preferredTime,
        toleranceMinutes,
        linkedAppointmentId: (linkFutureAppointment && linkedAppt) ? linkedAppt.id : null,
        linkedAppointmentIds: (linkFutureAppointment && matchingCustomerAppts.length > 0)
          ? matchingCustomerAppts.map((a) => a.id)
          : [],
        currentAppointmentDate: (linkFutureAppointment && linkedAppt) ? linkedAppt.date : null,
        currentAppointmentTime: (linkFutureAppointment && linkedAppt) ? linkedAppt.time : null,
        status: "waiting",
        notes: notes.trim() || null,
        createdAt: serverTimestamp(),
      };

      await addDoc(collection(db, "waitlist"), waitlistPayload);
      onClose();
    } catch (err: any) {
      console.error("Error creating waitlist entry:", err);
      handleFirestoreError(err, OperationType.CREATE, "waitlist");
      setError("Impossibile salvare la richiesta in lista d'attesa.");
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center p-3 sm:p-6 pt-8 sm:pt-14 bg-slate-950/60 backdrop-blur-xs animate-fadeIn overflow-y-auto"
      onClick={onClose}
    >
      <div 
        className="bg-white border border-slate-200/80 rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh] animate-scaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center border border-[#1a3a8f]/10 shadow-2xs shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] text-[#1a3a8f] font-bold uppercase tracking-wider block">
                Nuova Richiesta
              </span>
              <h3 className="text-base font-bold text-[#1a2035] leading-tight">
                Metti in Lista d'Attesa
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl flex items-center gap-2 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{error}</span>
            </div>
          )}

          {/* Sede Operativa */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Store className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Sede (Salone) *
              </label>
              {currentSalon?.hours && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full">
                  Orari: {currentSalon.hours}
                </span>
              )}
            </div>
            <select
              value={salonId}
              onChange={(e) => setSalonId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-bold text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 cursor-pointer"
            >
              {salons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.hours ? `• (${s.hours})` : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Cliente */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <UserIcon className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Cliente *
              </label>
              <span className="text-[9.5px] font-semibold text-slate-400">
                Rubrica {currentSalon?.name || "Sede"} ({salonCustomers.length})
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={customerId}
                onChange={(e) => handleCustomerSelect(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-bold text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 cursor-pointer"
              >
                <option value="">
                  {salonCustomers.length === 0
                    ? `-- Nessun cliente in rubrica per ${currentSalon?.name || "questa sede"} --`
                    : `-- Seleziona da Rubrica (${currentSalon?.name || "Sede"}) --`}
                </option>
                {salonCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ""}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Nome cliente manuale"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (customerId) setCustomerId("");
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-medium text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20"
                required
              />
            </div>
            <input
              type="tel"
              placeholder="Cellulare per WhatsApp (es. 3401234567)"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-mono font-medium text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20"
              required
            />
          </div>

          {/* Anticipo Rilevato Banner */}
          {linkedAppt && (
            <div className="bg-gradient-to-r from-indigo-50/90 to-blue-50/90 border border-indigo-200/80 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <CalendarCheck className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold text-[#1a2035]">
                    💡 Prenotazione futura rilevata a {currentSalon?.name || "questa sede"} per {customerName}
                  </p>
                  <p className="text-[10px] text-slate-600">
                    Ha già un appuntamento per il <strong>{linkedAppt.date}</strong> alle ore <strong>{linkedAppt.time}</strong> ({linkedAppt.serviceName}).
                  </p>
                </div>
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-1 border-t border-indigo-100">
                <input
                  type="checkbox"
                  checked={linkFutureAppointment}
                  onChange={(e) => setLinkFutureAppointment(e.target.checked)}
                  className="w-4 h-4 rounded text-[#1a3a8f] focus:ring-[#1a3a8f] cursor-pointer"
                />
                <span className="text-[10.5px] font-bold text-[#1a3a8f]">
                  Se trova posto prima, libera automaticamente il vecchio appuntamento
                </span>
              </label>
            </div>
          )}

          {/* Trattamenti Richiesti (Selezione Multipla per Sede) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Scissors className="w-3.5 h-3.5 text-[#1a3a8f]" />
                Trattamenti Richiesti ({currentSalon?.name || "Sede"}) *
              </label>
              {selectedServiceIds.length > 0 && (
                <span className="text-[10px] font-bold text-[#1a3a8f] bg-[#eef2ff] px-2 py-0.5 rounded-full border border-[#1a3a8f]/10">
                  {selectedServiceIds.length} {selectedServiceIds.length === 1 ? "selezionato" : "selezionati"}
                </span>
              )}
            </div>

            {/* Quick dropdown to pick / add a service */}
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  toggleService(e.target.value);
                }
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-bold text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 cursor-pointer"
            >
              <option value="">
                {salonServices.length === 0
                  ? `-- Nessun trattamento disponibile per ${currentSalon?.name || "questa sede"} --`
                  : `-- Aggiungi trattamento da ${currentSalon?.name || "Sede"} --`}
              </option>
              {salonServices.map((s) => {
                const isSelected = selectedServiceIds.includes(s.id);
                return (
                  <option key={s.id} value={s.id}>
                    {isSelected ? "✓ [Selezionato] " : "+ "} {s.name} • {s.duration} min • €{s.price?.toFixed(2)}
                  </option>
                );
              })}
            </select>

            {/* Interactive Selectable Chips */}
            {salonServices.length > 0 ? (
              <div className="max-h-36 overflow-y-auto p-2 bg-slate-50/80 rounded-2xl border border-slate-200/80 space-y-1.5">
                <p className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider px-1">
                  Trattamenti attivi per {currentSalon?.name || "questa sede"} (tocca per aggiungere/rimuovere):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {salonServices.map((s) => {
                    const isSelected = selectedServiceIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleService(s.id)}
                        className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                          isSelected
                            ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs"
                            : "bg-white text-slate-700 border-slate-200/90 hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        {isSelected ? (
                          <Check className="w-3 h-3 text-white shrink-0" />
                        ) : (
                          <Plus className="w-3 h-3 text-slate-400 shrink-0" />
                        )}
                        <span>{s.name}</span>
                        <span className={`text-[10px] font-mono ${isSelected ? "text-indigo-200" : "text-slate-400"}`}>
                          {s.duration}m
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="p-3 bg-amber-50 border border-amber-200/70 rounded-2xl text-[11px] text-amber-800">
                Nessun trattamento risulta associato a questa sede. Puoi abilitare i trattamenti per questa sede dalla schermata <strong>Servizi</strong>.
              </div>
            )}

            {/* Selected Summary Bar */}
            {selectedServices.length > 0 ? (
              <div className="bg-[#eef2ff]/80 border border-[#1a3a8f]/15 rounded-2xl p-3 space-y-2 animate-fadeIn">
                <div className="flex flex-wrap gap-1.5">
                  {selectedServices.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1.5 bg-white border border-[#1a3a8f]/20 text-[#1a3a8f] px-2.5 py-1 rounded-xl text-[11px] font-bold shadow-2xs"
                    >
                      <span>{s.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono font-normal">
                        ({s.duration}m • €{s.price?.toFixed(2)})
                      </span>
                      <button
                        type="button"
                        onClick={() => removeService(s.id)}
                        className="text-slate-400 hover:text-rose-600 transition-colors p-0.5 rounded cursor-pointer"
                        title="Rimuovi"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#1a3a8f]/10 flex items-center justify-between text-[11px] font-bold text-[#1a2035]">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <Clock className="w-3.5 h-3.5 text-[#1a3a8f]" />
                    Durata Totale Richiesta: <strong className="text-[#1a3a8f]">{totalDuration} min</strong>
                  </span>
                  <span className="flex items-center gap-1 text-slate-700">
                    Totale Stimato: <strong className="text-emerald-700">€{totalPrice.toFixed(2)}</strong>
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[10px] text-slate-400 italic">
                * Seleziona uno o più trattamenti richiesti dal cliente per calcolare la durata complessiva necessaria.
              </p>
            )}
          </div>

          {/* Giorno Desiderato e Orario con Tolleranza (Sincronizzati col Salone) */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <CalendarIcon className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  Giorno Richiesto *
                </label>
                <input
                  type="date"
                  value={preferredDate}
                  onChange={(e) => setPreferredDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-bold text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 cursor-pointer"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  Orario Desiderato (±{toleranceMinutes}m) *
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="time"
                    value={preferredTime}
                    onChange={(e) => setPreferredTime(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs font-mono font-bold text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 cursor-pointer"
                    required
                  />
                  <select
                    value={toleranceMinutes}
                    onChange={(e) => setToleranceMinutes(Number(e.target.value))}
                    className="bg-slate-100 border border-slate-200 rounded-2xl px-2.5 py-2.5 text-[11px] font-bold text-slate-700 outline-none cursor-pointer shrink-0"
                    title="Finestra di tolleranza oraria"
                  >
                    <option value={15}>±15m</option>
                    <option value={30}>±30m</option>
                    <option value={45}>±45m</option>
                    <option value={60}>±1h</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Operating hours reminder & schedule check banner */}
            <div className="flex items-center justify-between text-[10.5px] px-1 text-slate-500">
              <span>Orari Sede {currentSalon?.name}: <strong>{currentSalon?.hours || "Tutti i giorni (08:00 - 20:00)"}</strong></span>
            </div>

            {!scheduleCheck.possible && (
              <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-2xl text-amber-900 text-[11px] font-semibold flex items-center gap-2 animate-fadeIn">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{scheduleCheck.reason}</span>
              </div>
            )}
          </div>

          {/* Operatore Assegnazione Aperta */}
          <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 flex items-center gap-2 text-slate-500 text-[11px]">
            <HelpCircle className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              <strong>Assegnazione Rapida:</strong> Il posto verrà assegnato all'operatore che si renderà disponibile in quello slot.
            </span>
          </div>

          {/* Note Opzionali */}
          <div className="space-y-1.5">
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Note Aggiuntive
            </label>
            <input
              type="text"
              placeholder="es. Preferisce dopo le 17:00, viene col figlio..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2 text-xs font-medium text-[#1a2035] outline-none focus:ring-2 focus:ring-[#1a3a8f]/20"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2.5 rounded-2xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-all cursor-pointer active:scale-95"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={loading}
              className="bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] text-white font-bold text-xs px-5 py-2.5 rounded-2xl shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <span>Salvataggio...</span>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Inserisci in Lista d'Attesa</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
