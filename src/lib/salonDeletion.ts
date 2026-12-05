import {
  collection,
  query,
  where,
  getDocs,
  doc,
  writeBatch,
  deleteDoc,
  DocumentReference,
} from "firebase/firestore";
import { db } from "./firebase";
import { authFetch } from "./api";
import { exportWorkbookFile } from "./fileExport";
import { Salon } from "../types";

export interface RawDocItem {
  id: string;
  data: Record<string, any>;
}

export interface SalonDependenciesSnapshot {
  customers: RawDocItem[];
  customPrices: RawDocItem[];
  teamDocs: RawDocItem[];
  logicalTeamCount: number;
  exclusiveReceptionists: Array<{ id: string; uid?: string; email?: string; name: string }>;
  services: RawDocItem[];
  inventory: RawDocItem[];
  appointments: RawDocItem[];
  reservedSlots: RawDocItem[];
  productSales: RawDocItem[];
  waitlist: RawDocItem[];
  winbackPromos: RawDocItem[];
  expenses: RawDocItem[];
  technicalSheets: RawDocItem[];
  totalLinkedCount: number;
  isEmpty: boolean;
}

const deriveUsageType = (retailQty: number, internalQty: number): "retail" | "internal" | "both" => {
  if (retailQty > 0 && internalQty > 0) return "both";
  if (internalQty > 0) return "internal";
  return "retail";
};

type BatchOp =
  | { type: "update"; ref: DocumentReference; data: Record<string, any> }
  | { type: "set"; ref: DocumentReference; data: Record<string, any> }
  | { type: "delete"; ref: DocumentReference };

async function commitBatchedOps(ops: BatchOp[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === "update") {
        batch.update(op.ref, op.data);
      } else if (op.type === "set") {
        batch.set(op.ref, op.data);
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

/**
 * Inspects every collection in Firestore tied to `salon.id` for the strict tenant owner.
 */
export async function inspectSalonDependencies(
  ownerId: string,
  salon: Salon
): Promise<SalonDependenciesSnapshot> {
  const salonId = salon.id;
  const qByOwner = (colName: string) =>
    getDocs(query(collection(db, colName), where("ownerId", "==", ownerId)));

  const [
    customersSnap,
    customPricesSnap,
    teamSnap,
    servicesSnap,
    inventorySnap,
    appointmentsSnap,
    reservedSlotsSnap,
    productSalesSnap,
    waitlistSnap,
    winbackPromosSnap,
    expensesSnap,
    technicalSheetsSnap,
  ] = await Promise.all([
    qByOwner("customers"),
    qByOwner("custom_prices"),
    qByOwner("team"),
    qByOwner("services"),
    qByOwner("inventory"),
    qByOwner("appointments"),
    qByOwner("reserved_slots"),
    qByOwner("product_sales"),
    qByOwner("waitlist"),
    qByOwner("winback_promos"),
    qByOwner("salon_expenses"),
    qByOwner("technical_sheets"),
  ]);

  const customers: RawDocItem[] = customersSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const customerIdSet = new Set(customers.map((c) => c.id));
  const customPrices: RawDocItem[] = customPricesSnap.docs
    .filter((d) => customerIdSet.has(String(d.data()?.customerId || "")))
    .map((d) => ({ id: d.id, data: d.data() }));

  const teamDocs: RawDocItem[] = teamSnap.docs
    .filter((d) => {
      const sIds = d.data()?.salonIds;
      return Array.isArray(sIds) && sIds.includes(salonId);
    })
    .map((d) => ({ id: d.id, data: d.data() }));

  // Deduplicate logical team members (/team/{email} + /team/{uid})
  const logicalTeamMap = new Map<string, RawDocItem>();
  const exclusiveReceptionistsMap = new Map<
    string,
    { id: string; uid?: string; email?: string; name: string }
  >();

  teamDocs.forEach((docItem) => {
    const emailLower = String(docItem.data.email || "").trim().toLowerCase();
    const uid = typeof docItem.data.uid === "string" ? docItem.data.uid.trim() : "";
    const logicalKey = emailLower || uid || docItem.id;

    // Prefer email doc over uid doc when both exist
    if (!logicalTeamMap.has(logicalKey) || docItem.id === emailLower) {
      logicalTeamMap.set(logicalKey, docItem);
    }

    const roleLower = String(docItem.data.role || "").trim().toLowerCase();
    const hasPortalLogin =
      roleLower === "receptionist" ||
      docItem.data.accountType === "operator" ||
      docItem.data.portalAccess === true ||
      Boolean(uid);
    const remainingSalons = (Array.isArray(docItem.data.salonIds) ? docItem.data.salonIds : []).filter(
      (id: string) => id !== salonId
    );
    if (hasPortalLogin && remainingSalons.length === 0) {
      const prev = exclusiveReceptionistsMap.get(logicalKey);
      exclusiveReceptionistsMap.set(logicalKey, {
        id: docItem.id === emailLower ? docItem.id : prev?.id || docItem.id,
        uid: uid || prev?.uid || (docItem.id !== emailLower && !docItem.id.includes("@") ? docItem.id : undefined),
        email: emailLower || prev?.email,
        name: String(docItem.data.name || prev?.name || "Collaboratore"),
      });
    }
  });

  const services: RawDocItem[] = servicesSnap.docs
    .filter((d) => {
      const sIds = d.data()?.salonIds;
      return Array.isArray(sIds) && sIds.includes(salonId);
    })
    .map((d) => ({ id: d.id, data: d.data() }));

  const inventory: RawDocItem[] = inventorySnap.docs
    .filter((d) => {
      const data = d.data();
      const hasRetailKey =
        data?.salonStocks &&
        typeof data.salonStocks === "object" &&
        Object.prototype.hasOwnProperty.call(data.salonStocks, salonId);
      const hasInternalKey =
        data?.internalSalonStocks &&
        typeof data.internalSalonStocks === "object" &&
        Object.prototype.hasOwnProperty.call(data.internalSalonStocks, salonId);
      return Boolean(hasRetailKey || hasInternalKey);
    })
    .map((d) => ({ id: d.id, data: d.data() }));

  const appointments: RawDocItem[] = appointmentsSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const reservedSlots: RawDocItem[] = reservedSlotsSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const productSales: RawDocItem[] = productSalesSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const waitlist: RawDocItem[] = waitlistSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const winbackPromos: RawDocItem[] = winbackPromosSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const expenses: RawDocItem[] = expensesSnap.docs
    .filter((d) => String(d.data()?.salonId || "") === salonId)
    .map((d) => ({ id: d.id, data: d.data() }));

  const technicalSheets: RawDocItem[] = technicalSheetsSnap.docs
    .filter(
      (d) =>
        String(d.data()?.salonId || "") === salonId ||
        customerIdSet.has(String(d.data()?.customerId || ""))
    )
    .map((d) => ({ id: d.id, data: d.data() }));

  const logicalTeamCount = logicalTeamMap.size;
  const totalLinkedCount =
    customers.length +
    logicalTeamCount +
    services.length +
    inventory.length +
    appointments.length +
    productSales.length +
    waitlist.length +
    winbackPromos.length +
    expenses.length +
    technicalSheets.length +
    reservedSlots.length +
    customPrices.length;

  return {
    customers,
    customPrices,
    teamDocs,
    logicalTeamCount,
    exclusiveReceptionists: Array.from(exclusiveReceptionistsMap.values()),
    services,
    inventory,
    appointments,
    reservedSlots,
    productSales,
    waitlist,
    winbackPromos,
    expenses,
    technicalSheets,
    totalLinkedCount,
    isEmpty: totalLinkedCount === 0,
  };
}

/**
 * Generates and downloads a complete multi-sheet Excel backup (.xlsx) for the salon
 * before cascade deletion so the owner never loses customer, team, inventory, or financial records.
 */
export async function exportSalonBackupXLSX(
  salon: Salon,
  deps: SalonDependenciesSnapshot,
  allSalons: Salon[]
): Promise<string> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const salonsMap: Record<string, string> = {};
  allSalons.forEach((s) => {
    salonsMap[s.id] = s.name;
  });
  salonsMap[salon.id] = salon.name;

  const nowStr = new Date().toLocaleString("it-IT");

  // Sheet 1: Riepilogo Sede
  const summaryRows = [
    { Campo: "Nome Sede", Valore: salon.name },
    { Campo: "Indirizzo", Valore: salon.address || "-" },
    { Campo: "Telefono", Valore: salon.phone || "-" },
    { Campo: "Orari", Valore: salon.hours || "-" },
    { Campo: "Partita IVA", Valore: salon.partitaIva || "-" },
    { Campo: "Link Recensioni Google", Valore: salon.googleReviewUrl || "-" },
    { Campo: "Data Backup", Valore: nowStr },
    { Campo: "Clienti associati", Valore: deps.customers.length },
    { Campo: "Collaboratori associati", Valore: deps.logicalTeamCount },
    { Campo: "Servizi associati", Valore: deps.services.length },
    { Campo: "Prodotti con scorte in sede", Valore: deps.inventory.length },
    { Campo: "Appuntamenti registrati", Valore: deps.appointments.length },
    { Campo: "Vendite Prodotti", Valore: deps.productSales.length },
    { Campo: "Richieste Lista d'Attesa", Valore: deps.waitlist.length },
    { Campo: "Spese specifiche sede", Valore: deps.expenses.length },
    { Campo: "Cronologia Schede Tecniche", Valore: deps.technicalSheets.length },
  ];
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary["!cols"] = [{ wch: 28 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Dati Sede");

  // Sheet 2: Clienti (columns compatible with re-import)
  if (deps.customers.length > 0) {
    const rows = deps.customers.map((c) => ({
      Nome: c.data.name || "",
      Telefono: c.data.phone || "",
      Email: c.data.email || "",
      "Data di Nascita": c.data.birthDate || "",
      "Sede Associata": salon.name,
      "Note Tecniche": c.data.notes || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 24 }, { wch: 18 }, { wch: 28 }, { wch: 16 }, { wch: 22 }, { wch: 42 }];
    XLSX.utils.book_append_sheet(wb, ws, "Clienti");
  }

  // Sheet 3: Team (deduplicated, columns compatible with re-import)
  if (deps.teamDocs.length > 0) {
    const seen = new Set<string>();
    const rows: Record<string, any>[] = [];
    deps.teamDocs.forEach((t) => {
      const key = String(t.data.email || "").trim().toLowerCase() || String(t.data.uid || "") || t.id;
      if (seen.has(key)) return;
      seen.add(key);
      const sediNames = (Array.isArray(t.data.salonIds) ? t.data.salonIds : [])
        .map((id: string) => salonsMap[id] || id)
        .join(", ");
      rows.push({
        Nome: t.data.name || "",
        Ruolo: t.data.role || "",
        Telefono: t.data.phone || "",
        Email: t.data.email || "",
        "Sedi Associate": sediNames,
      });
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 24 }, { wch: 22 }, { wch: 18 }, { wch: 28 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, ws, "Team");
  }

  // Sheet 4: Servizi
  if (deps.services.length > 0) {
    const rows = deps.services.map((s) => ({
      "Nome Servizio": s.data.name || "",
      Categoria: s.data.categoryName || "",
      "Prezzo (€)": Number(s.data.price || 0),
      "Durata (min)": Number(s.data.duration || 0),
      "Provvigione (%)": Number(s.data.commissionPercentage || 0),
      "Sedi Associate": (Array.isArray(s.data.salonIds) ? s.data.salonIds : [])
        .map((id: string) => salonsMap[id] || id)
        .join(", "),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 28 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, ws, "Servizi");
  }

  // Sheet 5: Inventario (columns compatible with re-import)
  if (deps.inventory.length > 0) {
    const rows = deps.inventory.map((item) => ({
      "Nome Prodotto": item.data.name || "",
      Brand: item.data.brand || "",
      Categoria: item.data.category || "",
      "Prezzo (€)": Number(item.data.price || 0),
      "Soglia Minima": Number(item.data.minQuantity || 0),
      "Provvigione (%)": Number(item.data.commissionPercentage || 0),
      "Quantità Rivendita": Number(item.data.salonStocks?.[salon.id] || 0),
      "Quantità Uso Interno": Number(item.data.internalSalonStocks?.[salon.id] || 0),
      Sede: salon.name,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [
      { wch: 28 },
      { wch: 18 },
      { wch: 16 },
      { wch: 12 },
      { wch: 14 },
      { wch: 16 },
      { wch: 18 },
      { wch: 20 },
      { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, "Inventario");
  }

  // Sheet 6: Appuntamenti
  if (deps.appointments.length > 0) {
    const rows = deps.appointments.map((a) => ({
      Data: a.data.date || "",
      Ora: a.data.time || "",
      Cliente: a.data.customerName || "",
      Telefono: a.data.customerPhone || "",
      Servizi: a.data.serviceName || "",
      Collaboratore: a.data.staffName || "",
      "Durata (min)": Number(a.data.duration || 0),
      "Prezzo (€)": Number(a.data.price || 0),
      Stato: a.data.status || "",
      Note: a.data.notes || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [
      { wch: 12 },
      { wch: 8 },
      { wch: 22 },
      { wch: 16 },
      { wch: 28 },
      { wch: 20 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 30 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, "Appuntamenti");
  }

  // Sheet 7: Vendite Prodotti
  if (deps.productSales.length > 0) {
    const rows = deps.productSales.map((p) => ({
      Data: p.data.date || "",
      Ora: p.data.time || "",
      Cliente: p.data.customerName || "",
      Prodotto: p.data.productName || "",
      Quantità: Number(p.data.quantity || 0),
      "Prezzo (€)": Number(p.data.price || 0),
      "Totale (€)": Number(p.data.total || 0),
      Pagamento: p.data.paymentMethod || "",
      Collaboratore: p.data.staffName || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [
      { wch: 12 },
      { wch: 8 },
      { wch: 22 },
      { wch: 26 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 14 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, "Vendite Prodotti");
  }

  // Sheet 8: Lista d'Attesa
  if (deps.waitlist.length > 0) {
    const rows = deps.waitlist.map((w) => ({
      "Data Richiesta": w.data.preferredDate || "",
      Ora: w.data.preferredTime || "",
      Cliente: w.data.customerName || "",
      Telefono: w.data.customerPhone || "",
      Servizio: w.data.serviceName || "",
      Stato: w.data.status || "",
      Note: w.data.notes || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 14 }, { wch: 8 }, { wch: 22 }, { wch: 16 }, { wch: 26 }, { wch: 12 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(wb, ws, "Lista Attesa");
  }

  // Sheet 9: Spese Sede
  if (deps.expenses.length > 0) {
    const rows = deps.expenses.map((e) => ({
      "Voce di Spesa": e.data.name || "",
      Categoria: e.data.category || "",
      "Importo Mensile (€)": Number(e.data.amount || 0),
      Note: e.data.notes || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 28 }, { wch: 20 }, { wch: 20 }, { wch: 35 }];
    XLSX.utils.book_append_sheet(wb, ws, "Spese Sede");
  }

  // Sheet 10: Prezzi Personalizzati
  if (deps.customPrices.length > 0) {
    const custNameMap: Record<string, string> = {};
    deps.customers.forEach((c) => {
      custNameMap[c.id] = String(c.data.name || c.id);
    });
    const rows = deps.customPrices.map((cp) => ({
      Cliente: custNameMap[String(cp.data.customerId || "")] || cp.data.customerId || "",
      Servizio: cp.data.serviceName || "",
      "Prezzo Speciale (€)": Number(cp.data.price || 0),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 24 }, { wch: 28 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, ws, "Prezzi Speciali");
  }

  // Sheet 11: Cronologia Schede Tecniche
  if (deps.technicalSheets.length > 0) {
    const rows = deps.technicalSheets.map((ts) => ({
      Data: ts.data.date || "",
      Cliente: ts.data.customerName || "",
      "Scheda Tecnica": ts.data.notes || "",
      "Registrata da": ts.data.authorName || "",
      Ruolo: ts.data.authorRole || "",
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 14 }, { wch: 24 }, { wch: 52 }, { wch: 22 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws, "Schede Tecniche");
  }

  const safeSalonName = salon.name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "Sede";
  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `Backup_Sede_${safeSalonName}_${dateTag}.xlsx`;

  await exportWorkbookFile(XLSX, wb, fileName);
  return fileName;
}

/**
 * Transfers all linked data (customers, team, services, merged inventory stocks,
 * appointments, reserved slots, product sales, waitlist, winback promos, expenses)
 * from `sourceSalon` to `targetSalon`, then deletes `sourceSalon`.
 */
export async function transferSalonAndDelete(
  sourceSalon: Salon,
  targetSalon: Salon,
  deps: SalonDependenciesSnapshot,
  onProgress?: (message: string) => void
): Promise<void> {
  if (sourceSalon.id === targetSalon.id) {
    throw new Error("La sede di destinazione deve essere diversa dalla sede da eliminare.");
  }

  const nowIso = new Date().toISOString();
  const ops: BatchOp[] = [];

  onProgress?.("Preparazione trasferimento dati...");

  // 1. Customers
  deps.customers.forEach((c) => {
    ops.push({
      type: "update",
      ref: doc(db, "customers", c.id),
      data: { salonId: targetSalon.id, updatedAt: nowIso },
    });
  });

  // 2. Team docs (including both email & uid docs)
  deps.teamDocs.forEach((t) => {
    const currentIds: string[] = Array.isArray(t.data.salonIds) ? t.data.salonIds.map(String) : [];
    const nextIds = Array.from(
      new Set(currentIds.map((id) => (id === sourceSalon.id ? targetSalon.id : id)))
    );
    ops.push({
      type: "update",
      ref: doc(db, "team", t.id),
      data: { salonIds: nextIds, updatedAt: nowIso },
    });
  });

  // 3. Services
  deps.services.forEach((s) => {
    const currentIds: string[] = Array.isArray(s.data.salonIds) ? s.data.salonIds.map(String) : [];
    const nextIds = Array.from(
      new Set(currentIds.map((id) => (id === sourceSalon.id ? targetSalon.id : id)))
    );
    ops.push({
      type: "update",
      ref: doc(db, "services", s.id),
      data: { salonIds: nextIds, updatedAt: new Date() },
    });
  });

  // 4. Inventory (merge retail & internal stocks into targetSalon)
  deps.inventory.forEach((item) => {
    const nextRetail: Record<string, number> = {
      ...(item.data.salonStocks && typeof item.data.salonStocks === "object" ? item.data.salonStocks : {}),
    };
    const nextInternal: Record<string, number> = {
      ...(item.data.internalSalonStocks && typeof item.data.internalSalonStocks === "object"
        ? item.data.internalSalonStocks
        : {}),
    };

    const srcRetail = Number(nextRetail[sourceSalon.id] || 0);
    const srcInternal = Number(nextInternal[sourceSalon.id] || 0);
    delete nextRetail[sourceSalon.id];
    delete nextInternal[sourceSalon.id];

    nextRetail[targetSalon.id] = Number(nextRetail[targetSalon.id] || 0) + srcRetail;
    nextInternal[targetSalon.id] = Number(nextInternal[targetSalon.id] || 0) + srcInternal;

    const totalRetail = Object.values(nextRetail).reduce((a, b) => a + Number(b || 0), 0);
    const totalInternal = Object.values(nextInternal).reduce((a, b) => a + Number(b || 0), 0);

    ops.push({
      type: "update",
      ref: doc(db, "inventory", item.id),
      data: {
        salonStocks: nextRetail,
        internalSalonStocks: nextInternal,
        quantity: totalRetail,
        internalQuantity: totalInternal,
        usageType: deriveUsageType(totalRetail, totalInternal),
      },
    });
  });

  // 5. Appointments
  deps.appointments.forEach((a) => {
    ops.push({
      type: "update",
      ref: doc(db, "appointments", a.id),
      data: { salonId: targetSalon.id, updatedAt: nowIso },
    });
  });

  // 6. Reserved slots (re-key to target salon prefix to maintain slot conflict integrity)
  deps.reservedSlots.forEach((r) => {
    const rawStaffKey = String(r.data.staffName || "any").replace(/[^a-zA-Z0-9_.\-]/g, "_").slice(0, 48);
    const newSlotId = `${targetSalon.id}_${r.data.date || "date"}_${r.data.time || "time"}_${rawStaffKey}`.slice(0, 128);
    if (newSlotId !== r.id && /^[a-zA-Z0-9_:.\-]+$/.test(newSlotId)) {
      ops.push({
        type: "set",
        ref: doc(db, "reserved_slots", newSlotId),
        data: {
          booked: Boolean(r.data.booked ?? true),
          appointmentId: String(r.data.appointmentId || ""),
          salonId: targetSalon.id,
          date: String(r.data.date || ""),
          time: String(r.data.time || ""),
          staffName: String(r.data.staffName || ""),
          ownerId: String(r.data.ownerId || ""),
          createdAt: r.data.createdAt || nowIso,
        },
      });
      ops.push({ type: "delete", ref: doc(db, "reserved_slots", r.id) });
    } else {
      ops.push({
        type: "update",
        ref: doc(db, "reserved_slots", r.id),
        data: { salonId: targetSalon.id },
      });
    }
  });

  // 7. Product Sales
  deps.productSales.forEach((p) => {
    ops.push({
      type: "update",
      ref: doc(db, "product_sales", p.id),
      data: { salonId: targetSalon.id, salonName: targetSalon.name },
    });
  });

  // 8. Waitlist
  deps.waitlist.forEach((w) => {
    ops.push({
      type: "update",
      ref: doc(db, "waitlist", w.id),
      data: { salonId: targetSalon.id },
    });
  });

  // 9. Winback Promos
  deps.winbackPromos.forEach((wp) => {
    ops.push({
      type: "update",
      ref: doc(db, "winback_promos", wp.id),
      data: { salonId: targetSalon.id, salonName: targetSalon.name },
    });
  });

  // 10. Salon Expenses
  deps.expenses.forEach((exp) => {
    ops.push({
      type: "update",
      ref: doc(db, "salon_expenses", exp.id),
      data: { salonId: targetSalon.id, updatedAt: nowIso },
    });
  });

  // 10b. Technical Sheets
  deps.technicalSheets.forEach((ts) => {
    ops.push({
      type: "update",
      ref: doc(db, "technical_sheets", ts.id),
      data: { salonId: targetSalon.id, updatedAt: nowIso },
    });
  });

  // 11. Delete old salon
  ops.push({ type: "delete", ref: doc(db, "salons", sourceSalon.id) });

  onProgress?.(`Trasferimento di ${ops.length - 1} elementi verso "${targetSalon.name}"...`);
  await commitBatchedOps(ops);

  // Clean up old online booking slug & requests tied to the deleted source salon
  await authFetch(`/api/online-booking/config/${encodeURIComponent(sourceSalon.id)}`, {
    method: "DELETE",
  }).catch(() => {});
}

/**
 * Performs complete cascade deletion for `sourceSalon`:
 * 1. Revokes & deletes any Receptionist auth account exclusive to this salon via backend Admin SDK.
 * 2. Deletes exclusive records (customers, custom_prices, appointments, reserved_slots,
 *    product_sales, waitlist, winback_promos, expenses, exclusive team/services/inventory).
 * 3. Detaches `sourceSalon.id` from shared multi-salon team, services, and inventory records.
 * 4. Deletes the salon document itself.
 */
export async function cascadeDeleteSalon(
  ownerId: string,
  sourceSalon: Salon,
  deps: SalonDependenciesSnapshot,
  onProgress?: (message: string) => void
): Promise<void> {
  const nowIso = new Date().toISOString();

  // 1. Revoke exclusive Receptionists cleanly via server-side Admin SDK endpoint
  const revokedDocIds = new Set<string>();
  if (deps.exclusiveReceptionists.length > 0) {
    onProgress?.(
      `Revoca accessi Receptionist esclusivi (${deps.exclusiveReceptionists.length})...`
    );
    for (const rec of deps.exclusiveReceptionists) {
      const res = await authFetch("/api/team/receptionist/delete", {
        method: "POST",
        body: JSON.stringify({
          memberId: rec.id,
          uid: rec.uid,
          email: rec.email,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(
          data?.error ||
            `Impossibile revocare l'account Receptionist (${rec.name}). Riprova tra qualche istante.`
        );
      }
      revokedDocIds.add(rec.id);
      if (rec.uid) revokedDocIds.add(rec.uid);
      if (rec.email) revokedDocIds.add(rec.email.toLowerCase());
    }
  }

  onProgress?.("Pulizia completa dei dati collegati alla sede...");
  const ops: BatchOp[] = [];

  // 2. Team docs
  deps.teamDocs.forEach((t) => {
    if (revokedDocIds.has(t.id)) return;
    const currentIds: string[] = Array.isArray(t.data.salonIds) ? t.data.salonIds.map(String) : [];
    const remainingIds = currentIds.filter((id) => id !== sourceSalon.id);
    const isOwnerAdminBootstrap =
      t.id === ownerId && String(t.data.role || "") === "Amministratore";

    if (remainingIds.length > 0 || isOwnerAdminBootstrap) {
      ops.push({
        type: "update",
        ref: doc(db, "team", t.id),
        data: { salonIds: remainingIds, updatedAt: nowIso },
      });
    } else {
      ops.push({ type: "delete", ref: doc(db, "team", t.id) });
    }
  });

  // 3. Services (detach if shared, delete if exclusive)
  deps.services.forEach((s) => {
    const currentIds: string[] = Array.isArray(s.data.salonIds) ? s.data.salonIds.map(String) : [];
    const remainingIds = currentIds.filter((id) => id !== sourceSalon.id);
    if (remainingIds.length > 0) {
      ops.push({
        type: "update",
        ref: doc(db, "services", s.id),
        data: { salonIds: remainingIds, updatedAt: new Date() },
      });
    } else {
      ops.push({ type: "delete", ref: doc(db, "services", s.id) });
    }
  });

  // 4. Inventory (detach salon stock if shared across other salons, delete if exclusive)
  deps.inventory.forEach((item) => {
    const nextRetail: Record<string, number> = {
      ...(item.data.salonStocks && typeof item.data.salonStocks === "object" ? item.data.salonStocks : {}),
    };
    const nextInternal: Record<string, number> = {
      ...(item.data.internalSalonStocks && typeof item.data.internalSalonStocks === "object"
        ? item.data.internalSalonStocks
        : {}),
    };
    delete nextRetail[sourceSalon.id];
    delete nextInternal[sourceSalon.id];

    const remainingRetailKeys = Object.keys(nextRetail);
    const remainingInternalKeys = Object.keys(nextInternal);
    const remainingAllKeys = Array.from(new Set([...remainingRetailKeys, ...remainingInternalKeys]));

    if (remainingAllKeys.length > 0) {
      // Ensure every remaining salon key exists in salonStocks to satisfy firestore.rules
      remainingAllKeys.forEach((k) => {
        if (nextRetail[k] === undefined) nextRetail[k] = 0;
        if (nextInternal[k] === undefined) nextInternal[k] = 0;
      });
      const totalRetail = Object.values(nextRetail).reduce((a, b) => a + Number(b || 0), 0);
      const totalInternal = Object.values(nextInternal).reduce((a, b) => a + Number(b || 0), 0);
      ops.push({
        type: "update",
        ref: doc(db, "inventory", item.id),
        data: {
          salonStocks: nextRetail,
          internalSalonStocks: nextInternal,
          quantity: totalRetail,
          internalQuantity: totalInternal,
          usageType: deriveUsageType(totalRetail, totalInternal),
        },
      });
    } else {
      ops.push({ type: "delete", ref: doc(db, "inventory", item.id) });
    }
  });

  // 5. Exclusive collections: customers, custom_prices, appointments, reserved_slots,
  //    product_sales, waitlist, winback_promos, salon_expenses
  deps.customers.forEach((c) => ops.push({ type: "delete", ref: doc(db, "customers", c.id) }));
  deps.customPrices.forEach((cp) => ops.push({ type: "delete", ref: doc(db, "custom_prices", cp.id) }));
  deps.appointments.forEach((a) => ops.push({ type: "delete", ref: doc(db, "appointments", a.id) }));
  deps.reservedSlots.forEach((r) => ops.push({ type: "delete", ref: doc(db, "reserved_slots", r.id) }));
  deps.productSales.forEach((p) => ops.push({ type: "delete", ref: doc(db, "product_sales", p.id) }));
  deps.waitlist.forEach((w) => ops.push({ type: "delete", ref: doc(db, "waitlist", w.id) }));
  deps.winbackPromos.forEach((wp) => ops.push({ type: "delete", ref: doc(db, "winback_promos", wp.id) }));
  deps.expenses.forEach((e) => ops.push({ type: "delete", ref: doc(db, "salon_expenses", e.id) }));
  deps.technicalSheets.forEach((ts) => ops.push({ type: "delete", ref: doc(db, "technical_sheets", ts.id) }));

  // 6. Delete the salon itself
  ops.push({ type: "delete", ref: doc(db, "salons", sourceSalon.id) });

  await commitBatchedOps(ops);

  // 7. Clean up server-side Online Booking configuration & requests for the deleted salon
  await authFetch(`/api/online-booking/config/${encodeURIComponent(sourceSalon.id)}`, {
    method: "DELETE",
  }).catch(() => {});
}

/**
 * Simple fast deletion when the salon has zero linked records.
 */
export async function deleteEmptySalon(salonId: string): Promise<void> {
  await deleteDoc(doc(db, "salons", salonId));
  await authFetch(`/api/online-booking/config/${encodeURIComponent(salonId)}`, {
    method: "DELETE",
  }).catch(() => {});
}
