import React, { useState, useEffect, useMemo } from "react";
import { useBusiness } from "../context/BusinessContext";
import { collection, query, where, onSnapshot, addDoc } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { hasCommissionsAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import { exportWorkbookFile } from "../lib/fileExport";
import { 
  Percent, 
  TrendingUp, 
  Scissors, 
  Package, 
  Calendar, 
  ChevronDown, 
  ChevronUp, 
  Loader2,
  Building2,
  Users,
  Info,
  FileSpreadsheet,
  Download,
  Search,
  Lock,
  ArrowRight,
  X
} from "lucide-react";
import { Appointment, TeamMember } from "../types";

interface CollaboratorMonthlySummary {
  staffName: string;
  role: string;
  serviceCommissions: number;
  productCommissions: number;
  totalCommissions: number;
  servicesPerformedCount: number;
  productsSoldCount: number;
  servicesDetail: Array<{
    date: string;
    customerName: string;
    serviceName: string;
    price: number;
    pct: number;
    earned: number;
  }>;
  productsDetail: Array<{
    date: string;
    customerName: string;
    productName: string;
    price: number;
    qty: number;
    pct: number;
    earned: number;
  }>;
}

interface CommissionsScreenProps {
  setCurrentTab?: (tab: string) => void;
}

export default function CommissionsScreen({ setCurrentTab }: CommissionsScreenProps = {}) {
  const { user, salons, services, ownerId, userRole, userSalonIds, businessSettings } = useBusiness();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [productSales, setProductSales] = useState<any[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [monthlyReportCount, setMonthlyReportCount] = useState<number>(0);
  
  // Date selection: Default to current year and month (YYYY-MM)
  const currentYYYYMM = () => {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    return `${d.getFullYear()}-${mm}`;
  };
  const [selectedMonth, setSelectedMonth] = useState<string>(currentYYYYMM());
  const [selectedSalonId, setSelectedSalonId] = useState<string>("all");
  const [expandedStaff, setExpandedStaff] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const canUseCommissions = hasCommissionsAccess(businessSettings?.userPlan);
  const isNativeApp = detectIsMobileApp();

  useEffect(() => {
    if (!ownerId || !canUseCommissions) return;
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const q = query(
      collection(db, "reports_history"),
      where("ownerId", "==", ownerId),
      where("createdAt", ">=", startOfMonth)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const sectionCount = snap.docs.filter((d) => {
          const data = d.data();
          return data.reportType === "commissions_list" || data.type === "commissions_export";
        }).length;
        setMonthlyReportCount(sectionCount);
      },
      (err) => console.error("Error reading reports history:", err)
    );
    return () => unsub();
  }, [ownerId, canUseCommissions]);

  // Export to XLSX (unlimited on Pro/Elite)
  const handleExportCommissionsXLSX = async () => {
    if (!canUseCommissions || monthlyData.length === 0) return;

    const rows: any[] = [];
    monthlyData.forEach((staff) => {
      // Summary row for staff
      rows.push({
        "Collaboratore": staff.staffName,
        "Ruolo": staff.role,
        "Tipo": "Riepilogo",
        "Data": "",
        "Cliente": "",
        "Elemento / Servizio": `Servizi: ${staff.servicesPerformedCount} | Prodotti: ${staff.productsSoldCount}`,
        "Importo Incassato (€)": "",
        "Provvigione (%)": "",
        "Totale Provvigione (€)": staff.totalCommissions.toFixed(2),
      });

      // Detailed services
      staff.servicesDetail.forEach((srv) => {
        rows.push({
          "Collaboratore": staff.staffName,
          "Ruolo": staff.role,
          "Tipo": "Trattamento",
          "Data": srv.date,
          "Cliente": srv.customerName,
          "Elemento / Servizio": srv.serviceName,
          "Importo Incassato (€)": srv.price.toFixed(2),
          "Provvigione (%)": `${srv.pct}%`,
          "Totale Provvigione (€)": srv.earned.toFixed(2),
        });
      });

      // Detailed products
      staff.productsDetail.forEach((prd) => {
        rows.push({
          "Collaboratore": staff.staffName,
          "Ruolo": staff.role,
          "Tipo": "Prodotto",
          "Data": prd.date,
          "Cliente": prd.customerName,
          "Elemento / Servizio": `${prd.productName} (x${prd.qty})`,
          "Importo Incassato (€)": prd.price.toFixed(2),
          "Provvigione (%)": `${prd.pct}%`,
          "Totale Provvigione (€)": prd.earned.toFixed(2),
        });
      });
    });

    const XLSX = await import("xlsx");
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Provvigioni");
    await exportWorkbookFile(XLSX, workbook, `Provvigioni_${selectedMonth}.xlsx`);

    if (ownerId) {
      try {
        await addDoc(collection(db, "reports_history"), {
          ownerId,
          reportType: "commissions_list",
          type: "commissions_export",
          month: selectedMonth,
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn("Could not log report export:", err);
      }
    }
  };

  // Subscribe to Team
  useEffect(() => {
    if (!ownerId) return;
    const q = query(collection(db, "team"), where("ownerId", "==", ownerId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const fetched = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as TeamMember[];
        // Deduplicate team members by email to prevent showing clones
        const uniqueMap = new Map<string, TeamMember>();
        fetched.forEach(m => {
          const emailKey = m.email?.trim().toLowerCase();
          if (emailKey) {
            const existing = uniqueMap.get(emailKey);
            if (!existing || m.id === emailKey) {
              uniqueMap.set(emailKey, m);
            }
          } else {
            uniqueMap.set(m.id, m);
          }
        });
        setTeam(Array.from(uniqueMap.values()));
      },
      (error) => {
        console.error("Error fetching team in commissions:", error);
        handleFirestoreError(error, OperationType.LIST, "team");
      }
    );
    return () => unsubscribe();
  }, [ownerId]);

  // Subscribe to Completed/Confirmed Appointments
  useEffect(() => {
    if (!ownerId) return;
    const q = query(
      collection(db, "appointments"), 
      where("ownerId", "==", ownerId)
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const fetched = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as Appointment[];
        // Keep completed and confirmed appointments for commissions calculation
        const validAppts = fetched.filter(a => a.status === "completed" || a.status === "confirmed");
        setAppointments(validAppts);
        setLoading(false);
      },
      (error) => {
        console.error("Error fetching appointments in commissions:", error);
        handleFirestoreError(error, OperationType.LIST, "appointments");
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, [ownerId]);

  // Subscribe to Product Sales
  useEffect(() => {
    if (!ownerId) return;
    const q = query(collection(db, "product_sales"), where("ownerId", "==", ownerId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const fetched = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setProductSales(fetched);
      },
      (error) => {
        console.error("Error fetching product sales in commissions:", error);
        handleFirestoreError(error, OperationType.LIST, "product_sales");
      }
    );
    return () => unsubscribe();
  }, [ownerId]);

  // Filter salons allowed for receptionist constraint
  const allowedSalons = useMemo(() => {
    if (userRole === "receptionist" && userSalonIds && userSalonIds.length > 0) {
      return salons.filter(s => userSalonIds.includes(s.id));
    }
    return salons;
  }, [salons, userRole, userSalonIds]);

  // Calculate Aggregations for the chosen Year-Month and selected Salon
  const monthlyData = useMemo(() => {
    const summaryMap: Record<string, CollaboratorMonthlySummary> = {};

    // Helper to initialize staff summary
    const getOrInitSummary = (name: string): CollaboratorMonthlySummary => {
      const trimmed = name.trim();
      if (!summaryMap[trimmed]) {
        const teamMember = team.find(t => t.name.toLowerCase() === trimmed.toLowerCase());
        const roleLabel = teamMember 
          ? (teamMember.role === "receptionist" ? "Receptionist" : "Collaboratore") 
          : "Esterno / Altro";
        
        summaryMap[trimmed] = {
          staffName: trimmed,
          role: roleLabel,
          serviceCommissions: 0,
          productCommissions: 0,
          totalCommissions: 0,
          servicesPerformedCount: 0,
          productsSoldCount: 0,
          servicesDetail: [],
          productsDetail: []
        };
      }
      return summaryMap[trimmed];
    };

    // 1. Process Services Performed on Completed/Confirmed Appointments
    appointments.forEach((appt) => {
      // Filter by Month YYYY-MM
      if (!appt.date || !appt.date.startsWith(selectedMonth)) return;
      // Filter by SalonId
      if (selectedSalonId !== "all" && appt.salonId !== selectedSalonId) return;
      // If receptionist logged in, constrain to receptionist allowed salons
      if (userRole === "receptionist" && userSalonIds && !userSalonIds.includes(appt.salonId)) return;

      // Check if new array schema of sub-services performed exists
      if (appt.servicesPerformed && Array.isArray(appt.servicesPerformed) && appt.servicesPerformed.length > 0) {
        appt.servicesPerformed.forEach((perf) => {
          const rawStaff = perf.staffName || "Qualsiasi";
          const staffNames = rawStaff.split(",").map(n => n.trim()).filter(Boolean);
          const staffCount = staffNames.length;
          
          const totalCommEarned = perf.commissionEarned || 0;
          const splitCommEarned = staffCount > 0 ? totalCommEarned / staffCount : 0;
          const pct = perf.commissionPercentage || 0;

          staffNames.forEach((staff) => {
            const staffSummary = getOrInitSummary(staff);
            staffSummary.servicesPerformedCount += 1;
            staffSummary.serviceCommissions += splitCommEarned;
            staffSummary.totalCommissions += splitCommEarned;
            staffSummary.servicesDetail.push({
              date: appt.date,
              customerName: appt.customerName || "Cliente Anonimo",
              serviceName: perf.serviceName || "Servizio generico",
              price: perf.price || 0,
              pct: pct,
              earned: splitCommEarned
            });
          });
        });
      } else {
        // Fallback / Dynamic calculation for legacy or confirmed appointments with missing servicesPerformed
        const sIds = (appt.serviceId || "").split(",").map(id => id.trim()).filter(Boolean);
        const rawStaff = appt.staffName || "Qualsiasi";
        const staffNames = rawStaff.split(",").map(n => n.trim()).filter(Boolean);
        const staffCount = staffNames.length;

        if (sIds.length > 0 && staffCount > 0) {
          if (sIds.length === 1) {
            const sId = sIds[0];
            const srv = services.find(s => s.id === sId);
            const pct = srv?.commissionPercentage || 0;
            const totalCommEarned = appt.price * (pct / 100);
            const splitCommEarned = totalCommEarned / staffCount;

            staffNames.forEach((staff) => {
              const staffSummary = getOrInitSummary(staff);
              staffSummary.servicesPerformedCount += 1;
              staffSummary.serviceCommissions += splitCommEarned;
              staffSummary.totalCommissions += splitCommEarned;
              staffSummary.servicesDetail.push({
                date: appt.date,
                customerName: appt.customerName || "Cliente Anonimo",
                serviceName: appt.serviceName || "Servizio generico",
                price: appt.price,
                pct: pct,
                earned: splitCommEarned
              });
            });
          } else {
            // Distribute total actual price proportionally among matching services
            const matchedServices = sIds.map(id => services.find(s => s.id === id)).filter(Boolean);
            const basePriceSum = matchedServices.reduce((sum, s) => sum + (s.price || 0), 0) || 1;

            matchedServices.forEach((srv) => {
              const srvActualPrice = appt.price * ((srv.price || 0) / basePriceSum);
              const pct = srv.commissionPercentage || 0;
              const totalCommEarned = srvActualPrice * (pct / 100);
              const splitCommEarned = totalCommEarned / staffCount;

              staffNames.forEach((staff) => {
                const staffSummary = getOrInitSummary(staff);
                staffSummary.servicesPerformedCount += 1;
                staffSummary.serviceCommissions += splitCommEarned;
                staffSummary.totalCommissions += splitCommEarned;
                staffSummary.servicesDetail.push({
                  date: appt.date,
                  customerName: appt.customerName || "Cliente Anonimo",
                  serviceName: srv.name || "Servizio generico",
                  price: srvActualPrice,
                  pct: pct,
                  earned: splitCommEarned
                });
              });
            });
          }
        }
      }
    });

    // 2. Process Product Sales with split calculation
    productSales.forEach((sale) => {
      // Filter by Month YYYY-MM
      if (!sale.date || !sale.date.startsWith(selectedMonth)) return;
      // Filter by SalonId
      if (selectedSalonId !== "all" && sale.salonId !== selectedSalonId) return;
      // If receptionist logged in, constrain to receptionist allowed salons
      if (userRole === "receptionist" && userSalonIds && !userSalonIds.includes(sale.salonId)) return;

      const rawStaff = sale.staffName || "Qualsiasi";
      const staffNames = rawStaff.split(",").map(n => n.trim()).filter(Boolean);
      const staffCount = staffNames.length;

      const totalCommEarned = sale.commissionEarned || 0;
      const splitCommEarned = staffCount > 0 ? totalCommEarned / staffCount : 0;
      const pct = sale.commissionPercentage || 0;

      staffNames.forEach((staff) => {
        const staffSummary = getOrInitSummary(staff);
        const qty = Number(sale.quantity || 1);
        staffSummary.productsSoldCount += qty;
        staffSummary.productCommissions += splitCommEarned;
        staffSummary.totalCommissions += splitCommEarned;
        staffSummary.productsDetail.push({
          date: sale.date,
          customerName: sale.customerName || "Cliente Anonimo",
          productName: sale.productName || "Prodotto generico",
          price: sale.price || 0,
          qty: qty,
          pct: pct,
          earned: splitCommEarned
        });
      });
    });

    // Convert Record to Array and sort by total commissions descending
    return Object.values(summaryMap).sort((a, b) => b.totalCommissions - a.totalCommissions);
  }, [appointments, productSales, team, services, selectedMonth, selectedSalonId, userRole, userSalonIds]);

  // Filter by search
  const filteredMonthlyData = useMemo(() => {
    if (!searchQuery.trim()) return monthlyData;
    const q = searchQuery.toLowerCase().trim();
    return monthlyData.filter(m => 
      m.staffName.toLowerCase().includes(q) || 
      m.role.toLowerCase().includes(q)
    );
  }, [monthlyData, searchQuery]);

  // Overall Business Totals
  const businessTotals = useMemo(() => {
    return monthlyData.reduce(
      (totals, staff) => {
        totals.services += staff.serviceCommissions;
        totals.products += staff.productCommissions;
        totals.grandTotal += staff.totalCommissions;
        return totals;
      },
      { services: 0, products: 0, grandTotal: 0 }
    );
  }, [monthlyData]);

  const toggleExpandStaff = (name: string) => {
    setExpandedStaff(prev => (prev === name ? null : name));
  };

  const getMonthNameItalian = (yearMonthStr: string) => {
    if (!yearMonthStr) return "";
    const parts = yearMonthStr.split("-");
    if (parts.length < 2) return yearMonthStr;
    const year = parts[0];
    const monthIndex = parseInt(parts[1], 10) - 1;
    const monthNames = [
      "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
      "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"
    ];
    return `${monthNames[monthIndex]} ${year}`;
  };

  if (!canUseCommissions) {
    return (
      <div className="space-y-6 animate-pageFade max-w-5xl mx-auto pb-12" id="commissions-screen">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-10 shadow-2xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-xs font-bold">
                <Lock className="w-3.5 h-3.5" />
                Funzione inclusa nei piani Pro ed Elite AI
              </span>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
                Provvigioni Automatiche Collaboratori
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Imposta le percentuali di guadagno su trattamenti e rivendita prodotti: ad ogni chiusura cassa SforbiciaSmart calcola in automatico il maturato mensile di ogni collaboratore, con divisione automatica sui lavori in coppia ed export Excel pronti per il commercialista.
              </p>
            </div>
            {!isNativeApp && userRole === "owner" && setCurrentTab && (
              <button
                type="button"
                onClick={() => setCurrentTab("account_info")}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold shadow-sm transition-all cursor-pointer shrink-0"
              >
                <span>Passa al Piano Pro</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-4 space-y-1.5">
              <div className="w-9 h-9 rounded-xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center">
                <Scissors className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-[#1a2035]">Quota Servizi</h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Percentuale personalizzata per singolo servizio di listino, accreditata al check-out.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-4 space-y-1.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Package className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-[#1a2035]">Incentivi Rivendita</h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Calcolo immediato delle provvigioni sui prodotti venduti al banco per motivare il team.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 border border-slate-200/70 p-4 space-y-1.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
                <FileSpreadsheet className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-[#1a2035]">Export Excel Illimitati</h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Scarica il dettaglio mese per mese di ogni collaboratore con un solo clic.
              </p>
            </div>
          </div>

          {isNativeApp && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5">
              Questa funzionalità è inclusa nei profili Pro ed Elite AI e non è attiva sull&apos;account corrente.
            </p>
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-[#1a3a8f]" />
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
          Calcolo provvigioni in corso...
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-pageFade max-w-7xl mx-auto pb-12" id="commissions-screen">
      
      {/* 1. Header con palette originale (#1a2035 e #1a3a8f) in stile Apple */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15 text-xs font-semibold tracking-wide shadow-2xs">
              <Percent className="w-3.5 h-3.5 text-[#1a3a8f]" />
              <span>Incentivi & Provvigioni</span>
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
            Percentuali Collaboratori
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-xl">
            Monitora le provvigioni maturate dal team sui trattamenti eseguiti in salone e sui prodotti venduti al dettaglio.
          </p>
        </div>

        {/* Action Controls Header in stile Apple */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Dynamic Monthly Report Indicator */}
          <div className="px-3.5 py-2 rounded-2xl border flex items-center gap-2.5 shadow-2xs font-medium bg-[#eef2ff]/80 border-[#1a3a8f]/15 text-[#1a3a8f]">
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#1a3a8f]" />
            <div className="text-left leading-tight">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">Report Provvigioni</span>
              <span className="text-[11px] font-semibold">
                {monthlyReportCount} / ∞ <span className="text-[9px] font-normal text-emerald-600">(Illimitati)</span>
              </span>
            </div>
          </div>

          {/* Pulsante "Come Funziona" */}
          <button
            type="button"
            onClick={() => setShowGuide(!showGuide)}
            className={`px-4 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer border ${
              showGuide 
                ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-xs" 
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-2xs"
            }`}
            title="Come vengono calcolate e impostate le percentuali"
          >
            <Info className="w-3.5 h-3.5" />
            <span>Come Funziona</span>
          </button>

          {/* Export Excel */}
          <button
            type="button"
            onClick={handleExportCommissionsXLSX}
            disabled={monthlyData.length === 0}
            className="px-4 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-2xs disabled:opacity-40"
            title="Esporta il resoconto provvigioni in formato Excel (.xlsx)"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>Esporta XLSX</span>
          </button>
        </div>
      </div>

      {/* 2. Guida Informativa Collapsible in stile Apple */}
      {showGuide && (
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs animate-fadeIn space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-[#1a2035] tracking-tight flex items-center gap-2">
                <Percent className="w-4 h-4 text-[#1a3a8f]" />
                Come vengono calcolate le percentuali e le provvigioni
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
                Il sistema calcola automaticamente i compensi in base alle percentuali configurate sul listino servizi e sul magazzino prodotti.
              </p>
            </div>
            {monthlyData.length > 0 && (
              <button
                onClick={handleExportCommissionsXLSX}
                className="px-3.5 py-1.5 bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#1a3a8f] text-xs font-semibold rounded-2xl transition-all active:scale-[0.98] flex items-center gap-1.5 cursor-pointer shrink-0 border border-[#1a3a8f]/10 shadow-2xs"
              >
                <Download className="w-3.5 h-3.5" />
                Scarica Report ({getMonthNameItalian(selectedMonth)})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-2">
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">1. Servizi & Listino</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Imposta la % di provvigione desiderata su ogni singolo servizio dal menù <em>Listino Trattamenti</em>.</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">2. Magazzino Prodotti</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Imposta la % sulle vendite dei prodotti al dettaglio direttamente dal menù <em>Magazzino</em>.</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">3. Cassa & Check-out</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Al saldo dell'appuntamento o vendita, assegna il collaboratore (con divisione automatica se multipli).</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">4. Storico & Report</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Consulta il riepilogo mese per mese, espandi il dettaglio delle prestazioni ed esporta in Excel.</p>
            </div>
          </div>
        </div>
      )}

      {/* 3. Barra Filtri Apple-Style: Mese di Riferimento, Sede Operativa e Ricerca */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white p-2.5 sm:p-3 rounded-3xl border border-slate-200/80 shadow-2xs">
        
        {/* Search input */}
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Cerca collaboratore per nome o ruolo..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-50/80 hover:bg-slate-100/70 focus:bg-white text-xs pl-10 pr-8 py-2.5 rounded-2xl border border-slate-200/80 focus:border-[#1a3a8f] outline-none text-[#1a2035] font-medium transition"
          />
          {searchQuery && (
            <button 
              onClick={() => setSearchQuery("")}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Date Selector & Sede Selectors in capsule Apple style */}
        <div className="flex flex-wrap items-center gap-2">
          
          {/* Monthly selector */}
          <div className="flex items-center gap-2 bg-slate-50/90 hover:bg-slate-100/80 border border-slate-200/80 px-3.5 py-2 rounded-2xl transition shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-[#1a3a8f]" />
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setExpandedStaff(null);
              }}
              className="bg-transparent outline-none text-xs font-semibold text-[#1a2035] cursor-pointer"
            />
          </div>

          {/* Salon selector */}
          {allowedSalons.length > 1 && (
            <div className="flex items-center gap-2 bg-slate-50/90 hover:bg-slate-100/80 border border-slate-200/80 px-3.5 py-2 rounded-2xl transition shadow-2xs">
              <Building2 className="w-3.5 h-3.5 text-[#1a3a8f]" />
              <select
                value={selectedSalonId}
                onChange={(e) => {
                  setSelectedSalonId(e.target.value);
                  setExpandedStaff(null);
                }}
                className="bg-transparent outline-none text-xs font-semibold text-[#1a2035] cursor-pointer"
              >
                <option value="all">Tutte le Sedi</option>
                {allowedSalons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

        </div>
      </div>

      {/* 4. KPI Bento Grid in Apple Style con Brand Colors (#1a2035 & #1a3a8f) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        
        {/* Total Earned Commissions */}
        <div className="bg-gradient-to-br from-[#1a3a8f] via-[#163380] to-[#0f2259] p-5 sm:p-6 rounded-3xl text-white shadow-sm shadow-[#1a3a8f]/20 relative overflow-hidden flex flex-col justify-between group transition-all duration-300 hover:shadow-md">
          <div className="absolute right-0 bottom-0 translate-x-3 translate-y-3 opacity-15 transition-transform duration-500 group-hover:scale-110">
            <TrendingUp className="w-32 h-32 stroke-[1.2]" />
          </div>
          <div>
            <span className="text-[11px] uppercase font-bold tracking-wider text-blue-200/90 block">
              Totale Provvigioni Aziendali
            </span>
            <h3 className="text-3xl sm:text-4xl font-bold tracking-tight mt-2">
              €{businessTotals.grandTotal.toFixed(2)}
            </h3>
          </div>
          <p className="text-xs text-blue-200/80 mt-4 font-medium flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            Nel mese di {getMonthNameItalian(selectedMonth)}
          </p>
        </div>

        {/* Services Commissions */}
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition-all duration-200 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
              Provvigioni su Trattamenti
            </span>
            <h3 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight mt-2">
              €{businessTotals.services.toFixed(2)}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1a3a8f] bg-[#eef2ff] px-3 py-1.5 rounded-2xl border border-[#1a3a8f]/10 w-max mt-4 shadow-2xs">
            <Scissors className="w-3.5 h-3.5" />
            <span>Quota Servizi</span>
          </div>
        </div>

        {/* Product Commissions */}
        <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition-all duration-200 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
              Provvigioni su Prodotti
            </span>
            <h3 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight mt-2">
              €{businessTotals.products.toFixed(2)}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-2xl border border-emerald-100 w-max mt-4 shadow-2xs">
            <Package className="w-3.5 h-3.5" />
            <span>Quota Vendite</span>
          </div>
        </div>

      </div>

      {/* 5. Main List & Collaborator Accordions in Apple Style */}
      <div className="bg-white border border-slate-200/80 rounded-3xl overflow-hidden shadow-2xs">
        <div className="px-6 py-4.5 border-b border-slate-100 flex justify-between items-center bg-slate-50/60 backdrop-blur-sm">
          <h3 className="text-base font-bold text-[#1a2035] tracking-tight flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1a3a8f]" />
            Riepilogo Compensi di {getMonthNameItalian(selectedMonth)}
          </h3>
          <span className="text-xs bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15 font-semibold px-3 py-1 rounded-full shadow-2xs">
            {filteredMonthlyData.length} Collaboratori {searchQuery ? "Filtrati" : "Attivi"}
          </span>
        </div>

        {filteredMonthlyData.length === 0 ? (
          <div className="p-12 text-center text-slate-400 font-medium space-y-2">
            <div className="w-14 h-14 rounded-3xl bg-slate-50 border border-slate-100 flex items-center justify-center mx-auto text-slate-300">
              <Percent className="w-7 h-7" />
            </div>
            <p className="text-sm font-semibold text-slate-700 pt-2">
              {searchQuery ? "Nessun collaboratore corrisponde alla ricerca." : "Nessuna provvigione registrata in questo mese."}
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              {searchQuery 
                ? "Prova a modificare i termini di ricerca." 
                : "Completa i check-out alla cassa assegnando i collaboratori per visualizzare automaticamente i dati aggiornati."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto custom-sidebar-scroll">
            {filteredMonthlyData.map((staff) => {
              const isExpanded = expandedStaff === staff.staffName;
              return (
                <div key={staff.staffName} className="transition-colors hover:bg-slate-50/50">
                  
                  {/* Row Header Card */}
                  <div 
                    onClick={() => toggleExpandStaff(staff.staffName)}
                    className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-12 h-12 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f] font-bold text-sm shrink-0 shadow-2xs">
                        {staff.staffName.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <h4 className="font-bold text-[#1a2035] text-sm tracking-tight">{staff.staffName}</h4>
                        <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/80 text-[11px] font-medium">
                          {staff.role}
                        </span>
                      </div>
                    </div>

                    {/* Breakdown and totals */}
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                      
                      <div className="text-left sm:text-right">
                        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Trattamenti (x{staff.servicesPerformedCount})</span>
                        <span className="text-xs font-bold text-[#1a2035]">€{staff.serviceCommissions.toFixed(2)}</span>
                      </div>

                      <div className="text-left sm:text-right">
                        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">Prodotti (x{staff.productsSoldCount})</span>
                        <span className="text-xs font-bold text-[#1a2035]">€{staff.productCommissions.toFixed(2)}</span>
                      </div>

                      <div className="text-left sm:text-right bg-[#eef2ff] px-4 py-2 rounded-2xl border border-[#1a3a8f]/15 shadow-2xs">
                        <span className="text-[10px] uppercase font-bold text-[#1a3a8f] tracking-wider block">Totale Maturato</span>
                        <span className="text-sm font-bold text-[#1a3a8f]">€{staff.totalCommissions.toFixed(2)}</span>
                      </div>

                      <div className="text-slate-400 self-center hidden sm:block pl-2">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${isExpanded ? "bg-[#eef2ff] text-[#1a3a8f]" : "text-slate-400"}`}>
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </div>
                      </div>

                    </div>
                  </div>

                  {/* Expanded Transaction Details */}
                  {isExpanded && (
                    <div className="px-5 sm:px-6 pb-6 pt-3 border-t border-slate-100 bg-slate-50/60 space-y-4 animate-fadeIn">
                      
                      {/* Services detail list */}
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#1a3a8f] uppercase tracking-wider">
                          <Scissors className="w-3.5 h-3.5" />
                          <span>Trattamenti eseguiti ({staff.servicesDetail.length})</span>
                        </div>
                        {staff.servicesDetail.length === 0 ? (
                          <p className="text-xs text-slate-400 font-medium bg-white p-3.5 rounded-2xl border border-slate-200/70">Nessun trattamento eseguito nel mese.</p>
                        ) : (
                          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto overflow-y-auto max-h-[320px] custom-sidebar-scroll shadow-2xs">
                            <table className="w-full text-left text-xs border-collapse min-w-[540px]">
                              <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,0.8)]">
                                <tr className="bg-slate-50 border-b border-slate-200/80 font-semibold text-slate-500 text-[11px] uppercase tracking-wider">
                                  <th className="py-3 px-4">Data</th>
                                  <th className="py-3 px-4">Cliente</th>
                                  <th className="py-3 px-4">Servizio</th>
                                  <th className="py-3 px-4 text-right">Incasso</th>
                                  <th className="py-3 px-4 text-center">Provv %</th>
                                  <th className="py-3 px-4 text-right">Provv €</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                {staff.servicesDetail.map((item, idx) => (
                                  <tr key={idx} className="hover:bg-slate-50/60 transition-colors">
                                    <td className="py-2.5 px-4 font-medium text-slate-400">{item.date}</td>
                                    <td className="py-2.5 px-4 font-semibold text-[#1a2035]">{item.customerName}</td>
                                    <td className="py-2.5 px-4">{item.serviceName}</td>
                                    <td className="py-2.5 px-4 text-right text-slate-600 font-mono">€{item.price.toFixed(2)}</td>
                                    <td className="py-2.5 px-4 text-center">
                                      <span className="bg-[#eef2ff] text-[#1a3a8f] font-semibold px-2 py-0.5 rounded-full text-[11px] border border-[#1a3a8f]/10">
                                        {item.pct}%
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-4 text-right text-[#1a3a8f] font-bold font-mono">€{item.earned.toFixed(2)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Products detail list */}
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 uppercase tracking-wider">
                          <Package className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Prodotti venduti al dettaglio ({staff.productsDetail.length})</span>
                        </div>
                        {staff.productsDetail.length === 0 ? (
                          <p className="text-xs text-slate-400 font-medium bg-white p-3.5 rounded-2xl border border-slate-200/70">Nessun prodotto venduto nel mese.</p>
                        ) : (
                          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto overflow-y-auto max-h-[320px] custom-sidebar-scroll shadow-2xs">
                            <table className="w-full text-left text-xs border-collapse min-w-[560px]">
                              <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,0.8)]">
                                <tr className="bg-slate-50 border-b border-slate-200/80 font-semibold text-slate-500 text-[11px] uppercase tracking-wider">
                                  <th className="py-3 px-4">Data</th>
                                  <th className="py-3 px-4">Cliente</th>
                                  <th className="py-3 px-4">Prodotto</th>
                                  <th className="py-3 px-4 text-center">Quantità</th>
                                  <th className="py-3 px-4 text-right">Prezzo Cad.</th>
                                  <th className="py-3 px-4 text-center">Provv %</th>
                                  <th className="py-3 px-4 text-right">Provv €</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                {staff.productsDetail.map((item, idx) => (
                                  <tr key={idx} className="hover:bg-slate-50/60 transition-colors">
                                    <td className="py-2.5 px-4 font-medium text-slate-400">{item.date}</td>
                                    <td className="py-2.5 px-4 font-semibold text-[#1a2035]">{item.customerName}</td>
                                    <td className="py-2.5 px-4">{item.productName}</td>
                                    <td className="py-2.5 px-4 text-center font-bold text-[#1a2035]">{item.qty}</td>
                                    <td className="py-2.5 px-4 text-right text-slate-600 font-mono">€{item.price.toFixed(2)}</td>
                                    <td className="py-2.5 px-4 text-center">
                                      <span className="bg-emerald-50 text-emerald-700 font-semibold px-2 py-0.5 rounded-full text-[11px] border border-emerald-100">
                                        {item.pct}%
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-4 text-right text-emerald-700 font-bold font-mono">€{item.earned.toFixed(2)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                    </div>
                  )}

                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
