import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  setDoc,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase";
import { Appointment, Salon, SalonExpense, Service } from "../../types";
import {
  hasNetProfitAccess,
  hasSalonAnalystAccess,
} from "../../lib/plans";
import { detectIsMobileApp } from "../../lib/platform";
import {
  Wallet,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  Lock,
  Sparkles,
  Flame,
  ShoppingBag,
  CalendarX2,
  Calculator,
  Percent,
  Building2,
  Save,
  TrendingUp,
} from "lucide-react";

interface SalonFinancialsAndAnalystProps {
  ownerId: string;
  userPlan?: string;
  estimatedTaxRateFromSettings?: number;
  selectedMonth: string;
  selectedSalonId: string;
  salons: Salon[];
  services: Service[];
  allAppointments: Appointment[];
  filteredPerformances: Appointment[];
  productSales: any[];
  totalRevenue: number;
  setCurrentTab?: (tab: string) => void;
}

const EXPENSE_CATEGORIES = [
  "Affitto Locale",
  "Utenze & Bollette",
  "Fornitori / Prodotti Cabina",
  "Commercialista & Consulenze",
  "Stipendi Fissi",
  "Marketing & Pubblicità",
  "Altro",
];

const WEEKDAYS = [
  { key: 1, label: "Lun" },
  { key: 2, label: "Mar" },
  { key: 3, label: "Mer" },
  { key: 4, label: "Gio" },
  { key: 5, label: "Ven" },
  { key: 6, label: "Sab" },
  { key: 0, label: "Dom" },
];

const TIME_SLOTS = [
  { key: "morning", label: "Mattina", sub: "08:00–13:00" },
  { key: "early_afternoon", label: "Pomeriggio", sub: "13:00–17:00" },
  { key: "evening", label: "Sera", sub: "17:00–21:00" },
] as const;

export default function SalonFinancialsAndAnalyst({
  ownerId,
  userPlan,
  estimatedTaxRateFromSettings,
  selectedMonth,
  selectedSalonId,
  salons,
  services,
  allAppointments,
  filteredPerformances,
  productSales,
  totalRevenue,
  setCurrentTab,
}: SalonFinancialsAndAnalystProps) {
  const isNativeApp = detectIsMobileApp();
  const canUseNetProfit = hasNetProfitAccess(userPlan);
  const canUseSalonAnalyst = hasSalonAnalystAccess(userPlan);

  // Expenses state (Pro+)
  const [expenses, setExpenses] = useState<SalonExpense[]>([]);
  const [taxRate, setTaxRate] = useState<number>(
    typeof estimatedTaxRateFromSettings === "number" ? estimatedTaxRateFromSettings : 22
  );
  const [savingTax, setSavingTax] = useState(false);
  const [taxSavedBadge, setTaxSavedBadge] = useState(false);

  // Expense form state
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingExpense, setEditingExpense] = useState<SalonExpense | null>(null);
  const [expName, setExpName] = useState("");
  const [expCategory, setExpCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [expAmount, setExpAmount] = useState("");
  const [expSalonId, setExpSalonId] = useState<string>("all");
  const [expNotes, setExpNotes] = useState("");
  const [savingExpense, setSavingExpense] = useState(false);

  useEffect(() => {
    if (typeof estimatedTaxRateFromSettings === "number") {
      setTaxRate(estimatedTaxRateFromSettings);
    }
  }, [estimatedTaxRateFromSettings]);

  // Close expense overlay modal on Escape key
  useEffect(() => {
    if (!showExpenseForm) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingExpense) {
        setShowExpenseForm(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showExpenseForm, savingExpense]);

  // Listen to Owner's custom salon_expenses
  useEffect(() => {
    if (!ownerId || !canUseNetProfit) {
      setExpenses([]);
      return;
    }
    const q = query(collection(db, "salon_expenses"), where("ownerId", "==", ownerId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as SalonExpense[];
        setExpenses(list.sort((a, b) => (b.amount || 0) - (a.amount || 0)));
      },
      (err) => {
        console.error("Error loading salon_expenses:", err);
        handleFirestoreError(err, OperationType.LIST, "salon_expenses");
      }
    );
    return () => unsub();
  }, [ownerId, canUseNetProfit]);

  const activeExpenses = useMemo(() => {
    if (selectedSalonId === "all") return expenses;
    return expenses.filter((e) => e.salonId === "all" || e.salonId === selectedSalonId);
  }, [expenses, selectedSalonId]);

  const totalExpenses = useMemo(
    () => activeExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [activeExpenses]
  );

  // Compute staff commissions for the selected month & salon (services + retail products)
  const totalCommissions = useMemo(() => {
    let total = 0;

    filteredPerformances.forEach((appt) => {
      if (appt.servicesPerformed && Array.isArray(appt.servicesPerformed) && appt.servicesPerformed.length > 0) {
        appt.servicesPerformed.forEach((p) => {
          total += Number(p.commissionEarned) || 0;
        });
      } else {
        const sIds = (appt.serviceId || "").split(",").map((s) => s.trim()).filter(Boolean);
        if (sIds.length === 1) {
          const srv = services.find((s) => s.id === sIds[0]);
          const pct = srv?.commissionPercentage || 0;
          total += (Number(appt.price) || 0) * (pct / 100);
        } else if (sIds.length > 1) {
          const matched = sIds.map((id) => services.find((s) => s.id === id)).filter(Boolean) as Service[];
          const sumBase = matched.reduce((s, item) => s + (item.price || 0), 0) || 1;
          matched.forEach((srv) => {
            const share = (Number(appt.price) || 0) * ((srv.price || 0) / sumBase);
            total += share * ((srv.commissionPercentage || 0) / 100);
          });
        }
      }
    });

    productSales.forEach((sale) => {
      if (!sale.date || !sale.date.startsWith(selectedMonth)) return;
      if (selectedSalonId !== "all" && sale.salonId !== selectedSalonId) return;
      total += Number(sale.commissionEarned) || 0;
    });

    return total;
  }, [filteredPerformances, productSales, services, selectedMonth, selectedSalonId]);

  // Net profit waterfall calculation
  const estimatedTaxAmount = useMemo(() => {
    const rate = Math.max(0, Math.min(100, Number(taxRate) || 0));
    return (totalRevenue * rate) / 100;
  }, [totalRevenue, taxRate]);

  const netProfit = useMemo(
    () => totalRevenue - totalCommissions - totalExpenses - estimatedTaxAmount,
    [totalRevenue, totalCommissions, totalExpenses, estimatedTaxAmount]
  );

  const handleSaveTaxRate = async () => {
    if (!ownerId) return;
    setSavingTax(true);
    try {
      const clamped = Math.max(0, Math.min(100, Number(taxRate) || 0));
      await setDoc(
        doc(db, "business_settings", ownerId),
        {
          ownerId,
          estimatedTaxRate: clamped,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setTaxSavedBadge(true);
      setTimeout(() => setTaxSavedBadge(false), 2000);
    } catch (err) {
      console.error("Failed to save tax rate:", err);
      handleFirestoreError(err, OperationType.UPDATE, `business_settings/${ownerId}`);
    } finally {
      setSavingTax(false);
    }
  };

  const openNewExpenseForm = () => {
    setEditingExpense(null);
    setExpName("");
    setExpCategory(EXPENSE_CATEGORIES[0]);
    setExpAmount("");
    setExpSalonId(selectedSalonId === "all" ? "all" : selectedSalonId);
    setExpNotes("");
    setShowExpenseForm(true);
  };

  const openEditExpenseForm = (item: SalonExpense) => {
    setEditingExpense(item);
    setExpName(item.name);
    setExpCategory(item.category || EXPENSE_CATEGORIES[0]);
    setExpAmount(String(item.amount ?? ""));
    setExpSalonId(item.salonId || "all");
    setExpNotes(item.notes || "");
    setShowExpenseForm(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerId || !expName.trim() || salons.length === 0) return;
    const numericAmount = parseFloat(expAmount.replace(",", "."));
    if (isNaN(numericAmount) || numericAmount < 0) return;

    setSavingExpense(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: Record<string, any> = {
        ownerId,
        name: expName.trim().slice(0, 128),
        category: expCategory.slice(0, 64),
        amount: Math.min(1000000, Math.round(numericAmount * 100) / 100),
        salonId: expSalonId || "all",
        updatedAt: nowIso,
      };
      if (expNotes.trim()) {
        payload.notes = expNotes.trim().slice(0, 500);
      }

      if (editingExpense) {
        await updateDoc(doc(db, "salon_expenses", editingExpense.id), payload);
      } else {
        payload.createdAt = nowIso;
        await addDoc(collection(db, "salon_expenses"), payload);
      }

      setShowExpenseForm(false);
      setEditingExpense(null);
    } catch (err) {
      console.error("Failed to save salon expense:", err);
      handleFirestoreError(err, editingExpense ? OperationType.UPDATE : OperationType.CREATE, "salon_expenses");
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    try {
      await deleteDoc(doc(db, "salon_expenses", expenseId));
    } catch (err) {
      console.error("Failed to delete expense:", err);
      handleFirestoreError(err, OperationType.DELETE, `salon_expenses/${expenseId}`);
    }
  };

  // =========================================================================
  // ELITE AI — 3-BLOCK VISUAL SALON ANALYST (100% pure instant math, 0 AI calls)
  // =========================================================================
  const monthAllAppointments = useMemo(() => {
    return allAppointments.filter((a) => {
      if (!a.date || !a.date.startsWith(selectedMonth)) return false;
      if (selectedSalonId !== "all" && a.salonId !== selectedSalonId) return false;
      return true;
    });
  }, [allAppointments, selectedMonth, selectedSalonId]);

  // 1. Empty Chairs Heatmap (Day of week x Time Slot)
  const heatmapData = useMemo(() => {
    const counts: Record<string, number> = {};
    WEEKDAYS.forEach((d) => {
      TIME_SLOTS.forEach((slot) => {
        counts[`${d.key}_${slot.key}`] = 0;
      });
    });

    filteredPerformances.forEach((appt) => {
      if (!appt.date) return;
      const parts = appt.date.split("-").map(Number);
      if (parts.length !== 3) return;
      const dt = new Date(parts[0], parts[1] - 1, parts[2]);
      const dow = dt.getDay(); // 0=Sun..6=Sat
      const hour = parseInt((appt.time || "10:00").split(":")[0], 10) || 10;
      const slotKey = hour < 13 ? "morning" : hour < 17 ? "early_afternoon" : "evening";
      const k = `${dow}_${slotKey}`;
      counts[k] = (counts[k] || 0) + 1;
    });

    let maxCount = 0;
    let busiestLabel = "";
    let emptiestLabel = "";
    let minActiveCount = Infinity;

    WEEKDAYS.forEach((d) => {
      TIME_SLOTS.forEach((slot) => {
        const c = counts[`${d.key}_${slot.key}`] || 0;
        if (c > maxCount) {
          maxCount = c;
          busiestLabel = `${d.label} ${slot.label}`;
        }
        // Exclude Sunday when highlighting operational empty slots unless Sunday has appointments
        if (d.key !== 0 && c < minActiveCount) {
          minActiveCount = c;
          emptiestLabel = `${d.label} ${slot.label}`;
        }
      });
    });

    return {
      counts,
      maxCount: Math.max(1, maxCount),
      hasData: filteredPerformances.length > 0,
      busiestLabel,
      emptiestLabel,
    };
  }, [filteredPerformances]);

  // 2. Retail Attach Rate & Average Ticket per Collaborator
  const collaboratorAnalytics = useMemo(() => {
    const map: Record<
      string,
      {
        name: string;
        appointments: number;
        revenue: number;
        appointmentsWithProduct: number;
        productsCount: number;
        productsRevenue: number;
      }
    > = {};

    let totalAppointmentsWithProduct = 0;
    let totalProductsSoldCount = 0;

    filteredPerformances.forEach((appt) => {
      const rawStaff = (appt.staffName || "Titolare / Staff").split(",")[0].trim() || "Staff";
      if (!map[rawStaff]) {
        map[rawStaff] = {
          name: rawStaff,
          appointments: 0,
          revenue: 0,
          appointmentsWithProduct: 0,
          productsCount: 0,
          productsRevenue: 0,
        };
      }
      const entry = map[rawStaff];
      entry.appointments += 1;
      entry.revenue += Number(appt.price) || 0;

      const hasProd = Array.isArray(appt.productsSold) && appt.productsSold.length > 0;
      if (hasProd) {
        entry.appointmentsWithProduct += 1;
        totalAppointmentsWithProduct += 1;
        appt.productsSold!.forEach((p) => {
          const qty = Number(p.quantity) || 1;
          entry.productsCount += qty;
          totalProductsSoldCount += qty;
          entry.productsRevenue += (Number(p.price) || 0) * qty;
        });
      }
    });

    const staffList = Object.values(map)
      .map((s) => ({
        ...s,
        avgTicket: s.appointments > 0 ? s.revenue / s.appointments : 0,
        retailRate: s.appointments > 0 ? Math.round((s.appointmentsWithProduct / s.appointments) * 100) : 0,
      }))
      .sort((a, b) => b.avgTicket - a.avgTicket);

    const overallAvgTicket =
      filteredPerformances.length > 0 ? totalRevenue / filteredPerformances.length : 0;
    const overallRetailRate =
      filteredPerformances.length > 0
        ? Math.round((totalAppointmentsWithProduct / filteredPerformances.length) * 100)
        : 0;

    return {
      staffList,
      overallAvgTicket,
      overallRetailRate,
      totalProductsSoldCount,
    };
  }, [filteredPerformances, totalRevenue]);

  // 3. Cancellations & No-Show Impact (+ Waitlist recoveries)
  const cancellationImpact = useMemo(() => {
    const cancelled = monthAllAppointments.filter((a) => a.status === "cancelled");
    const lostRevenue = cancelled.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

    const waitlistRecovered = filteredPerformances.filter(
      (a: any) => a.source === "waitlist" || Boolean(a.waitlistEntryId)
    );
    const recoveredRevenue = waitlistRecovered.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

    const totalBooked = monthAllAppointments.length;
    const cancelRate = totalBooked > 0 ? Math.round((cancelled.length / totalBooked) * 100) : 0;

    return {
      cancelledCount: cancelled.length,
      lostRevenue,
      cancelRate,
      recoveredCount: waitlistRecovered.length,
      recoveredRevenue,
    };
  }, [monthAllAppointments, filteredPerformances]);

  return (
    <div className="space-y-6">
      {/* =====================================================================
          SEZIONE PRO: RENDICONTAZIONE UTILE NETTO & VOCI DI SPESA PERSONALIZZABILI
          ===================================================================== */}
      {canUseNetProfit ? (
        <section className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-[#1a3a8f]">
                <Calculator className="w-3.5 h-3.5" />
                <span>Rendicontazione Utile Netto</span>
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                Spese del Salone, Tasse Stimate &amp; Utile Netto Reale
              </h2>
              <p className="text-xs text-slate-500">
                Inserisci le tue voci di spesa mensili e imposta la percentuale media di accantonamento tasse del tuo regime fiscale.
              </p>
            </div>
            <button
              type="button"
              onClick={openNewExpenseForm}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold transition-all active:scale-[0.98] cursor-pointer shadow-2xs shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Aggiungi Voce di Spesa</span>
            </button>
          </div>

          {/* Net Profit Waterfall Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
            <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Incasso Lordo
              </span>
              <span className="text-lg font-bold font-mono text-[#1a2035] mt-1 block">
                €{totalRevenue.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                – Provvigioni Staff
              </span>
              <span className="text-lg font-bold font-mono text-rose-600 mt-1 block">
                -€{totalCommissions.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                – Voci di Spesa ({activeExpenses.length})
              </span>
              <span className="text-lg font-bold font-mono text-rose-600 mt-1 block">
                -€{totalExpenses.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="bg-slate-50/80 border border-slate-200/70 rounded-2xl p-3.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                – Stima Tasse ({taxRate}%)
              </span>
              <span className="text-lg font-bold font-mono text-amber-700 mt-1 block">
                -€{estimatedTaxAmount.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div
              className={`rounded-2xl p-3.5 border ${
                netProfit >= 0
                  ? "bg-emerald-50/90 border-emerald-200 text-emerald-900"
                  : "bg-rose-50/90 border-rose-200 text-rose-900"
              }`}
            >
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                = Utile Netto Reale
              </span>
              <span className="text-xl font-extrabold font-mono mt-1 block">
                €{netProfit.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Tax Estimator + Expenses List Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Tax Rate Control */}
            <div className="lg:col-span-4 bg-slate-50/70 border border-slate-200/80 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1a2035] flex items-center gap-1.5">
                  <Percent className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  Stima Tasse / IVA Media
                </span>
                <span className="text-sm font-mono font-bold text-[#1a3a8f] bg-white px-2.5 py-0.5 rounded-xl border border-[#1a3a8f]/15">
                  {taxRate}%
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={60}
                step={1}
                value={taxRate}
                onChange={(e) => setTaxRate(Number(e.target.value))}
                className="w-full accent-[#1a3a8f] cursor-pointer"
              />

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={taxRate}
                  onChange={(e) => setTaxRate(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-20 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold text-[#1a2035] outline-none focus:border-[#1a3a8f]"
                />
                <button
                  type="button"
                  onClick={handleSaveTaxRate}
                  disabled={savingTax}
                  className="flex-1 bg-white hover:bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/25 rounded-xl px-3 py-1.5 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {taxSavedBadge ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Salvata</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingTax ? "Salvataggio..." : "Salva Aliquota"}</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Imposta liberamente la percentuale media del tuo regime (es. 15–20% forfettario, 30–40% ordinario) per una stima riservata al solo Titolare.
              </p>
            </div>

            {/* Custom Expenses List */}
            <div className="lg:col-span-8 space-y-3">
              {activeExpenses.length === 0 ? (
                <div className="bg-slate-50/70 border border-dashed border-slate-200 rounded-2xl p-6 text-center space-y-1.5">
                  <Wallet className="w-6 h-6 text-slate-300 mx-auto" />
                  <p className="text-xs font-bold text-slate-700">Nessuna voce di spesa inserita</p>
                  <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                    Aggiungi affitto, bollette, commercialista o fatture fornitori cabina per calcolare automaticamente l&apos;Utile Netto reale del tuo salone.
                  </p>
                </div>
              ) : (
                <div className="bg-slate-50/60 border border-slate-200/80 rounded-2xl divide-y divide-slate-200/60 max-h-[280px] overflow-y-auto custom-sidebar-scroll">
                  {activeExpenses.map((exp) => {
                    const salonLabel =
                      exp.salonId === "all"
                        ? "Generale"
                        : salons.find((s) => s.id === exp.salonId)?.name || "Sede";
                    return (
                      <div
                        key={exp.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 bg-white hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-[#1a2035] truncate">
                              {exp.name}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/70">
                              {exp.category}
                            </span>
                            <span className="text-[10px] font-medium text-slate-400 inline-flex items-center gap-1">
                              <Building2 className="w-3 h-3" />
                              {salonLabel}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs sm:text-sm font-mono font-bold text-rose-600">
                            -€{Number(exp.amount || 0).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <button
                            type="button"
                            onClick={() => openEditExpenseForm(exp)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#1a3a8f] hover:bg-[#eef2ff] cursor-pointer"
                            title="Modifica spesa"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteExpense(exp.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Elimina spesa"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#1a3a8f]">
                Incluso dal Piano Pro
              </span>
              <h3 className="text-sm sm:text-base font-bold text-[#1a2035]">
                Storico Mesi Passati + Rendicontazione Utile Netto &amp; Voci di Spesa
              </h3>
              <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">
                Con il piano <strong>Pro</strong> sblocchi lo storico completo di tutti i mesi passati e il bilancio reale del salone con le tue voci di spesa (affitto, bollette, fornitori) e la percentuale stimata di tasse.
              </p>
            </div>
          </div>
          {!isNativeApp && setCurrentTab && (
            <button
              type="button"
              onClick={() => setCurrentTab("account_info")}
              className="px-4 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
            >
              Scopri Piano Pro
            </button>
          )}
        </section>
      )}

      {/* =====================================================================
          SEZIONE ELITE AI: CRUSCOTTO "ANALISTA DEL SALONE" (3 BLOCCHI VISIVI)
          ===================================================================== */}
      {canUseSalonAnalyst ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-700">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>Analista del Salone</span>
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-[#1a2035] tracking-tight">
                Controllo Direzionale a Colpo d&apos;Occhio
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            {/* BLOCK 1: Mappa di Calore Poltrone Vuote (Giorni x Fasce Orarie) */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#1a2035] flex items-center gap-2">
                    <Flame className="w-4 h-4 text-[#1a3a8f]" />
                    <span>Mappa Poltrone Vuote</span>
                  </h3>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Giorni × Orari</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Individua subito le fasce orarie più scariche su cui concentrare promozioni o turni.
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-center border-separate border-spacing-1 text-[11px]">
                  <thead>
                    <tr className="text-[10px] font-bold text-slate-400 uppercase">
                      <th className="text-left pr-1">Fascia</th>
                      {WEEKDAYS.map((d) => (
                        <th key={d.key} className="py-1">
                          {d.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {TIME_SLOTS.map((slot) => (
                      <tr key={slot.key}>
                        <td className="text-left pr-1.5 py-1 whitespace-nowrap">
                          <span className="block font-bold text-[#1a2035] text-[10px] leading-tight">
                            {slot.label}
                          </span>
                          <span className="block text-[9px] text-slate-400">{slot.sub}</span>
                        </td>
                        {WEEKDAYS.map((d) => {
                          const count = heatmapData.counts[`${d.key}_${slot.key}`] || 0;
                          const ratio = count / heatmapData.maxCount;
                          const bgClass =
                            count === 0
                              ? "bg-slate-100 text-slate-400"
                              : ratio < 0.35
                              ? "bg-amber-100 text-amber-900 font-bold"
                              : ratio < 0.7
                              ? "bg-blue-100 text-[#1a3a8f] font-bold"
                              : "bg-[#1a3a8f] text-white font-bold";
                          return (
                            <td key={d.key}>
                              <div
                                className={`h-8 rounded-xl flex items-center justify-center tabular-nums ${bgClass}`}
                                title={`${d.label} ${slot.label}: ${count} appuntamenti`}
                              >
                                {count}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                {heatmapData.hasData ? (
                  <>
                    <span className="text-amber-800 bg-amber-50 border border-amber-200/70 px-2.5 py-1 rounded-xl font-semibold">
                      Più scarica: <strong>{heatmapData.emptiestLabel}</strong>
                    </span>
                    <span className="text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/15 px-2.5 py-1 rounded-xl font-semibold">
                      Picco: <strong>{heatmapData.busiestLabel}</strong>
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400">Registra prestazioni nel mese per popolare la mappa.</span>
                )}
              </div>
            </div>

            {/* BLOCK 2: Indice di Rivendita & Scontrino Medio per Collaboratore */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#1a2035] flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-emerald-600" />
                    <span>Rivendita &amp; Scontrino Medio</span>
                  </h3>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Per Staff</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Scontrino medio e quota clienti che escono con almeno un prodotto rivendita.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-[#eef2ff]/70 border border-[#1a3a8f]/15 rounded-2xl p-3">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block">
                    Scontrino Medio
                  </span>
                  <span className="text-lg font-mono font-bold text-[#1a3a8f] block mt-0.5">
                    €{collaboratorAnalytics.overallAvgTicket.toFixed(2)}
                  </span>
                </div>
                <div className="bg-emerald-50/80 border border-emerald-200/70 rounded-2xl p-3">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-700 block">
                    Indice Rivendita
                  </span>
                  <span className="text-lg font-mono font-bold text-emerald-800 block mt-0.5">
                    {collaboratorAnalytics.overallRetailRate}%
                    <span className="text-[10px] font-sans font-medium text-emerald-700 ml-1">
                      ({collaboratorAnalytics.totalProductsSoldCount} pz)
                    </span>
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 max-h-56 overflow-y-auto custom-sidebar-scroll pr-1">
                {collaboratorAnalytics.staffList.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Nessun dato collaboratore nel periodo selezionato.
                  </p>
                ) : (
                  collaboratorAnalytics.staffList.map((st) => (
                    <div key={st.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#1a2035] truncate max-w-[140px]">
                          {st.name}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-slate-700">
                          €{st.avgTicket.toFixed(0)} medio ·{" "}
                          <strong className="text-emerald-700">{st.retailRate}% riv.</strong>
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full transition-all"
                          style={{ width: `${Math.min(100, Math.max(6, st.retailRate))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* BLOCK 3: Impatto Disdette & No-Show */}
            <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#1a2035] flex items-center gap-2">
                    <CalendarX2 className="w-4 h-4 text-rose-600" />
                    <span>Disdette &amp; No-Show</span>
                  </h3>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Impatto €</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Valore economico degli appuntamenti annullati e slot recuperati con la Lista d&apos;Attesa.
                </p>
              </div>

              <div className="space-y-3">
                <div className="bg-rose-50/80 border border-rose-200/70 rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
                      Incasso Sfumato ({cancellationImpact.cancelledCount} disdette)
                    </span>
                    <span className="text-2xl font-mono font-extrabold text-rose-700 block mt-0.5">
                      €{cancellationImpact.lostRevenue.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl bg-white text-rose-700 border border-rose-200 text-xs font-bold font-mono shrink-0">
                    {cancellationImpact.cancelRate}%
                  </span>
                </div>

                <div className="bg-emerald-50/80 border border-emerald-200/70 rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                      Recuperati via Lista d&apos;Attesa ({cancellationImpact.recoveredCount} slot)
                    </span>
                    <span className="text-xl font-mono font-extrabold text-emerald-800 block mt-0.5">
                      +€{cancellationImpact.recoveredRevenue.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <TrendingUp className="w-5 h-5 text-emerald-600 shrink-0" />
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
                {cancellationImpact.cancelledCount === 0
                  ? "Ottimo risultato: nessuna disdetta registrata nel periodo selezionato."
                  : "Usa i Promemoria Email 24h e la Lista d'Attesa WhatsApp in Agenda per ridurre le poltrone saltate."}
              </p>
            </div>
          </div>
        </section>
      ) : (
        <section className="bg-gradient-to-br from-[#1a3a8f]/5 to-amber-50/60 border border-amber-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-700">
                Incluso nel Piano Elite AI
              </span>
              <h3 className="text-sm sm:text-base font-bold text-[#1a2035]">
                Cruscotto Analista del Salone (3 Viste Direzionali a Colpo d&apos;Occhio)
              </h3>
              <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                Sblocca subito: <strong>1) Mappa di Calore Poltrone Vuote</strong> (giorni × orari),{" "}
                <strong>2) Indice di Rivendita &amp; Scontrino Medio per Collaboratore</strong> e{" "}
                <strong>3) Impatto Economico Disdette &amp; No-Show</strong>.
              </p>
            </div>
          </div>
          {!isNativeApp && setCurrentTab && (
            <button
              type="button"
              onClick={() => setCurrentTab("account_info")}
              className="px-4 py-2.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
            >
              Scopri Elite AI
            </button>
          )}
        </section>
      )}

      {/* Overlay Modal: Aggiungi / Modifica Voce di Spesa */}
      {showExpenseForm &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[999] bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
            onClick={() => {
              if (!savingExpense) setShowExpenseForm(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="expense-modal-title"
          >
            <form
              onSubmit={handleSaveExpense}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200/90 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-scaleIn"
            >
              {/* Modal Header */}
              <div className="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-3 bg-slate-50/70">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] flex items-center justify-center shrink-0">
                    <Wallet className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3
                      id="expense-modal-title"
                      className="text-base font-bold text-[#1a2035] tracking-tight"
                    >
                      {editingExpense ? "Modifica Voce di Spesa" : "Nuova Voce di Spesa Mensile"}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Inclusa automaticamente nel calcolo dell&apos;Utile Netto reale.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingExpense}
                  onClick={() => setShowExpenseForm(false)}
                  aria-label="Chiudi modale"
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Nome Voce *
                    </label>
                    <input
                      type="text"
                      required
                      autoFocus
                      placeholder="Es. Affitto Locale, Fornitore Colore, Luce..."
                      value={expName}
                      onChange={(e) => setExpName(e.target.value)}
                      className="w-full bg-slate-50/70 focus:bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-medium text-[#1a2035] outline-none focus:border-[#1a3a8f] transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Categoria
                    </label>
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value)}
                      className="w-full bg-slate-50/70 focus:bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-medium text-[#1a2035] outline-none focus:border-[#1a3a8f] transition-colors"
                    >
                      {EXPENSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Importo Mensile (€) *
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      placeholder="Es. 850"
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      className="w-full bg-slate-50/70 focus:bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-mono font-bold text-[#1a2035] outline-none focus:border-[#1a3a8f] transition-colors"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Sede di Riferimento
                    </label>
                    <select
                      value={expSalonId}
                      onChange={(e) => setExpSalonId(e.target.value)}
                      disabled={salons.length === 0}
                      className="w-full bg-slate-50/70 focus:bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-medium text-[#1a2035] outline-none focus:border-[#1a3a8f] transition-colors disabled:opacity-60"
                    >
                      <option value="all">Tutte le Sedi (Generale)</option>
                      {salons.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Note (Opzionale)
                    </label>
                    <input
                      type="text"
                      placeholder="Es. Scadenza giorno 5 del mese, contratto annuale..."
                      value={expNotes}
                      onChange={(e) => setExpNotes(e.target.value)}
                      className="w-full bg-slate-50/70 focus:bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-medium text-[#1a2035] outline-none focus:border-[#1a3a8f] transition-colors"
                    />
                  </div>
                </div>

                {salons.length === 0 && (
                  <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200/80 rounded-2xl px-3.5 py-2.5">
                    Crea prima almeno una sede nella sezione Sedi per poter registrare voci di spesa.
                  </p>
                )}
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={savingExpense}
                  onClick={() => setShowExpenseForm(false)}
                  className="px-4 py-2.5 rounded-2xl text-xs font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingExpense || salons.length === 0}
                  className="px-5 py-2.5 rounded-2xl text-xs font-bold text-white bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] transition-all cursor-pointer shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {savingExpense ? "Salvataggio..." : editingExpense ? "Aggiorna Voce" : "Salva Spesa"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
