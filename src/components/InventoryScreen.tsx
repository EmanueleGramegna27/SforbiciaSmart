import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { useBackgroundImport } from "../context/ImportContext";
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc,
  setDoc
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { exportWorkbookFile } from "../lib/fileExport";
import { 
  Package, 
  Search, 
  Plus, 
  Minus, 
  Edit2, 
  Trash2, 
  AlertTriangle, 
  X, 
  AlertCircle,
  DollarSign,
  Store,
  RefreshCw,
  Info,
  Percent,
  Download,
  Upload,
  FileSpreadsheet,
  Check,
  ChevronDown,
  ChevronUp,
  Tag,
  Boxes,
  TrendingUp,
  ShieldAlert,
  Lock,
  Loader2
} from "lucide-react";
import { Salon } from "../types";
import { getPlanLimits, hasBulkImportAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";

const normalizeSalonName = (name: string): string => {
  if (!name) return "";
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, "");
};

export interface InventoryItem {
  id: string;
  name: string;
  brand: string;
  category: string;
  usageType?: "retail" | "internal" | "both";
  quantity: number; // Sum of all retail stocks
  internalQuantity?: number; // Sum of all internal/cabin stocks
  minQuantity: number;
  price: number;
  ownerId: string;
  salonStocks?: { [salonId: string]: number }; // Retail stock per salon
  internalSalonStocks?: { [salonId: string]: number }; // Internal/cabin stock per salon
  commissionPercentage?: number;
}

interface InventoryScreenProps {
  setCurrentTab?: (tab: string) => void;
}

export default function InventoryScreen({ setCurrentTab }: InventoryScreenProps) {
  const { user, salons, ownerId, userRole, userSalonIds, businessSettings, receptionistPermissions } = useBusiness();
  const canManageInventory = userRole === "owner" || receptionistPermissions.canManageInventory;
  const canExportInventory = userRole === "owner" || receptionistPermissions.canExportExcel;
  const { showSuccess, showWarning, showError } = useNotification();
  const { isImporting, startImport } = useBackgroundImport();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedUsageType, setSelectedUsageType] = useState<"all" | "retail" | "internal">("all");
  const [onlyLowStock, setOnlyLowStock] = useState(false);

  // Per-section monthly report tracking (inventory_list)
  const isNativeApp = detectIsMobileApp();
  const planLimit = getPlanLimits(businessSettings?.userPlan).maxReportsPerMonth;
  const [monthlyReportCount, setMonthlyReportCount] = useState<number>(0);

  // Filter by Salon
  const [selectedSalonId, setSelectedSalonId] = useState<string>("all");

  // Guide accordion toggle
  const [showGuide, setShowGuide] = useState(false);

  // Selection states for custom Excel exporting
  const [selectedItemIds, setSelectedItemIds] = useState<Record<string, boolean>>({});

  // Product Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  
  // Refill (Carica Scorte) Modal
  const [refillModalOpen, setRefillModalOpen] = useState(false);
  const [refillProduct, setRefillProduct] = useState<InventoryItem | null>(null);
  const [refillSalonId, setRefillSalonId] = useState("");
  const [refillAmount, setRefillAmount] = useState("5");
  const [refillType, setRefillType] = useState<"add" | "remove">("add");
  const [refillStockBucket, setRefillStockBucket] = useState<"retail" | "internal">("retail");
  const [refillSaving, setRefillSaving] = useState(false);
  const [refillError, setRefillError] = useState("");

  // Product Form Fields (Dual stock: Retail + Internal per salon, no mandatory choice)
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("Shampoo");
  const [minQuantity, setMinQuantity] = useState("3");
  const [price, setPrice] = useState("15");
  const [commissionPercentage, setCommissionPercentage] = useState("0");
  const [formSalonStocks, setFormSalonStocks] = useState<{ [salonId: string]: string }>({});
  const [formInternalSalonStocks, setFormInternalSalonStocks] = useState<{ [salonId: string]: string }>({});
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Delete inline confirmation
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);

  const categoriesList = ["Shampoo", "Balsamo", "Tinta/Colore", "Trattamenti", "Attrezzatura", "Altro"];

  // Salons map
  const salonsMap = useMemo(() => {
    const map: Record<string, string> = {};
    salons.forEach((s) => {
      if (s.id && s.name) map[s.id] = s.name;
    });
    return map;
  }, [salons]);

  // Filter salons allowed for the current logged-in user
  const allowedSalons = useMemo(() => {
    if (userRole === "receptionist") {
      const allowedIds = userSalonIds || [];
      return salons.filter(s => allowedIds.includes(s.id));
    }
    return salons;
  }, [salons, userRole, userSalonIds]);

  // Set default salon filter if receptionist can only access specific salons
  useEffect(() => {
    if (userRole === "receptionist" && allowedSalons.length > 0 && selectedSalonId === "all") {
      setSelectedSalonId(allowedSalons[0].id);
    }
  }, [allowedSalons, userRole, selectedSalonId]);

  // Fetch inventory in real-time
  useEffect(() => {
    if (!user || !ownerId) return;

    setLoading(true);
    const q = query(collection(db, "inventory"), where("ownerId", "==", ownerId));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const fetched = snapshot.docs.map(d => ({
          id: d.id,
          ...d.data()
        })) as InventoryItem[];
        
        setItems(fetched.sort((a, b) => a.name.localeCompare(b.name)));
        setLoading(false);
      },
      (error) => {
        console.error("Error fetching inventory:", error);
        handleFirestoreError(error, OperationType.LIST, "inventory");
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user, ownerId]);

  // Subscribe to report history for current calendar month (PER SECTION: inventory_list)
  useEffect(() => {
    if (!ownerId) return;
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const q = query(
      collection(db, "reports_history"),
      where("ownerId", "==", ownerId),
      where("createdAt", ">=", startOfMonth)
    );
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const count = snapshot.docs.filter((d) => d.data().reportType === "inventory_list").length;
        setMonthlyReportCount(count);
      },
      (err) => console.error("Error reading inventory reports history:", err)
    );
    return () => unsub();
  }, [ownerId]);

  // Retrieve RETAIL stock quantity for a salon (backwards-compatible with legacy records)
  const getStockForSalon = (item: InventoryItem, salonId: string, salonsList: Salon[]): number => {
    if (item.usageType === "internal" && !item.internalSalonStocks) {
      return 0;
    }
    if (item.salonStocks && item.salonStocks[salonId] !== undefined) {
      return Number(item.salonStocks[salonId]) || 0;
    }
    if (!item.salonStocks || Object.keys(item.salonStocks).length === 0) {
      if (salonsList.length > 0 && salonsList[0].id === salonId) {
        return Number(item.quantity) || 0;
      }
    }
    return 0;
  };

  // Retrieve INTERNAL / CABIN stock quantity for a salon (backwards-compatible with legacy internal records)
  const getInternalStockForSalon = (item: InventoryItem, salonId: string, salonsList: Salon[]): number => {
    if (item.internalSalonStocks && item.internalSalonStocks[salonId] !== undefined) {
      return Number(item.internalSalonStocks[salonId]) || 0;
    }
    if (item.usageType === "internal" && !item.internalSalonStocks) {
      if (item.salonStocks && item.salonStocks[salonId] !== undefined) {
        return Number(item.salonStocks[salonId]) || 0;
      }
      if (salonsList.length > 0 && salonsList[0].id === salonId) {
        return Number(item.quantity) || 0;
      }
    }
    return 0;
  };

  const getTotalRetailStock = (item: InventoryItem): number => {
    if (item.usageType === "internal" && !item.internalSalonStocks) {
      return 0;
    }
    if (item.salonStocks && Object.keys(item.salonStocks).length > 0) {
      return Object.values(item.salonStocks).reduce((a: number, b: number) => a + (Number(b) || 0), 0);
    }
    return Number(item.quantity) || 0;
  };

  const getTotalInternalStock = (item: InventoryItem): number => {
    if (item.internalSalonStocks && Object.keys(item.internalSalonStocks).length > 0) {
      return Object.values(item.internalSalonStocks).reduce((a: number, b: number) => a + (Number(b) || 0), 0);
    }
    if (item.usageType === "internal" && !item.internalSalonStocks) {
      if (item.salonStocks && Object.keys(item.salonStocks).length > 0) {
        return Object.values(item.salonStocks).reduce((a: number, b: number) => a + (Number(b) || 0), 0);
      }
      return Number(item.quantity) || 0;
    }
    return Number(item.internalQuantity) || 0;
  };

  const deriveUsageType = (retailTotal: number, internalTotal: number): "retail" | "internal" | "both" => {
    if (retailTotal > 0 && internalTotal > 0) return "both";
    if (internalTotal > 0 && retailTotal === 0) return "internal";
    return "retail";
  };

  // Quick quantity updates (inline +1 on active bucket: internal when viewing internal tab, otherwise retail)
  const handleQuickAdjust = async (item: InventoryItem, amount: number) => {
    const targetBucket: "retail" | "internal" =
      selectedUsageType === "internal"
        ? "internal"
        : getTotalRetailStock(item) === 0 && getTotalInternalStock(item) > 0
          ? "internal"
          : "retail";

    if (selectedSalonId === "all") {
      openRefillModal(item, amount > 0 ? "add" : "remove", targetBucket);
      return;
    }

    try {
      const docRef = doc(db, "inventory", item.id);
      if (targetBucket === "internal") {
        const baseInternal: { [salonId: string]: number } = {};
        salons.forEach((s) => {
          baseInternal[s.id] = getInternalStockForSalon(item, s.id, salons);
        });
        const nextVal = Math.max(0, (baseInternal[selectedSalonId] || 0) + amount);
        const updatedInternal: Record<string, number> = { ...baseInternal, [selectedSalonId]: nextVal };
        const internalQty = Object.values(updatedInternal).reduce((a, b) => a + b, 0);
        const retailQty = getTotalRetailStock(item);

        await updateDoc(docRef, {
          internalSalonStocks: updatedInternal,
          internalQuantity: internalQty,
          usageType: deriveUsageType(retailQty, internalQty),
        });
      } else {
        const baseRetail: { [salonId: string]: number } = {};
        salons.forEach((s) => {
          baseRetail[s.id] = getStockForSalon(item, s.id, salons);
        });
        const nextVal = Math.max(0, (baseRetail[selectedSalonId] || 0) + amount);
        const updatedStocks: Record<string, number> = { ...baseRetail, [selectedSalonId]: nextVal };
        const totalQty = Object.values(updatedStocks).reduce((a, b) => a + b, 0);
        const internalQty = getTotalInternalStock(item);

        await updateDoc(docRef, {
          salonStocks: updatedStocks,
          quantity: totalQty,
          usageType: deriveUsageType(totalQty, internalQty),
        });
      }
    } catch (err: any) {
      console.error("Error adjusting inventory quantity:", err);
      handleFirestoreError(err, OperationType.UPDATE, `inventory/${item.id}`);
    }
  };

  // Quick "-1 Uso Interno / Cabina" decrement (decrements ONLY internal stock, never touches retail stock or revenue)
  const handleQuickInternalUse = async (item: InventoryItem) => {
    const targetSalonId =
      selectedSalonId !== "all"
        ? selectedSalonId
        : allowedSalons.length === 1
          ? allowedSalons[0].id
          : null;

    if (!targetSalonId) {
      openRefillModal(item, "remove", "internal");
      setRefillAmount("1");
      return;
    }

    try {
      const currentInternal = getInternalStockForSalon(item, targetSalonId, salons);
      if (currentInternal <= 0) {
        showWarning(
          `Scorta Uso Interno a 0 per "${item.name}" in questa sede. Carica pezzi in Uso Interno da "Modifica" o "Carica / Scarica".`,
          "Scorta cabina esaurita"
        );
        return;
      }

      const docRef = doc(db, "inventory", item.id);
      const baseInternal: { [salonId: string]: number } = {};
      salons.forEach((s) => {
        baseInternal[s.id] = getInternalStockForSalon(item, s.id, salons);
      });
      const nextVal = Math.max(0, currentInternal - 1);
      const updatedInternal: Record<string, number> = {
        ...baseInternal,
        [targetSalonId]: nextVal,
      };
      const totalInternalQty = Object.values(updatedInternal).reduce((a, b) => a + b, 0);
      const totalRetailQty = getTotalRetailStock(item);

      // Migrate legacy internal-only items cleanly so retail stock stays 0
      const updatePayload: Record<string, any> = {
        internalSalonStocks: updatedInternal,
        internalQuantity: totalInternalQty,
        usageType: deriveUsageType(totalRetailQty, totalInternalQty),
      };
      if (item.usageType === "internal" && !item.internalSalonStocks) {
        const zeroRetail: { [salonId: string]: number } = {};
        salons.forEach((s) => {
          zeroRetail[s.id] = 0;
        });
        updatePayload.salonStocks = zeroRetail;
        updatePayload.quantity = 0;
      }

      await updateDoc(docRef, updatePayload);

      const salonLabel = salonsMap[targetSalonId] ? ` (${salonsMap[targetSalonId]})` : "";
      showSuccess(
        `Scaricato 1 pz di "${item.name}" da Uso Interno${salonLabel}. Residuo cabina: ${nextVal} pz (scorta Rivendita invariata).`
      );
    } catch (err: any) {
      console.error("Error decrementing internal stock:", err);
      handleFirestoreError(err, OperationType.UPDATE, `inventory/${item.id}`);
    }
  };

  // Open creation modal (optional prefill when triggered from empty Uso Interno tab)
  const openCreateModal = (preset?: "retail" | "internal") => {
    setSelectedItem(null);
    setName("");
    setBrand("");
    setCategory("Shampoo");
    setMinQuantity("3");
    setPrice(preset === "internal" ? "0" : "15");
    setCommissionPercentage("0");

    const initialRetail: { [salonId: string]: string } = {};
    const initialInternal: { [salonId: string]: string } = {};
    allowedSalons.forEach(s => {
      initialRetail[s.id] = "0";
      initialInternal[s.id] = preset === "internal" ? "1" : "0";
    });
    setFormSalonStocks(initialRetail);
    setFormInternalSalonStocks(initialInternal);

    setErrorMsg("");
    setModalOpen(true);
  };

  // Open edit modal
  const openEditModal = (item: InventoryItem) => {
    setSelectedItem(item);
    setName(item.name);
    setBrand(item.brand);
    setCategory(item.category);
    setMinQuantity(item.minQuantity.toString());
    setPrice(item.price.toString());
    setCommissionPercentage(item.commissionPercentage !== undefined ? item.commissionPercentage.toString() : "0");

    const initialRetail: { [salonId: string]: string } = {};
    const initialInternal: { [salonId: string]: string } = {};
    allowedSalons.forEach(s => {
      initialRetail[s.id] = getStockForSalon(item, s.id, salons).toString();
      initialInternal[s.id] = getInternalStockForSalon(item, s.id, salons).toString();
    });
    setFormSalonStocks(initialRetail);
    setFormInternalSalonStocks(initialInternal);

    setErrorMsg("");
    setModalOpen(true);
  };

  // Open refill/load modal
  const openRefillModal = (
    item: InventoryItem | null = null,
    type: "add" | "remove" = "add",
    bucket?: "retail" | "internal"
  ) => {
    setRefillProduct(item);
    setRefillType(type);
    setRefillAmount("5");
    setRefillError("");

    const defaultBucket: "retail" | "internal" =
      bucket || (selectedUsageType === "internal" ? "internal" : "retail");
    setRefillStockBucket(defaultBucket);

    if (selectedSalonId !== "all") {
      setRefillSalonId(selectedSalonId);
    } else if (allowedSalons.length > 0) {
      setRefillSalonId(allowedSalons[0].id);
    } else {
      setRefillSalonId("");
    }

    setRefillModalOpen(true);
  };

  // Save Inventory item (dual stock: retail + internal)
  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !ownerId) return;
    if (!name.trim()) {
      setErrorMsg("Il nome del prodotto è obbligatorio");
      return;
    }

    if (allowedSalons.length === 0) {
      setErrorMsg(
        userRole === "owner"
          ? "Crea prima almeno una sede nella sezione Sedi prima di aggiungere prodotti in magazzino."
          : "Nessuna sede disponibile: chiedi al Titolare di creare e assegnare almeno un salone prima di aggiungere prodotti."
      );
      return;
    }

    setSaving(true);
    setErrorMsg("");

    const parsedRetailStocks: { [salonId: string]: number } = selectedItem?.salonStocks
      ? { ...selectedItem.salonStocks }
      : {};
    const parsedInternalStocks: { [salonId: string]: number } = selectedItem?.internalSalonStocks
      ? { ...selectedItem.internalSalonStocks }
      : {};

    allowedSalons.forEach(s => {
      const rVal = Math.max(0, parseInt(formSalonStocks[s.id] || "0", 10) || 0);
      const iVal = Math.max(0, parseInt(formInternalSalonStocks[s.id] || "0", 10) || 0);
      parsedRetailStocks[s.id] = rVal;
      parsedInternalStocks[s.id] = iVal;
    });

    const totalRetailQty = Object.values(parsedRetailStocks).reduce((sum, val) => sum + (Number(val) || 0), 0);
    const totalInternalQty = Object.values(parsedInternalStocks).reduce((sum, val) => sum + (Number(val) || 0), 0);

    const parsedPrice = Math.max(0, parseFloat(price.replace(",", ".")) || 0);
    const commPercentageNum = userRole === "owner"
      ? Math.max(0, Math.min(100, parseFloat(commissionPercentage.replace(",", ".")) || 0))
      : (selectedItem?.commissionPercentage ?? 0);

    const payload = {
      name: name.trim(),
      brand: brand.trim() || "Nessun brand",
      category,
      usageType: deriveUsageType(totalRetailQty, totalInternalQty),
      minQuantity: Math.max(0, parseInt(minQuantity, 10) || 0),
      price: parsedPrice,
      commissionPercentage: commPercentageNum,
      salonStocks: parsedRetailStocks,
      quantity: totalRetailQty,
      internalSalonStocks: parsedInternalStocks,
      internalQuantity: totalInternalQty,
      ownerId: ownerId
    };

    try {
      const savePromise = selectedItem
        ? updateDoc(doc(db, "inventory", selectedItem.id), payload)
        : addDoc(collection(db, "inventory"), payload);

      const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 800));
      await Promise.race([savePromise, timeoutPromise]);
      setModalOpen(false);
    } catch (err: any) {
      console.error("Error saving inventory item:", err);
      setErrorMsg("Impossibile salvare il prodotto. Riprova.");
      handleFirestoreError(err, selectedItem ? OperationType.UPDATE : OperationType.CREATE, "inventory");
    } finally {
      setSaving(false);
    }
  };

  // Refill / Load / Unload stock transaction (supports Retail or Internal bucket)
  const handleRefillStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refillProduct) return;

    const amount = parseInt(refillAmount, 10);
    if (isNaN(amount) || amount <= 0) {
      setRefillError("La quantità deve essere maggiore di zero");
      return;
    }

    if (!refillSalonId) {
      setRefillError("Seleziona una sede");
      return;
    }

    setRefillSaving(true);
    setRefillError("");

    try {
      const docRef = doc(db, "inventory", refillProduct.id);
      const updatePayload: Record<string, any> = {};

      if (refillStockBucket === "internal") {
        const baseInternal: { [salonId: string]: number } = {};
        salons.forEach((s) => {
          baseInternal[s.id] = getInternalStockForSalon(refillProduct, s.id, salons);
        });
        const currentVal = baseInternal[refillSalonId] || 0;
        const newVal = refillType === "add" ? currentVal + amount : Math.max(0, currentVal - amount);
        const updatedInternal: Record<string, number> = { ...baseInternal, [refillSalonId]: newVal };
        const totalInternalQty = Object.values(updatedInternal).reduce((a, b) => a + b, 0);
        const totalRetailQty = getTotalRetailStock(refillProduct);

        updatePayload.internalSalonStocks = updatedInternal;
        updatePayload.internalQuantity = totalInternalQty;
        updatePayload.usageType = deriveUsageType(totalRetailQty, totalInternalQty);

        if (refillProduct.usageType === "internal" && !refillProduct.internalSalonStocks) {
          const zeroRetail: { [salonId: string]: number } = {};
          salons.forEach((s) => {
            zeroRetail[s.id] = 0;
          });
          updatePayload.salonStocks = zeroRetail;
          updatePayload.quantity = 0;
        }
      } else {
        const baseRetail: { [salonId: string]: number } = {};
        salons.forEach((s) => {
          baseRetail[s.id] = getStockForSalon(refillProduct, s.id, salons);
        });
        const currentVal = baseRetail[refillSalonId] || 0;
        const newVal = refillType === "add" ? currentVal + amount : Math.max(0, currentVal - amount);
        const updatedStocks: Record<string, number> = { ...baseRetail, [refillSalonId]: newVal };
        const totalRetailQty = Object.values(updatedStocks).reduce((a, b) => a + b, 0);
        const totalInternalQty = getTotalInternalStock(refillProduct);

        updatePayload.salonStocks = updatedStocks;
        updatePayload.quantity = totalRetailQty;
        updatePayload.usageType = deriveUsageType(totalRetailQty, totalInternalQty);
      }

      const savePromise = updateDoc(docRef, updatePayload);
      const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 800));
      await Promise.race([savePromise, timeoutPromise]);

      setRefillModalOpen(false);
    } catch (err: any) {
      console.error("Error updating stock refill:", err);
      setRefillError("Errore nel salvataggio. Riprova.");
    } finally {
      setRefillSaving(false);
    }
  };

  const handleDeleteItem = async (item: InventoryItem) => {
    try {
      await deleteDoc(doc(db, "inventory", item.id));
      setDeletingItemId(null);
    } catch (err: any) {
      console.error("Error deleting inventory item:", err);
      handleFirestoreError(err, OperationType.DELETE, `inventory/${item.id}`);
    }
  };

  // EXCEL EXPORT (per-section quota: inventory_list)
  const handleExportXLSX = async () => {
    if (!canExportInventory || !ownerId) return;
    if (items.length === 0) return;

    if (planLimit !== Infinity && monthlyReportCount >= planLimit) {
      showWarning(
        isNativeApp
          ? `Hai già utilizzato il report Excel mensile (${planLimit}/mese) della sezione Magazzino nel piano Gratis. Le esportazioni illimitate sono incluse nei profili Pro ed Elite AI.`
          : `Hai raggiunto il limite di ${planLimit} report Excel al mese per la sezione Magazzino nel piano Gratis. Passa a Pro o Elite AI per esportazioni illimitate.`,
        "Limite mensile report Magazzino"
      );
      return;
    }

    try {
      const activeSelection = items.filter(i => selectedItemIds[i.id]);
      const targets = activeSelection.length > 0 ? activeSelection : items;

      const rows = targets.map((item) => {
        const retailTot = getTotalRetailStock(item);
        const internalTot = getTotalInternalStock(item);
        const rowData: Record<string, any> = {
          "Nome Prodotto": item.name,
          "Brand": item.brand,
          "Categoria": item.category,
          "Prezzo Rivendita (€)": item.price.toFixed(2),
          "Soglia Minima Allerta": item.minQuantity,
          ...(userRole === "owner"
            ? { "Provvigione (%)": item.commissionPercentage !== undefined ? `${item.commissionPercentage}%` : "0%" }
            : {}),
          "Totale Rivendita": retailTot,
          "Totale Uso Interno": internalTot
        };

        // Breakdown per salon
        allowedSalons.forEach(s => {
          rowData[`Rivendita: ${s.name}`] = getStockForSalon(item, s.id, salons);
          rowData[`Uso Interno: ${s.name}`] = getInternalStockForSalon(item, s.id, salons);
        });

        return rowData;
      });

      const XLSX = await import("xlsx");
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Magazzino");

      const suffix = activeSelection.length > 0 ? `Selezionati_${activeSelection.length}` : "Completo";
      await exportWorkbookFile(XLSX, wb, `Inventario_${suffix}_${new Date().toISOString().slice(0, 10)}.xlsx`);

      await addDoc(collection(db, "reports_history"), {
        ownerId,
        reportType: "inventory_list",
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Inventory export error:", err);
      showError("Errore nella generazione del file Excel magazzino.");
    }
  };

  // EXCEL DOWNLOAD TEMPLATE
  const handleDownloadTemplate = async () => {
    try {
      const sampleRows = [
        {
          "Nome Prodotto": "Shampoo Keratina Professional",
          "Brand": "L'Oréal",
          "Categoria": "Shampoo",
          "Prezzo (€)": 18.50,
          "Soglia Minima": 3,
          ...(userRole === "owner" ? { "Provvigione (%)": 10 } : {}),
          "Quantità Rivendita": 12,
          "Quantità Uso Interno": 2,
          "Sede": salons[0]?.name || "Sede Principale"
        },
        {
          "Nome Prodotto": "Ossigeno 20 Vol 1000ml",
          "Brand": "Wella",
          "Categoria": "Tinta/Colore",
          "Prezzo (€)": 0,
          "Soglia Minima": 2,
          ...(userRole === "owner" ? { "Provvigione (%)": 0 } : {}),
          "Quantità Rivendita": 0,
          "Quantità Uso Interno": 6,
          "Sede": salons[0]?.name || "Sede Principale"
        }
      ];

      const XLSX = await import("xlsx");
      const ws = XLSX.utils.json_to_sheet(sampleRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Modello Inventario");
      await exportWorkbookFile(XLSX, wb, "Template_Importazione_Magazzino.xlsx");
    } catch (err) {
      console.error("Template error:", err);
      showError("Errore nella generazione del modello Excel.");
    }
  };

  // EXCEL IMPORT (delegato al sistema sicuro in background con deduplicazione/upsert)
  const handleImportXLSX = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    startImport("inventory", file);
  };

  // Selection toggle
  const toggleSelectItem = (id: string) => {
    setSelectedItemIds(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const handleSelectAll = (currentFiltered: InventoryItem[]) => {
    const allSelected = currentFiltered.length > 0 && currentFiltered.every(i => selectedItemIds[i.id]);
    setSelectedItemIds(prev => {
      const next = { ...prev };
      currentFiltered.forEach(i => {
        next[i.id] = !allSelected;
      });
      return next;
    });
  };

  const selectedCount = useMemo(() => {
    return Object.values(selectedItemIds).filter(Boolean).length;
  }, [selectedItemIds]);

  // Helper to check if an item is low on stock based on current salon & usage filter
  const isItemLowStock = (item: InventoryItem, salonId: string): { isLow: boolean; lowSalonNames: string[] } => {
    const getQtyForBucket = (sId: string) => {
      if (selectedUsageType === "internal") return getInternalStockForSalon(item, sId, salons);
      if (selectedUsageType === "retail") return getStockForSalon(item, sId, salons);
      return getStockForSalon(item, sId, salons) + getInternalStockForSalon(item, sId, salons);
    };

    if (salonId !== "all") {
      const qty = getQtyForBucket(salonId);
      return {
        isLow: qty <= item.minQuantity,
        lowSalonNames: qty <= item.minQuantity ? [salons.find(s => s.id === salonId)?.name || "Sede"] : []
      };
    }

    const lowSalons: string[] = [];
    allowedSalons.forEach(s => {
      const qty = getQtyForBucket(s.id);
      if (qty <= item.minQuantity) {
        lowSalons.push(s.name);
      }
    });

    const totalQty =
      selectedUsageType === "internal"
        ? getTotalInternalStock(item)
        : selectedUsageType === "retail"
          ? getTotalRetailStock(item)
          : getTotalRetailStock(item) + getTotalInternalStock(item);

    const isLow = lowSalons.length > 0 || totalQty <= item.minQuantity;

    return { isLow, lowSalonNames: lowSalons };
  };

  // Filter items matching the search query, category, usageType and low stock toggle
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchesSearch = 
        item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.brand.toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesCategory = selectedCategory === "all" || item.category === selectedCategory;

      const retailTot = getTotalRetailStock(item);
      const internalTot = getTotalInternalStock(item);

      const matchesUsage =
        selectedUsageType === "all"
          ? true
          : selectedUsageType === "internal"
            ? internalTot > 0 || item.usageType === "internal"
            : retailTot > 0 || (internalTot === 0 && item.usageType !== "internal");

      if (!matchesSearch || !matchesCategory || !matchesUsage) return false;

      if (onlyLowStock) {
        const { isLow } = isItemLowStock(item, selectedSalonId);
        return isLow;
      }
      
      return true;
    });
  }, [items, searchQuery, selectedCategory, selectedUsageType, onlyLowStock, selectedSalonId, salons, allowedSalons]);

  // Statistics calculation depending on the selected salon filter (Total Value = Retail stock * price only)
  const stats = useMemo(() => {
    let totalProducts = items.length;
    let lowStock = 0;
    let totalValue = 0;
    let totalStockUnits = 0;
    let totalInternalUnits = 0;

    items.forEach((item) => {
      let retailQty = 0;
      let internalQty = 0;
      if (selectedSalonId === "all") {
        retailQty = getTotalRetailStock(item);
        internalQty = getTotalInternalStock(item);
      } else {
        retailQty = getStockForSalon(item, selectedSalonId, salons);
        internalQty = getInternalStockForSalon(item, selectedSalonId, salons);
      }

      totalStockUnits += retailQty;
      totalInternalUnits += internalQty;
      totalValue += (Number(item.price) || 0) * retailQty;
      
      const { isLow } = isItemLowStock(item, selectedSalonId);
      if (isLow) {
        lowStock++;
      }
    });

    return { totalProducts, lowStock, totalValue, totalStockUnits, totalInternalUnits };
  }, [items, selectedSalonId, selectedUsageType, salons, allowedSalons]);

  return (
    <div className="space-y-6 animate-pageFade max-w-7xl mx-auto pb-12" id="inventory-screen">
      
      {/* 1. Header con palette ufficiale (#1a2035 e #1a3a8f) in stile Apple */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15 text-xs font-semibold tracking-wide shadow-2xs">
              <Package className="w-3.5 h-3.5 text-[#1a3a8f]" />
              <span>Logistica & Magazzino</span>
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
            Inventario Prodotti
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl">
            Gestisci le scorte professionali, controlla le quantità per singola sede e monitora le vendite al dettaglio con relative provvigioni.
          </p>
        </div>

        {/* Action Controls Header in stile Apple */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          
          {/* Pulsante "Come Funziona" */}
          <button
            type="button"
            onClick={() => setShowGuide(!showGuide)}
            className={`px-3.5 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer border whitespace-nowrap ${
              showGuide 
                ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-xs" 
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-2xs"
            }`}
            title="Istruzioni sul funzionamento del magazzino e importazione Excel"
          >
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>Come Funziona</span>
          </button>

          {/* Export Excel */}
          {canExportInventory && (
            <button
              type="button"
              onClick={handleExportXLSX}
              disabled={items.length === 0}
              className="px-3.5 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-2xs disabled:opacity-40 whitespace-nowrap"
              title={selectedCount > 0 ? `Esporta ${selectedCount} prodotti selezionati` : "Esporta tutti i prodotti"}
            >
              <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>{selectedCount > 0 ? `Esporta (${selectedCount})` : "Esporta XLSX"}</span>
            </button>
          )}

          {canManageInventory && (
            <>
              {/* Import Excel (Pro+) */}
              {hasBulkImportAccess(businessSettings?.userPlan) ? (
                <label
                  className={`px-3.5 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all bg-white text-slate-700 border border-slate-200 shadow-2xs whitespace-nowrap ${
                    isImporting
                      ? "opacity-60 pointer-events-none cursor-not-allowed"
                      : "hover:bg-slate-50 cursor-pointer active:scale-[0.98]"
                  }`}
                  title={isImporting ? "Importazione già in corso in background" : "Importa prodotti in magazzino da file Excel o CSV"}
                >
                  {isImporting ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#1a3a8f] animate-spin shrink-0" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  )}
                  <span>{isImporting ? "Import in corso..." : "Importa"}</span>
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    className="hidden"
                    disabled={isImporting}
                    onChange={handleImportXLSX}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (userRole === "owner") {
                      showWarning(
                        isNativeApp
                          ? "L'importazione massiva prodotti da Excel è riservata ai profili Pro ed Elite AI."
                          : "L'importazione massiva prodotti da Excel è disponibile dal piano Pro.",
                        "Disponibile su Piano Pro"
                      );
                      if (!isNativeApp) {
                        setCurrentTab?.("account_info");
                      }
                    } else {
                      showWarning(
                        "Funzione inclusa nel piano Pro o Elite AI — chiedi al titolare di attivarla.",
                        "Disponibile su Piano Pro"
                      );
                    }
                  }}
                  className="px-3.5 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer bg-amber-50/70 text-amber-900 border border-amber-200/80 hover:bg-amber-100/70 shadow-2xs whitespace-nowrap"
                  title="Importazione Excel massiva inclusa dal piano Pro"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Importa (Pro)</span>
                </button>
              )}

              {/* Refill Quick Movement */}
              <button
                type="button"
                onClick={() => openRefillModal(null, "add")}
                className="px-3.5 py-2 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer bg-emerald-50 text-emerald-800 border border-emerald-200/80 hover:bg-emerald-100/70 shadow-2xs whitespace-nowrap"
                title="Carica o scarica quantità velocemente da una sede"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Carica / Scarica</span>
              </button>

              {/* Primary CTA - Nuovo Prodotto */}
              <button
                type="button"
                onClick={() => openCreateModal(selectedUsageType === "internal" ? "internal" : "retail")}
                className="bg-[#1a3a8f] hover:bg-[#152f73] text-white rounded-2xl px-4 sm:px-5 py-2 text-xs font-semibold shadow-sm shadow-[#1a3a8f]/20 flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nuovo Prodotto</span>
              </button>
            </>
          )}

        </div>
      </div>

      {/* 2. Guida Informativa Collapsible in stile Apple */}
      {showGuide && (
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:p-6 shadow-2xs animate-fadeIn space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-[#1a2035] tracking-tight flex items-center gap-2">
                <Package className="w-4 h-4 text-[#1a3a8f]" />
                Guida al Magazzino Multi-Sede e Importazione Excel
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
                Il magazzino consente di gestire le scorte su più sedi in tempo reale, calcolare le provvigioni sulle vendite al banco e sincronizzare i prodotti da file Excel.
              </p>
            </div>
            <button
              onClick={handleDownloadTemplate}
              className="px-3.5 py-1.5 bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#1a3a8f] text-xs font-semibold rounded-2xl transition-all active:scale-[0.98] flex items-center gap-1.5 cursor-pointer shrink-0 border border-[#1a3a8f]/10 shadow-2xs"
              title="Scarica un file Excel di esempio precompilato"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Scarica Modello Excel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-2">
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">1. Scorte per Sede</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Ogni prodotto ha quantitativi dedicati per ciascun salone, con somma aziendale automatica.</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">2. Allerta Sotto Scorta</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Imposta la soglia minima: il sistema evidenzia in arancione i prodotti da riordinare.</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">3. Provvigioni al Banco</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Definisci la % collaboratore: al momento del check-out la cassa accredita automaticamente l'incentivo.</p>
            </div>
            <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/70 space-y-1">
              <span className="text-xs font-bold text-[#1a2035] block">4. Carico & Scarico Rapido</span>
              <p className="text-[11px] text-slate-500 leading-relaxed">Usa i tasti rapidi +/- in tabella oppure il modal <em>Carica / Scarica</em> per movimenti massivi.</p>
            </div>
          </div>
        </div>
      )}

      {/* 3. KPI Bento Grid con Brand Gradient (#1a3a8f -> indigo-950) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 lg:gap-4">
        
        {/* Total Stock Value Card with Rich Blue Gradient */}
        <div className="bg-gradient-to-br from-[#1a3a8f] via-[#163380] to-[#0f2259] p-4 sm:p-5 lg:p-6 rounded-3xl text-white shadow-sm shadow-[#1a3a8f]/20 relative overflow-hidden flex flex-col justify-between group transition-all duration-300 hover:shadow-md min-w-0">
          <div className="absolute right-0 bottom-0 translate-x-3 translate-y-3 opacity-15 transition-transform duration-500 group-hover:scale-110 pointer-events-none">
            <TrendingUp className="w-28 h-28 lg:w-32 lg:h-32 stroke-[1.2]" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] lg:text-[11px] uppercase font-bold tracking-wider text-blue-200/90 block truncate">
              Valore Scaffale Rivendita
            </span>
            <h3 className="text-2xl md:text-3xl lg:text-4xl font-bold tracking-tight mt-1.5 truncate">
              €{stats.totalValue.toFixed(2)}
            </h3>
          </div>
          <p className="text-[11px] lg:text-xs text-blue-200/80 mt-3.5 font-medium flex items-center gap-1.5 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span>
            <span className="truncate">
              {selectedSalonId === "all" ? "Solo scorte rivendita · tutte le sedi" : `Rivendita · ${salons.find(s => s.id === selectedSalonId)?.name || "Sede"}`}
            </span>
          </p>
        </div>

        {/* Monitored Products Card */}
        <div className="bg-white p-4 sm:p-5 lg:p-6 rounded-3xl border border-slate-200/80 shadow-2xs hover:shadow-xs transition-all duration-200 flex flex-col justify-between min-w-0">
          <div className="min-w-0">
            <span className="text-[10px] lg:text-[11px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              Articoli & Prodotti Unici
            </span>
            <div className="flex flex-wrap items-baseline gap-1.5 mt-1.5">
              <h3 className="text-2xl lg:text-3xl font-bold text-[#1a2035] tracking-tight">
                {stats.totalProducts}
              </h3>
              <span className="text-[11px] lg:text-xs font-semibold text-slate-400 whitespace-nowrap">
                ({stats.totalStockUnits} riv. · {stats.totalInternalUnits} cabina)
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] lg:text-xs font-semibold text-[#1a3a8f] bg-[#eef2ff] px-3 py-1 rounded-2xl border border-[#1a3a8f]/10 w-max mt-3.5 shadow-2xs">
            <Package className="w-3.5 h-3.5 shrink-0" />
            <span>Catalogo Attivo</span>
          </div>
        </div>

        {/* Low Stock Alerts Card */}
        <div 
          onClick={() => setOnlyLowStock(!onlyLowStock)}
          className={`p-4 sm:p-5 lg:p-6 rounded-3xl border transition-all duration-200 cursor-pointer flex flex-col justify-between min-w-0 ${
            stats.lowStock > 0 
              ? 'bg-amber-50/50 border-amber-200/80 hover:bg-amber-50/80 shadow-2xs' 
              : 'bg-white border-slate-200/80 hover:shadow-xs shadow-2xs'
          }`}
          title="Clicca per filtrare solo i prodotti sotto scorta"
        >
          <div className="min-w-0">
            <span className="text-[10px] lg:text-[11px] font-bold uppercase tracking-wider text-slate-400 block truncate">
              Scorte in Esaurimento
            </span>
            <div className="flex items-center gap-2 mt-1.5">
              <h3 className={`text-2xl lg:text-3xl font-bold tracking-tight ${stats.lowStock > 0 ? 'text-amber-700' : 'text-[#1a2035]'}`}>
                {stats.lowStock}
              </h3>
              {stats.lowStock > 0 && (
                <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300/80 shadow-2xs whitespace-nowrap">
                  Attenzione
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 text-[11px] lg:text-xs font-semibold text-slate-600 mt-3.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${stats.lowStock > 0 ? 'text-amber-600' : 'text-slate-400'}`} />
              <span className="truncate">{onlyLowStock ? "Filtro attivo" : "Filtra sotto scorta"}</span>
            </div>
            {onlyLowStock && (
              <span className="text-[10px] bg-amber-600 text-white font-bold px-2 py-0.5 rounded-full shadow-2xs shrink-0">ON</span>
            )}
          </div>
        </div>

      </div>

      {/* 4. Barra Filtri Apple Style: Ricerca, Sede, Categorie e Pillole */}
      <div className="space-y-3 bg-white p-3.5 sm:p-4 rounded-3xl border border-slate-200/80 shadow-2xs">
        
        {/* Riga superiore: Search + Sede Filter + Multi-Select Trigger */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
          
          {/* Search bar */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Cerca per nome prodotto, brand o categoria..."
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

          {/* Sede selector & Low stock toggle */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-2 bg-slate-50/90 hover:bg-slate-100/80 border border-slate-200/80 px-3 py-2 rounded-2xl transition shadow-2xs">
              <Store className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
              <select
                value={selectedSalonId}
                onChange={(e) => setSelectedSalonId(e.target.value)}
                className="bg-transparent outline-none text-xs font-semibold text-[#1a2035] cursor-pointer max-w-[190px] sm:max-w-none truncate"
              >
                {userRole !== "receptionist" && (
                  <option value="all">Tutte le Sedi (Cumulativo)</option>
                )}
                {allowedSalons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Quick Low Stock Toggle */}
            <button
              type="button"
              onClick={() => setOnlyLowStock(!onlyLowStock)}
              className={`px-3.5 py-2 rounded-2xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer flex items-center gap-1.5 border shadow-2xs whitespace-nowrap ${
                onlyLowStock
                  ? 'bg-amber-100/90 text-amber-900 border-amber-300'
                  : 'bg-slate-50/90 hover:bg-slate-100/80 text-slate-600 border-slate-200/80'
              }`}
            >
              <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${onlyLowStock ? 'text-amber-700' : 'text-slate-400'}`} />
              <span>Sotto Scorta</span>
            </button>
          </div>

        </div>

        {/* Riga inferiore: Destinazione d'Uso su riga dedicata + Categorie Pills a tutta larghezza sotto */}
        <div className="flex flex-col gap-2.5 pt-2.5 border-t border-slate-100 select-none">
          <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-2xl border border-slate-200/70 w-fit max-w-full overflow-x-auto">
            {[
              { id: "all", label: "Tutti" },
              { id: "retail", label: "Rivendita" },
              { id: "internal", label: "Uso Interno / Cabina" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedUsageType(opt.id as "all" | "retail" | "internal")}
                className={`px-3 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedUsageType === opt.id
                    ? "bg-[#1a3a8f] text-white shadow-2xs"
                    : "text-slate-600 hover:text-[#1a2035]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="w-full flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1 flex items-center gap-1 shrink-0">
              <Tag className="w-3 h-3 text-slate-400" /> Categoria:
            </span>
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0 ${
                selectedCategory === "all"
                  ? "bg-[#1a3a8f] text-white shadow-2xs"
                  : "bg-slate-50 text-slate-600 border border-slate-200/80 hover:bg-slate-100"
              }`}
            >
              Tutte
            </button>
            {categoriesList.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? "bg-[#1a3a8f] text-white shadow-2xs"
                    : "bg-slate-50 text-slate-600 border border-slate-200/80 hover:bg-slate-100"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

      </div>

      {/* 5. Main Content: Table on Desktop / Cards on Mobile in Stile Apple */}
      <div className="bg-white border border-slate-200/80 rounded-3xl overflow-hidden shadow-2xs">
        
        {/* Table Header Bar */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/80 backdrop-blur-xs">
          <div className="flex items-center gap-3">
            {filteredItems.length > 0 && (
              <input
                type="checkbox"
                checked={filteredItems.length > 0 && filteredItems.every(i => selectedItemIds[i.id])}
                onChange={() => handleSelectAll(filteredItems)}
                className="w-4 h-4 text-[#1a3a8f] rounded border-slate-300 focus:ring-[#1a3a8f] cursor-pointer"
                title="Seleziona tutti per esportazione"
              />
            )}
            <h3 className="font-bold text-[#1a2035] text-base tracking-tight flex items-center gap-2">
              <Boxes className="w-4 h-4 text-[#1a3a8f]" />
              Elenco Articoli in Magazzino
            </h3>
          </div>
          <span className="text-xs bg-[#eef2ff] text-[#1a3a8f] border border-[#1a3a8f]/15 font-semibold px-3 py-1 rounded-full shadow-2xs">
            {filteredItems.length} Prodotti {searchQuery || selectedCategory !== "all" || onlyLowStock ? "Filtrati" : "Registrati"}
          </span>
        </div>

        {/* Loading Spinner */}
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2">
            <div className="w-8 h-8 rounded-full border-4 border-[#eef2ff] border-t-[#1a3a8f] animate-spin" />
            <span className="text-xs text-slate-400 font-semibold uppercase tracking-wider">Caricamento inventario...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center text-slate-400 font-medium space-y-3">
            <div className="w-14 h-14 rounded-3xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center mx-auto border border-[#1a3a8f]/10 shadow-2xs">
              <Package className="w-7 h-7 stroke-[1.75]" />
            </div>
            <h4 className="text-base font-bold text-[#1a2035] tracking-tight">
              {selectedUsageType === "internal"
                ? "Nessun prodotto con scorta Uso Interno / Cabina"
                : "Nessun prodotto trovato"}
            </h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              {items.length === 0 
                ? "Il magazzino è attualmente vuoto. Inserisci il tuo primo articolo professionale o importa i tuoi prodotti da Excel."
                : selectedUsageType === "internal"
                  ? "Puoi impostare la quantità Uso Interno su un nuovo prodotto oppure cliccare Modifica su uno già presente in Rivendita per aggiungere i pezzi dedicati alla cabina."
                  : "Nessun prodotto corrisponde ai criteri o filtri di ricerca applicati."}
            </p>
            {canManageInventory && (items.length === 0 || selectedUsageType === "internal") && (
              <div className="flex justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedUsageType === "internal" ? "internal" : "retail")}
                  className="bg-[#1a3a8f] text-white text-xs font-semibold px-5 py-2.5 rounded-2xl shadow-sm shadow-[#1a3a8f]/20 hover:bg-[#152f73] transition-all active:scale-[0.98] cursor-pointer"
                >
                  {selectedUsageType === "internal" ? "+ Aggiungi Prodotto Uso Interno" : "Crea Prodotto"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div>
            {/* Desktop & Tablet Table View (Internally Scrollable + Sticky Header) */}
            <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[580px] custom-sidebar-scroll">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,0.8)]">
                  <tr className="bg-slate-50 border-b border-slate-200/80 text-[10px] lg:text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-2.5 lg:px-4 w-9 text-center">Sel</th>
                    <th className="py-3 px-2.5 lg:px-4 whitespace-nowrap">Prodotto & Dettagli</th>
                    <th className="py-3 px-2.5 lg:px-4 whitespace-nowrap">Scorte Rivendita &amp; Cabina</th>
                    <th className="py-3 px-2.5 lg:px-4 text-right whitespace-nowrap">Prezzo Riv.</th>
                    <th className="py-3 px-2.5 lg:px-4 text-center whitespace-nowrap">Quantità Rapida</th>
                    <th className="py-3 px-2.5 lg:px-4 text-right whitespace-nowrap">Azioni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredItems.map((item) => {
                    const { isLow, lowSalonNames } = isItemLowStock(item, selectedSalonId);

                    const currentRetailQty =
                      selectedSalonId === "all"
                        ? getTotalRetailStock(item)
                        : getStockForSalon(item, selectedSalonId, salons);
                    const currentInternalQty =
                      selectedSalonId === "all"
                        ? getTotalInternalStock(item)
                        : getInternalStockForSalon(item, selectedSalonId, salons);

                    const isSelected = !!selectedItemIds[item.id];

                    return (
                      <tr 
                        key={item.id} 
                        className={`transition-colors ${isSelected ? 'bg-[#eef2ff]/40' : 'hover:bg-slate-50/60'}`}
                      >
                        {/* Selection Checkbox */}
                        <td className="py-3 px-2.5 lg:px-4 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectItem(item.id)}
                            className="w-4 h-4 text-[#1a3a8f] rounded border-slate-300 focus:ring-[#1a3a8f] cursor-pointer"
                          />
                        </td>

                        {/* Product Name, Brand, Category & Commission */}
                        <td className="py-3 px-2.5 lg:px-4 min-w-[160px] max-w-[240px] lg:max-w-xs">
                          <div className="font-bold text-[#1a2035] text-xs lg:text-sm tracking-tight leading-snug truncate" title={item.name}>
                            {item.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[11px] text-slate-400 font-medium mr-0.5">{item.brand}</span>
                            <span className="inline-block px-2 py-0.5 rounded-full text-[9px] lg:text-[10px] font-semibold uppercase tracking-wider bg-slate-100 border border-slate-200/80 text-slate-600">
                              {item.category}
                            </span>
                            {currentInternalQty > 0 && (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-700 text-[9px] lg:text-[10px] font-bold">
                                Cabina: {currentInternalQty} pz
                              </span>
                            )}
                            {userRole === "owner" && item.commissionPercentage !== undefined && item.commissionPercentage > 0 && currentRetailQty > 0 && (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] text-[9px] lg:text-[10px] font-bold">
                                {item.commissionPercentage}% Provv.
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Scorte per Sede (Dual Stock: Rivendita + Uso Interno) */}
                        <td className="py-3 px-2.5 lg:px-4">
                          <div className="flex flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {selectedUsageType !== "internal" && (
                                <span className={`text-xs font-bold whitespace-nowrap ${isLow && selectedUsageType !== "internal" ? 'text-amber-700' : 'text-slate-900'}`}>
                                  Rivendita: {currentRetailQty} pz
                                </span>
                              )}
                              {(selectedUsageType === "internal" || currentInternalQty > 0) && (
                                <span className="text-xs font-bold whitespace-nowrap text-purple-700">
                                  {selectedUsageType !== "internal" ? "· " : ""}Uso Int.: {currentInternalQty} pz
                                </span>
                              )}
                              {isLow && (
                                <span className="text-[9px] lg:text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300/80 whitespace-nowrap" title={lowSalonNames.length > 0 ? `Sotto scorta in: ${lowSalonNames.join(', ')}` : undefined}>
                                  Sotto Scorta {selectedSalonId === "all" && lowSalonNames.length > 0 ? `(${lowSalonNames.length})` : `(min: ${item.minQuantity})`}
                                </span>
                              )}
                            </div>

                            {/* Salon breakdown pills */}
                            <div className="flex flex-wrap gap-1 max-w-[260px] xl:max-w-xs">
                              {allowedSalons.map(s => {
                                const retailVal = getStockForSalon(item, s.id, salons);
                                const internalVal = getInternalStockForSalon(item, s.id, salons);
                                const displayVal =
                                  selectedUsageType === "internal"
                                    ? `${internalVal} int`
                                    : selectedUsageType === "retail"
                                      ? `${retailVal} riv`
                                      : internalVal > 0
                                        ? `${retailVal} riv / ${internalVal} int`
                                        : `${retailVal} riv`;
                                const activeNum =
                                  selectedUsageType === "internal"
                                    ? internalVal
                                    : selectedUsageType === "retail"
                                      ? retailVal
                                      : retailVal + internalVal;
                                const isHighlighted = selectedSalonId === s.id;
                                return (
                                  <span 
                                    key={s.id} 
                                    className={`text-[9px] lg:text-[10px] font-semibold px-1.5 lg:px-2 py-0.5 rounded-lg border transition-all whitespace-nowrap ${
                                      isHighlighted
                                        ? 'bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs'
                                        : activeNum <= item.minQuantity
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-slate-50 text-slate-600 border-slate-200/70'
                                    }`}
                                    title={`${s.name}: ${retailVal} Rivendita, ${internalVal} Uso Interno`}
                                  >
                                    {s.name}: {displayVal}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        </td>

                        {/* Price */}
                        <td className="py-3 px-2.5 lg:px-4 text-right font-mono font-bold text-slate-900 text-xs whitespace-nowrap">
                          {currentRetailQty === 0 && item.price <= 0 ? (
                            <span className="text-[11px] font-sans font-semibold text-purple-700">Solo Cabina</span>
                          ) : (
                            `€${item.price.toFixed(2)}`
                          )}
                        </td>

                        {/* Quick Adjust +/- and Refill */}
                        <td className="py-3 px-2.5 lg:px-4 text-center">
                          {canManageInventory ? (
                            <div className="flex items-center justify-center gap-1 lg:gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleQuickInternalUse(item)}
                                className="px-2 py-1 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-700 text-[10px] font-bold transition-all active:scale-95 cursor-pointer shadow-2xs whitespace-nowrap"
                                title="Scarica 1 pezzo dalla scorta Uso Interno / Cabina (senza incasso e senza toccare la Rivendita)"
                              >
                                -1 Uso Interno
                              </button>
                              
                              <button
                                type="button"
                                onClick={() => handleQuickAdjust(item, 1)}
                                className="w-7 h-7 rounded-xl border border-slate-200/80 bg-slate-50 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 flex items-center justify-center text-slate-600 transition-all active:scale-95 cursor-pointer shadow-2xs shrink-0"
                                title={selectedSalonId === "all" ? "Carica quantità..." : "Aumenta scorta sede (+1)"}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => openRefillModal(item, "add")}
                                className="px-2 lg:px-2.5 py-1 rounded-xl border border-[#1a3a8f]/15 bg-[#eef2ff] text-[#1a3a8f] text-[10px] font-bold uppercase tracking-wider hover:bg-[#e0e7ff] transition-all active:scale-[0.98] cursor-pointer shadow-2xs whitespace-nowrap"
                                title="Rifornisci o scarica quantità personalizzata"
                              >
                                Rifornisci
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-400">Solo cassa</span>
                          )}
                        </td>

                        {/* Actions: Edit & Delete */}
                        <td className="py-3 px-2.5 lg:px-4 text-right">
                          <div className="flex items-center justify-end gap-1 lg:gap-1.5">
                            {canManageInventory ? (
                              deletingItemId === item.id ? (
                                <div className="flex items-center gap-1 bg-red-50 border border-red-200 p-1 rounded-2xl text-xs animate-fadeIn whitespace-nowrap">
                                  <span className="text-red-700 font-bold px-1 select-none text-[10px] uppercase">Elimina?</span>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteItem(item)}
                                    className="bg-red-600 hover:bg-red-700 text-white font-bold px-2 py-0.5 rounded-xl text-[10px] uppercase tracking-wider transition-all active:scale-95 cursor-pointer shadow-2xs"
                                  >
                                    Sì
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingItemId(null)}
                                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold px-2 py-0.5 rounded-xl text-[10px] uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(item)}
                                    className="p-1.5 xl:px-3 rounded-xl border border-slate-200 text-slate-600 hover:text-[#1a3a8f] hover:bg-[#eef2ff] hover:border-[#1a3a8f]/20 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                                    title="Modifica Prodotto"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">Modifica</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingItemId(item.id)}
                                    className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 hover:border-red-200 text-xs font-semibold flex items-center gap-1 transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                                    title="Elimina Prodotto"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )
                            ) : (
                              <span className="text-[10px] font-bold text-slate-400 bg-slate-50 px-2.5 py-1 rounded-full border border-slate-200 uppercase tracking-wider whitespace-nowrap">
                                Sola lettura
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards View (Internally Scrollable) */}
            <div className="grid grid-cols-1 divide-y divide-slate-100 md:hidden max-h-[580px] overflow-y-auto custom-sidebar-scroll">
              {filteredItems.map((item) => {
                const { isLow, lowSalonNames } = isItemLowStock(item, selectedSalonId);
                const currentRetailQty =
                  selectedSalonId === "all"
                    ? getTotalRetailStock(item)
                    : getStockForSalon(item, selectedSalonId, salons);
                const currentInternalQty =
                  selectedSalonId === "all"
                    ? getTotalInternalStock(item)
                    : getInternalStockForSalon(item, selectedSalonId, salons);

                const isSelected = !!selectedItemIds[item.id];

                return (
                  <div key={item.id} className={`p-4 sm:p-5 space-y-3.5 ${isSelected ? 'bg-[#eef2ff]/30' : 'bg-white'}`}>
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectItem(item.id)}
                          className="w-4 h-4 text-[#1a3a8f] rounded border-slate-300 focus:ring-[#1a3a8f] mt-0.5 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap gap-1.5 mb-1">
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-600 uppercase tracking-wider block">
                              {item.category}
                            </span>
                            {currentInternalQty > 0 && (
                              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-700 text-[10px] font-bold">
                                Cabina: {currentInternalQty} pz
                              </span>
                            )}
                            {userRole === "owner" && item.commissionPercentage !== undefined && item.commissionPercentage > 0 && currentRetailQty > 0 && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#eef2ff] border border-[#1a3a8f]/10 text-[#1a3a8f] text-[10px] font-bold">
                                {item.commissionPercentage}% Provv.
                              </span>
                            )}
                          </div>
                          <h4 className="font-bold text-[#1a2035] text-sm tracking-tight">{item.name}</h4>
                          <span className="text-xs text-slate-400 font-medium">{item.brand}</span>
                        </div>
                      </div>
                      <span className="text-sm font-bold font-mono text-slate-900 shrink-0">
                        {currentRetailQty === 0 && item.price <= 0 ? (
                          <span className="text-xs font-sans font-bold text-purple-700">Cabina</span>
                        ) : (
                          `€${item.price.toFixed(2)}`
                        )}
                      </span>
                    </div>

                    {/* Dual Stock overview */}
                    <div className="bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200/70 space-y-2.5">
                      <div className="flex justify-between items-center gap-2">
                        <div>
                          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                            {selectedSalonId === "all" ? "Scorte Aziendali" : "Scorte nella Sede"}
                          </span>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            <span className={`text-sm font-bold ${isLow ? 'text-amber-700' : 'text-slate-900'}`}>
                              Riv: {currentRetailQty} pz
                            </span>
                            <span className="text-sm font-bold text-purple-700">
                              · Int: {currentInternalQty} pz
                            </span>
                            {isLow && (
                              <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300/80">
                                Sotto Scorta {selectedSalonId === "all" && lowSalonNames.length > 0 ? `(${lowSalonNames.length} ${lowSalonNames.length === 1 ? 'sede' : 'sedi'})` : `(min: ${item.minQuantity})`}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Quick -1 Uso Interno & +1 */}
                        {canManageInventory && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleQuickInternalUse(item)}
                              className="px-2.5 h-8 rounded-xl bg-purple-50 border border-purple-200 text-purple-700 text-[10px] font-bold active:scale-95 shadow-2xs cursor-pointer whitespace-nowrap"
                            >
                              -1 Uso Int.
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickAdjust(item, 1)}
                              className="w-8 h-8 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-slate-700 active:scale-95 shadow-2xs cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Salon breakdown */}
                      <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-200/60">
                        {allowedSalons.map(s => {
                          const retailVal = getStockForSalon(item, s.id, salons);
                          const internalVal = getInternalStockForSalon(item, s.id, salons);
                          const activeNum =
                            selectedUsageType === "internal"
                              ? internalVal
                              : selectedUsageType === "retail"
                                ? retailVal
                                : retailVal + internalVal;
                          const isHighlighted = selectedSalonId === s.id;
                          return (
                            <div 
                              key={s.id} 
                              className={`flex justify-between items-center text-[10px] p-2 rounded-xl transition-all ${
                                isHighlighted 
                                  ? 'bg-[#1a3a8f] text-white font-bold shadow-2xs' 
                                  : 'text-slate-600 bg-white border border-slate-200/70'
                              }`}
                            >
                              <span className="truncate pr-1">{s.name}:</span>
                              <span className={isHighlighted ? 'text-white font-bold' : activeNum <= item.minQuantity ? 'text-amber-700 font-bold' : 'text-slate-800 font-bold'}>
                                {internalVal > 0 ? `${retailVal}R / ${internalVal}I` : `${retailVal} pz`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Bottom Actions */}
                    <div className="flex justify-between items-center pt-1">
                      {canManageInventory ? (
                        <button
                          type="button"
                          onClick={() => openRefillModal(item, "add")}
                          className="text-xs font-semibold text-[#1a3a8f] bg-[#eef2ff] px-3.5 py-1.5 border border-[#1a3a8f]/10 rounded-2xl active:scale-[0.98] transition-all cursor-pointer shadow-2xs"
                        >
                          Rifornisci Scorte
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-400">
                          Scarico automatico in cassa
                        </span>
                      )}

                      <div className="flex items-center gap-1.5">
                        {canManageInventory ? (
                          deletingItemId === item.id ? (
                            <div className="flex items-center gap-1 bg-red-50 border border-red-200 p-1 rounded-2xl text-xs">
                              <span className="text-red-700 font-bold px-1 select-none text-[10px]">Elimina?</span>
                              <button
                                type="button"
                                onClick={() => handleDeleteItem(item)}
                                className="bg-red-600 text-white font-bold px-2 py-0.5 rounded-xl text-[10px] uppercase active:scale-95 cursor-pointer shadow-2xs"
                              >
                                Sì
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingItemId(null)}
                                className="bg-slate-200 text-slate-700 font-bold px-2 py-0.5 rounded-xl text-[10px] uppercase active:scale-95 cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                className="text-xs font-semibold text-slate-600 bg-white hover:bg-slate-50 px-3 py-1.5 rounded-2xl border border-slate-200 active:scale-[0.98] transition-all cursor-pointer shadow-2xs"
                              >
                                Modifica
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingItemId(item.id)}
                                className="text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded-2xl border border-red-200 active:scale-[0.98] transition-all cursor-pointer shadow-2xs"
                              >
                                Elimina
                              </button>
                            </>
                          )
                        ) : (
                          <span className="text-[10px] font-bold text-slate-400 bg-slate-50 px-2.5 py-1 rounded-full border border-slate-200 uppercase tracking-wider">
                            Sola lettura
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      </div>

      {/* MODAL 1: Nuovo / Modifica Prodotto in stile Apple */}
      {modalOpen && createPortal(
        <div className="fixed inset-0 z-[999] flex items-start justify-center p-4 pt-10 md:pt-16 overflow-y-auto">
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs" onClick={() => setModalOpen(false)} />
          
          <div className="relative bg-white border border-slate-200/80 w-full max-w-lg rounded-3xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[90vh] animate-fadeIn">
            
            {/* Header */}
            <div className="px-6 py-4.5 border-b border-slate-100 flex items-center justify-between shrink-0 bg-slate-50/80 backdrop-blur-xs">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] block">
                  {selectedItem ? "Aggiornamento Articolo" : "Nuova Anagrafica"}
                </span>
                <h3 className="text-xl font-bold text-[#1a2035] tracking-tight">
                  {selectedItem ? "Modifica Prodotto" : "Aggiungi Nuovo Prodotto"}
                </h3>
              </div>
              <button 
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 rounded-2xl transition-all active:scale-95 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error messaging */}
            {errorMsg && (
              <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-red-50 border border-red-200/80 text-red-700 text-xs font-semibold flex items-center gap-2 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleSaveItem} className="p-6 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Nome del Prodotto *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Es: Shampoo Keratina Professional 500ml"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all font-medium text-[#1a2035]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Brand / Produttore
                  </label>
                  <input
                    type="text"
                    placeholder="Es: L'Oréal"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all font-medium text-[#1a2035]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Categoria
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all cursor-pointer font-medium text-[#1a2035]"
                  >
                    {categoriesList.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Price and Min Alert Threshold (no mandatory choice: retail price can be 0 for cabin-only items) */}
              <div className="grid grid-cols-2 gap-3.5 pt-1">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Soglia Minima Allerta (pz) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={minQuantity}
                    onChange={(e) => setMinQuantity(e.target.value)}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all font-bold text-[#1a2035]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Prezzo Rivendita (€)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all font-bold font-mono text-[#1a2035]"
                  />
                </div>
              </div>

              {userRole === "owner" && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Provvigione Collaboratore Vendita Banco (%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      placeholder="Es: 10"
                      value={commissionPercentage}
                      onChange={(e) => setCommissionPercentage(e.target.value)}
                      className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all pr-10 font-bold text-[#1a2035]"
                    />
                    <div className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                      <Percent className="w-4 h-4" />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Lascia prezzo e provvigione a 0 se il prodotto viene usato solo in cabina.
                  </p>
                </div>
              )}

              {/* Multi-Salon Dual Stock Configuration (Rivendita + Uso Interno / Cabina) */}
              <div className="border-t border-slate-200 pt-4 mt-2">
                <span className="block text-xs font-bold uppercase tracking-wider text-[#1a3a8f] mb-1">
                  Scorte per Ciascuna Sede (Rivendita + Uso Interno)
                </span>
                <p className="text-[11px] text-slate-500 mb-3 leading-relaxed">
                  Puoi inserire pezzi in <strong>Rivendita</strong> (scalati in automatico alla vendita in cassa), in <strong>Uso Interno</strong> (scalati manualmente col tasto -1 Uso Interno) oppure in entrambi sullo stesso prodotto.
                </p>
                
                <div className="space-y-3 bg-slate-50/80 p-4 border border-slate-200/80 rounded-2xl">
                  {allowedSalons.map(salon => (
                    <div key={salon.id} className="space-y-2 pb-2.5 last:pb-0 border-b last:border-b-0 border-slate-200/60">
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-slate-800 block truncate">{salon.name}</span>
                        <span className="text-[10px] text-slate-400 block truncate">{salon.address || "Sede operativa"}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] mb-1">
                            Rivendita
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              min="0"
                              value={formSalonStocks[salon.id] ?? "0"}
                              onChange={(e) => {
                                setFormSalonStocks({
                                  ...formSalonStocks,
                                  [salon.id]: e.target.value
                                });
                              }}
                              className="w-full text-right bg-white border border-slate-200 focus:border-[#1a3a8f] text-xs font-bold px-3 py-2 rounded-xl outline-none pr-7 text-[#1a2035]"
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">pz</span>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-purple-700 mb-1">
                            Uso Interno
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              min="0"
                              value={formInternalSalonStocks[salon.id] ?? "0"}
                              onChange={(e) => {
                                setFormInternalSalonStocks({
                                  ...formInternalSalonStocks,
                                  [salon.id]: e.target.value
                                });
                              }}
                              className="w-full text-right bg-white border border-purple-200 focus:border-purple-600 text-xs font-bold px-3 py-2 rounded-xl outline-none pr-7 text-purple-900"
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-purple-400">pz</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                  
                  {allowedSalons.length === 0 && (
                    <div className="text-center p-3 text-xs text-red-600 font-semibold bg-red-50 border border-red-200/80 rounded-xl">
                      {userRole === "owner"
                        ? "Nessun salone configurato: crea prima almeno una sede nella sezione Sedi per poter aggiungere prodotti."
                        : "Nessuna sede assegnata: chiedi al Titolare di creare e assegnare almeno un salone prima di aggiungere prodotti."}
                    </div>
                  )}
                </div>
              </div>

              {/* Actions Footer */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 mt-6 shrink-0">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl px-5 py-2.5 text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={saving || allowedSalons.length === 0}
                  className="bg-[#1a3a8f] hover:bg-[#152f73] disabled:bg-indigo-300 disabled:cursor-not-allowed text-white rounded-2xl px-6 py-2.5 text-xs font-semibold shadow-sm shadow-[#1a3a8f]/20 flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {saving && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                  {selectedItem ? "Salva Modifiche" : "Crea Prodotto"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 2: Refill / Carica & Scarica Scorte in stile Apple */}
      {refillModalOpen && createPortal(
        <div className="fixed inset-0 z-[999] flex items-start justify-center p-4 pt-16 md:pt-24 overflow-y-auto">
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs" onClick={() => setRefillModalOpen(false)} />
          
          <div className="relative bg-white border border-slate-200/80 w-full max-w-md rounded-3xl shadow-2xl z-10 overflow-hidden flex flex-col animate-fadeIn">
            
            {/* Header */}
            <div className="px-6 py-4.5 border-b border-slate-100 flex items-center justify-between shrink-0 bg-slate-50/80 backdrop-blur-xs">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a8f] block">
                  Movimentazione Magazzino
                </span>
                <h3 className="text-xl font-bold text-[#1a2035] tracking-tight">
                  Carica / Scarica Scorte
                </h3>
              </div>
              <button 
                type="button"
                onClick={() => setRefillModalOpen(false)}
                className="p-2 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 rounded-2xl transition-all active:scale-95 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error Message */}
            {refillError && (
              <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-red-50 border border-red-200/80 text-red-700 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{refillError}</span>
              </div>
            )}

            <form onSubmit={handleRefillStock} className="p-6 space-y-4">
              
              {/* Product Selection */}
              {refillProduct ? (
                <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-200/80 space-y-1">
                  <span className="text-[10px] font-bold uppercase text-[#1a3a8f] tracking-wider block">Prodotto selezionato</span>
                  <span className="text-sm font-bold text-[#1a2035] block">{refillProduct.name}</span>
                  <span className="text-xs text-slate-500 block">{refillProduct.brand} - {refillProduct.category}</span>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                    Seleziona Prodotto *
                  </label>
                  <select
                    required
                    value={refillProduct?.id || ""}
                    onChange={(e) => {
                      const selected = items.find(i => i.id === e.target.value);
                      setRefillProduct(selected || null);
                    }}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all cursor-pointer font-medium text-[#1a2035]"
                  >
                    <option value="" disabled>-- Scegli un prodotto dal catalogo --</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({it.brand})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Stock Bucket Selector (Rivendita vs Uso Interno) */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Scorta da Movimentare *
                </label>
                <div className="grid grid-cols-2 gap-2 bg-slate-50/80 p-1.5 rounded-2xl border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setRefillStockBucket("retail")}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      refillStockBucket === "retail"
                        ? "bg-[#1a3a8f] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-white/60"
                    }`}
                  >
                    Rivendita
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefillStockBucket("internal")}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      refillStockBucket === "internal"
                        ? "bg-purple-600 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-white/60"
                    }`}
                  >
                    Uso Interno / Cabina
                  </button>
                </div>
              </div>

              {/* Refill Type Action Toggle (Carica vs Scarica) */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Tipo di Movimento *
                </label>
                <div className="grid grid-cols-2 gap-2 bg-slate-50/80 p-1.5 rounded-2xl border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setRefillType("add")}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      refillType === "add"
                        ? "bg-emerald-600 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-white/60"
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Carica (Aggiungi)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefillType("remove")}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      refillType === "remove"
                        ? "bg-amber-600 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-white/60"
                    }`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                    Scarica (Preleva)
                  </button>
                </div>
              </div>

              {/* Sede Select */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Sede di destinazione / origine *
                </label>
                <select
                  required
                  value={refillSalonId}
                  onChange={(e) => setRefillSalonId(e.target.value)}
                  className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all cursor-pointer font-medium text-[#1a2035]"
                >
                  <option value="" disabled>-- Seleziona sede --</option>
                  {allowedSalons.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              {/* Quantity Amount to load */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Quantità da Movimentare (Pezzi) *
                </label>
                <div className="relative">
                  <input
                    type="number"
                    required
                    min="1"
                    value={refillAmount}
                    onChange={(e) => setRefillAmount(e.target.value)}
                    className="w-full bg-slate-50/80 border border-slate-200/80 focus:border-[#1a3a8f] focus:bg-white text-sm px-4 py-2.5 rounded-2xl outline-none transition-all font-bold text-[#1a2035]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">pezzi</span>
                </div>
              </div>

              {/* Information Alert */}
              {refillProduct && refillSalonId && (() => {
                const currentBucketVal =
                  refillStockBucket === "internal"
                    ? getInternalStockForSalon(refillProduct, refillSalonId, salons)
                    : getStockForSalon(refillProduct, refillSalonId, salons);
                const nextBucketVal =
                  refillType === "add"
                    ? currentBucketVal + (parseInt(refillAmount, 10) || 0)
                    : Math.max(0, currentBucketVal - (parseInt(refillAmount, 10) || 0));
                return (
                  <div className={`p-3.5 rounded-2xl text-[#1a2035] text-xs leading-relaxed space-y-1 border ${
                    refillStockBucket === "internal"
                      ? "bg-purple-50 border-purple-200/70"
                      : "bg-[#eef2ff] border-[#1a3a8f]/10"
                  }`}>
                    <div>
                      Scorta <strong>{refillStockBucket === "internal" ? "Uso Interno" : "Rivendita"}</strong> attuale in <strong>{salons.find(s => s.id === refillSalonId)?.name}</strong>: <strong>{currentBucketVal} pz</strong>.
                    </div>
                    <div>
                      La nuova scorta stimata sarà:{" "}
                      <strong className={refillStockBucket === "internal" ? "text-purple-700" : "text-[#1a3a8f]"}>
                        {nextBucketVal} pz
                      </strong>.
                    </div>
                  </div>
                );
              })()}

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 mt-6">
                <button
                  type="button"
                  onClick={() => setRefillModalOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl px-5 py-2.5 text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={refillSaving || !refillProduct}
                  className="bg-[#1a3a8f] hover:bg-[#152f73] disabled:bg-indigo-300 text-white rounded-2xl px-5 py-2.5 text-xs font-semibold shadow-sm shadow-[#1a3a8f]/20 flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {refillSaving && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                  Conferma Rifornimento
                </button>
              </div>

            </form>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
