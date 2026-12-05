import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from "react";
import {
  collection,
  query,
  where,
  getDocs,
  addDoc,
  updateDoc,
  setDoc,
  doc,
} from "firebase/firestore";
import { db } from "../lib/firebase";
import { useBusiness } from "./BusinessContext";
import { useNotification } from "./NotificationContext";
import { getPlanLimits, hasBulkImportAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import { normalizeBirthDateInput } from "../lib/emailReminders";

export type ImportEntityType = "customers" | "team" | "inventory";

export interface ImportJobSummary {
  created: number;
  updated: number;
  unchanged: number;
  skippedErrors: number;
  totalRows: number;
}

export interface ImportJobState {
  id: number;
  entity: ImportEntityType;
  label: string;
  fileName: string;
  status: "running" | "success" | "warning" | "error";
  processed: number;
  total: number;
  percent: number;
  phaseText: string;
  summary: ImportJobSummary;
  notes: string[];
  errorCause?: string;
  errorSolution?: string;
}

interface ImportContextValue {
  job: ImportJobState | null;
  isImporting: boolean;
  startImport: (entity: ImportEntityType, file: File) => void;
  dismissJob: () => void;
}

const ImportContext = createContext<ImportContextValue>({
  job: null,
  isImporting: false,
  startImport: () => {},
  dismissJob: () => {},
});

export function useBackgroundImport() {
  return useContext(ImportContext);
}

const ENTITY_LABELS: Record<ImportEntityType, string> = {
  customers: "Clienti",
  team: "Team",
  inventory: "Inventario",
};

const normalizeSalonName = (name: string): string => {
  if (!name) return "";
  return name.toLowerCase().trim().replace(/[^a-z0-9]/g, "");
};

const normalizeTextKey = (val: string): string => {
  return (val || "").toLowerCase().trim().replace(/\s+/g, " ");
};

const normalizePhoneDigits = (phone: string): string => {
  return (phone || "").replace(/\D/g, "");
};

const deriveUsageType = (retailQty: number, internalQty: number): "retail" | "internal" | "both" => {
  if (retailQty > 0 && internalQty > 0) return "both";
  if (internalQty > 0) return "internal";
  return "retail";
};

const areSalonStockMapsEqual = (
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined
): boolean => {
  const mapA = a || {};
  const mapB = b || {};
  const keys = new Set([...Object.keys(mapA), ...Object.keys(mapB)]);
  for (const k of keys) {
    if (Number(mapA[k] || 0) !== Number(mapB[k] || 0)) return false;
  }
  return true;
};

const areSortedStringArraysEqual = (a?: string[], b?: string[]): boolean => {
  const sortedA = [...(a || [])].sort();
  const sortedB = [...(b || [])].sort();
  if (sortedA.length !== sortedB.length) return false;
  return sortedA.every((val, idx) => val === sortedB[idx]);
};

interface FriendlyError {
  cause: string;
  solution: string;
}

function translateImportError(err: any, contextHint?: string): FriendlyError {
  const rawMsg = String(err?.message || err || "").toLowerCase();
  const rawCode = String(err?.code || "").toLowerCase();

  if (
    rawCode.includes("permission-denied") ||
    rawMsg.includes("missing or insufficient permissions") ||
    rawMsg.includes("permission")
  ) {
    if (contextHint === "salons" || rawMsg.includes('"path":"salons"') || rawMsg.includes("salons")) {
      return {
        cause: "Solo il Titolare può creare nuove sedi operative.",
        solution: "Inserisci nel file il nome esatto di una sede già esistente oppure chiedi al Titolare di crearla in I miei Saloni.",
      };
    }
    return {
      cause: "Il tuo account non ha i permessi necessari per questa operazione.",
      solution: "Verifica con il Titolare che i permessi delegati in Team siano attivi, oppure effettua di nuovo l'accesso.",
    };
  }

  if (
    rawCode.includes("unavailable") ||
    rawMsg.includes("offline") ||
    rawMsg.includes("network") ||
    rawMsg.includes("failed to fetch")
  ) {
    return {
      cause: "Connessione internet assente o instabile durante il salvataggio.",
      solution: "Controlla la connessione di rete e ricarica il file: le righe già salvate verranno riconosciute senza creare duplicati.",
    };
  }

  if (rawCode.includes("resource-exhausted") || rawMsg.includes("quota")) {
    return {
      cause: "Limite temporaneo di scritture del database raggiunto.",
      solution: "Attendi qualche minuto e riprova con lo stesso file (i record già importati verranno ignorati automaticamente).",
    };
  }

  if (
    rawMsg.includes("zip") ||
    rawMsg.includes("corrupt") ||
    rawMsg.includes("unsupported file") ||
    rawMsg.includes("password-protected") ||
    rawMsg.includes("cfb")
  ) {
    return {
      cause: "Il file selezionato è danneggiato, protetto da password o in un formato non valido.",
      solution: "Salva nuovamente il foglio come file .xlsx o .csv standard e riprova.",
    };
  }

  return {
    cause: "Si è verificato un problema durante la lettura o il salvataggio del file.",
    solution: "Controlla che il file rispetti le colonne del modello Excel e riprova (i record già importati non verranno duplicati).",
  };
}

// Small yield helper so large Excel files never freeze UI interactions during background import
const yieldToUI = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function ImportProvider({ children }: { children: React.ReactNode }) {
  const { user, ownerId, userRole, userSalonIds, salons, businessSettings, receptionistPermissions } = useBusiness();
  const { showSuccess, showWarning, showError } = useNotification();

  const [job, setJob] = useState<ImportJobState | null>(null);
  const runningRef = useRef<boolean>(false);
  const abortRef = useRef<boolean>(false);
  const activeSessionUidRef = useRef<string | null>(null);
  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (autoDismissTimerRef.current) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }
  }, []);

  const dismissJob = useCallback(() => {
    clearDismissTimer();
    if (!runningRef.current) {
      setJob(null);
    }
  }, [clearDismissTimer]);

  // Immediately abort any running import if the user logs out or switches account
  useEffect(() => {
    const currentUid = user?.uid || null;
    if (runningRef.current && activeSessionUidRef.current && currentUid !== activeSessionUidRef.current) {
      abortRef.current = true;
      runningRef.current = false;
      clearDismissTimer();
      setJob(null);
    }
  }, [user?.uid, clearDismissTimer]);

  // Warn user if they try to close or reload the browser tab while an import is actively running
  useEffect(() => {
    const isRunning = job?.status === "running";
    if (!isRunning) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Un'importazione Excel è ancora in corso. Sei sicuro di voler uscire?";
      return e.returnValue;
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [job?.status]);

  const startImport = useCallback(
    (entity: ImportEntityType, file: File) => {
      const isNativeApp = detectIsMobileApp();
      const label = ENTITY_LABELS[entity];

      // 1. Plan guard
      if (!hasBulkImportAccess(businessSettings?.userPlan)) {
        showWarning(
          isNativeApp
            ? `L'importazione massiva (${label}) da Excel è inclusa nei profili Pro ed Elite AI.`
            : `L'importazione massiva (${label}) da Excel è inclusa dal piano Pro.`,
          "Funzione Pro"
        );
        return;
      }

      // 2. Role & permission guard
      if (!user || !ownerId) {
        showError("Sessione non attiva. Effettua nuovamente l'accesso prima di importare il file.");
        return;
      }

      if (entity === "team" && userRole !== "owner") {
        showError("Solo il Titolare può importare collaboratori nel Team. Chiedi al Titolare di eseguire questa operazione.");
        return;
      }

      if (entity === "inventory" && userRole !== "owner" && !receptionistPermissions.canManageInventory) {
        showError("Non hai il permesso di gestione inventario. Chiedi al Titolare di attivare 'Gestione Completa Inventario' nella tua scheda Team.");
        return;
      }

      // 3. File extension & size guard
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      if (!["xlsx", "xls", "csv"].includes(ext)) {
        showError(
          "Formato file non supportato. Soluzione: carica un file Excel (.xlsx, .xls) oppure un file CSV (.csv)."
        );
        return;
      }
      if (file.size === 0) {
        showError(
          "Il file selezionato è vuoto (0 byte). Soluzione: verifica il file e ricaricalo."
        );
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        showError(
          "Il file supera il limite massimo di 12 MB. Soluzione: dividi l'elenco in due file più piccoli e importali uno dopo l'altro."
        );
        return;
      }

      // 4. Single active import lock (prevents overlapping writes / race conditions)
      if (runningRef.current) {
        showWarning(
          "C'è già un'importazione in corso in background. Attendi qualche secondo il completamento prima di avviarne un'altra.",
          "Importazione già attiva"
        );
        return;
      }

      clearDismissTimer();
      runningRef.current = true;
      abortRef.current = false;
      activeSessionUidRef.current = user.uid;

      // Immutable snapshot of launch context so navigating across app tabs never interferes
      const snapOwnerId = ownerId;
      const snapRole = userRole;
      const snapPlan = businessSettings?.userPlan || "free";
      const snapAllowedSalonIds = userSalonIds ? [...userSalonIds] : null;
      const snapFallbackSalons = [...salons];
      const maxSalons = getPlanLimits(snapPlan).maxSalons;
      const planDisplayName = getPlanLimits(snapPlan).name;
      const jobId = Date.now();

      const updateJob = (patch: Partial<ImportJobState>) => {
        if (abortRef.current) return;
        setJob((prev) => (prev && prev.id === jobId ? { ...prev, ...patch } : prev));
      };

      setJob({
        id: jobId,
        entity,
        label,
        fileName: file.name,
        status: "running",
        processed: 0,
        total: 0,
        percent: 5,
        phaseText: "Lettura file in corso...",
        summary: { created: 0, updated: 0, unchanged: 0, skippedErrors: 0, totalRows: 0 },
        notes: [],
      });

      const runAsync = async () => {
        try {
          const buffer = await file.arrayBuffer();
          if (abortRef.current) return;

          const XLSX = await import("xlsx");
          const wb = XLSX.read(buffer, { type: "array" });
          const wsName = wb.SheetNames[0];
          if (!wsName || !wb.Sheets[wsName]) {
            throw new Error("EMPTY_WORKBOOK");
          }
          const ws = wb.Sheets[wsName];
          const rawJson = XLSX.utils.sheet_to_json(ws, { defval: "" }) as Record<string, any>[];

          if (abortRef.current) return;

          if (!rawJson || rawJson.length === 0) {
            setJob({
              id: jobId,
              entity,
              label,
              fileName: file.name,
              status: "error",
              processed: 0,
              total: 0,
              percent: 100,
              phaseText: "File vuoto",
              summary: { created: 0, updated: 0, unchanged: 0, skippedErrors: 0, totalRows: 0 },
              notes: [],
              errorCause: "Il foglio Excel non contiene righe di dati da importare.",
              errorSolution: "Compila almeno una riga sotto le intestazioni del modello e riprova.",
            });
            showError("File vuoto: inserisci almeno una riga di dati sotto le intestazioni e riprova.");
            return;
          }

          updateJob({
            total: rawJson.length,
            percent: 10,
            phaseText: `Analisi archivio ${label.toLowerCase()} esistente...`,
          });

          // Fetch live salons for owner so auto-matching & creation never duplicate salons
          const salonsSnap = await getDocs(
            query(collection(db, "salons"), where("ownerId", "==", snapOwnerId))
          );
          if (abortRef.current) return;

          let activeSalons: Array<{ id: string; name: string }> = salonsSnap.docs
            .map((d) => ({ id: d.id, name: String(d.data()?.name || "") }))
            .filter((s) => s.name);

          if (activeSalons.length === 0 && snapFallbackSalons.length > 0) {
            activeSalons = snapFallbackSalons.map((s) => ({ id: s.id, name: s.name }));
          }

          const allowedSalons =
            snapRole === "receptionist" && snapAllowedSalonIds
              ? activeSalons.filter((s) => snapAllowedSalonIds.includes(s.id))
              : activeSalons;

          const newlyCreatedSalons = new Set<string>();
          const rowErrorSamples: string[] = [];

          const isPlaceholderSede = (raw: string) => {
            const ls = raw.toLowerCase().trim();
            return (
              !ls ||
              ls === "tutti / nessuna" ||
              ls === "tutti/nessuna" ||
              ls === "tutti" ||
              ls === "nessuna" ||
              ls === "nessuna sede" ||
              ls === "tutti i saloni" ||
              ls === "-" ||
              ls === "n/a"
            );
          };

          const findMatchingSalon = (
            cleaned: string,
            pool: Array<{ id: string; name: string }>
          ): { id: string; name: string } | undefined => {
            const normalizedInput = normalizeSalonName(cleaned);
            if (!normalizedInput) return undefined;
            let found = pool.find((s) => normalizeSalonName(s.name) === normalizedInput);
            if (!found && normalizedInput.length >= 3) {
              found = pool.find((s) => {
                const normName = normalizeSalonName(s.name);
                return normName.includes(normalizedInput) || normalizedInput.includes(normName);
              });
            }
            return found;
          };

          const abortWithValidationError = (phaseText: string, cause: string, solution: string) => {
            setJob({
              id: jobId,
              entity,
              label,
              fileName: file.name,
              status: "error",
              processed: 0,
              total: rawJson.length,
              percent: 100,
              phaseText,
              summary: { created: 0, updated: 0, unchanged: 0, skippedErrors: 0, totalRows: rawJson.length },
              notes: [],
              errorCause: cause,
              errorSolution: solution,
            });
            showError(`${cause} Soluzione: ${solution}`);
          };

          // =====================================================================
          // PRE-VALIDAZIONE ATOMICA PRIMA DI SCRIVERE QUALSIASI RECORD SU FIRESTORE
          // (0 dati scritti se manca una sede o se una sede non è autorizzata/creabile)
          // =====================================================================
          updateJob({
            percent: 12,
            phaseText: `Verifica obbligatoria delle sedi (${rawJson.length} righe)...`,
          });

          const rowsMissingSede: number[] = [];
          const receptionistNotCreatedSalons = new Set<string>();
          const receptionistUnassignedSalons = new Set<string>();
          const ownerPlannedNewSalons = new Map<string, string>(); // normalized -> displayName
          let preValidRowsCount = 0;

          const sedeColLabel =
            entity === "customers"
              ? "Sede Associata"
              : entity === "team"
                ? "Sedi Associate"
                : "Sede";

          const searchPool = snapRole === "receptionist" ? allowedSalons : activeSalons;

          for (let i = 0; i < rawJson.length; i++) {
            const row = rawJson[i];
            const primaryName =
              entity === "customers"
                ? row["Nome"] || row["name"] || row["Nome Cliente"] || row["Cliente"] || ""
                : entity === "team"
                  ? row["Nome"] || row["name"] || row["Nome Collaboratore"] || ""
                  : row["Nome Prodotto"] || row["Nome"] || row["name"] || row["Prodotto"] || "";

            if (!String(primaryName).trim()) continue;
            preValidRowsCount++;

            const rawSedeField =
              entity === "customers"
                ? String(row["Sede Associata"] || row["Sede"] || row["salon"] || "")
                : entity === "team"
                  ? String(row["Sedi Associate"] || row["Sede Associata"] || row["Sede"] || row["salons"] || "")
                  : String(row["Sede"] || row["Sede Associata"] || row["Salone"] || "");

            const sedeEntries =
              entity === "team"
                ? rawSedeField
                    .split(",")
                    .map((s) => s.trim())
                    .filter((s) => !isPlaceholderSede(s))
                : isPlaceholderSede(rawSedeField)
                  ? []
                  : [rawSedeField.trim()];

            if (sedeEntries.length === 0) {
              rowsMissingSede.push(i + 2);
              continue;
            }

            for (const sName of sedeEntries) {
              const matchedAllowed = findMatchingSalon(sName, searchPool);
              if (matchedAllowed) continue;

              if (snapRole !== "owner") {
                const existsInOwner = findMatchingSalon(sName, activeSalons);
                if (existsInOwner) {
                  receptionistUnassignedSalons.add(sName);
                } else {
                  receptionistNotCreatedSalons.add(sName);
                }
              } else {
                const normKey = normalizeSalonName(sName);
                if (normKey && !ownerPlannedNewSalons.has(normKey)) {
                  ownerPlannedNewSalons.set(normKey, sName.slice(0, 128));
                }
              }
            }
          }

          if (preValidRowsCount === 0) {
            const requiredCol = entity === "inventory" ? "Nome Prodotto" : "Nome";
            abortWithValidationError(
              "Colonne non riconosciute",
              `Nessuna riga valida trovata: manca la colonna obbligatoria "${requiredCol}".`,
              "Scarica il modello Excel dalla guida e mantieni esattamente i nomi delle intestazioni."
            );
            return;
          }

          if (rowsMissingSede.length > 0) {
            const sampleRows = rowsMissingSede.slice(0, 5).join(", ");
            const moreSuffix = rowsMissingSede.length > 5 ? ` e altre ${rowsMissingSede.length - 5}` : "";
            abortWithValidationError(
              "Importazione bloccata: sede mancante",
              `La colonna "${sedeColLabel}" è vuota o non valida in ${rowsMissingSede.length} rig${rowsMissingSede.length === 1 ? "a" : "he"} (riga ${sampleRows}${moreSuffix}). Ogni elemento del gestionale deve essere associato a una sede.`,
              `Inserisci il nome di una sede valida nella colonna "${sedeColLabel}" su tutte le righe del file Excel (senza celle vuote o "Nessuna") e riprova.`
            );
            return;
          }

          if (snapRole !== "owner" && (receptionistNotCreatedSalons.size > 0 || receptionistUnassignedSalons.size > 0)) {
            const allowedListStr =
              allowedSalons.length > 0
                ? allowedSalons.map((s) => s.name).join(", ")
                : "nessuna sede attiva";

            const causeParts: string[] = [];
            if (receptionistNotCreatedSalons.size > 0) {
              causeParts.push(
                `Sedi non ancora create nel gestionale: ${Array.from(receptionistNotCreatedSalons).join(", ")}.`
              );
            }
            if (receptionistUnassignedSalons.size > 0) {
              causeParts.push(
                `Sedi non assegnate al tuo profilo: ${Array.from(receptionistUnassignedSalons).join(", ")}.`
              );
            }

            const solution =
              receptionistNotCreatedSalons.size > 0
                ? `Chiedi al Titolare di creare prima questi saloni nella sezione Sedi (e assegnarli al tuo profilo), oppure modifica il file Excel inserendo una delle tue sedi attive (${allowedListStr}) e riprova. Nessun dato è stato importato.`
                : `Chiedi al Titolare di abilitare queste sedi sul tuo profilo nella sezione Team, oppure usa nel file una sede assegnata al tuo account (${allowedListStr}) e riprova. Nessun dato è stato importato.`;

            abortWithValidationError(
              "Importazione bloccata: sedi non presenti",
              causeParts.join(" "),
              solution
            );
            return;
          }

          if (snapRole === "owner" && activeSalons.length + ownerPlannedNewSalons.size > maxSalons) {
            const newNamesStr = Array.from(ownerPlannedNewSalons.values()).join(", ");
            abortWithValidationError(
              "Importazione bloccata: limite sedi piano",
              `Il file richiede la creazione di ${ownerPlannedNewSalons.size} nuov${ownerPlannedNewSalons.size === 1 ? "a sede" : "e sedi"} (${newNamesStr}), superando il limite massimo di ${maxSalons} sedi del piano ${planDisplayName} (sedi attuali: ${activeSalons.length}).`,
              `Sostituisci nel file Excel i nomi delle sedi con una sede già esistente oppure passa a un piano superiore per creare più saloni. Nessun dato è stato importato.`
            );
            return;
          }

          const resolveSalonByName = async (rawSedeName: string): Promise<string> => {
            const cleaned = String(rawSedeName || "").trim();
            if (isPlaceholderSede(cleaned)) {
              throw new Error("Sede obbligatoria mancante nella riga.");
            }

            const pool = snapRole === "receptionist" ? allowedSalons : activeSalons;
            const found = findMatchingSalon(cleaned, pool);
            if (found) return found.id;

            if (snapRole !== "owner") {
              throw new Error(`Sede "${cleaned}" non trovata tra le sedi abilitate.`);
            }

            // Strict Owner: create new salon ONLY if it does not exist and within plan limit
            if (activeSalons.length >= maxSalons) {
              throw new Error(`Limite massimo sedi raggiunto per "${cleaned}".`);
            }

            const finalSedeName = cleaned.slice(0, 128);
            const newSalonPayload = {
              name: finalSedeName,
              address: "",
              phone: "",
              hours: "Lunedì, Martedì, Mercoledì, Giovedì, Venerdì, Sabato: 09:00 - 19:00",
              ownerId: snapOwnerId,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            const docRef = await addDoc(collection(db, "salons"), newSalonPayload);
            const createdSalon = { id: docRef.id, name: finalSedeName };
            activeSalons.push(createdSalon);
            newlyCreatedSalons.add(finalSedeName);
            return docRef.id;
          };

          let created = 0;
          let updated = 0;
          let unchanged = 0;
          let skippedErrors = 0;

          // ======================================================
          // 1. IMPORT CLIENTI (IDEMPOTENT UPSERT — ZERO DUPLICATES)
          // ======================================================
          if (entity === "customers") {
            const existingSnap = await getDocs(
              query(collection(db, "customers"), where("ownerId", "==", snapOwnerId))
            );
            if (abortRef.current) return;

            interface ExistingCustomerRecord {
              id: string;
              name: string;
              phone: string;
              email: string;
              birthDate: string;
              notes: string;
              salonId: string;
            }

            const byEmail = new Map<string, ExistingCustomerRecord>();
            const byPhone = new Map<string, ExistingCustomerRecord>();
            const byName = new Map<string, ExistingCustomerRecord>();

            const indexCustomer = (rec: ExistingCustomerRecord) => {
              const em = normalizeTextKey(rec.email);
              if (em) byEmail.set(em, rec);
              const ph = normalizePhoneDigits(rec.phone);
              if (ph.length >= 7 && !/^0+$/.test(ph)) byPhone.set(ph, rec);
              const nm = normalizeTextKey(rec.name);
              if (nm) byName.set(nm, rec);
            };

            existingSnap.docs.forEach((d) => {
              const data = d.data();
              indexCustomer({
                id: d.id,
                name: String(data.name || "").trim(),
                phone: String(data.phone || "").trim(),
                email: String(data.email || "").trim(),
                birthDate: String(data.birthDate || "").trim(),
                notes: String(data.notes || "").trim(),
                salonId: String(data.salonId || "").trim(),
              });
            });

            for (let i = 0; i < rawJson.length; i++) {
              if (abortRef.current) return;
              const row = rawJson[i];
              const nomeRaw = row["Nome"] || row["name"] || row["Nome Cliente"] || row["Cliente"] || "";
              const nameClean = String(nomeRaw).trim().slice(0, 128);
              if (!nameClean) {
                if (i % 5 === 0) {
                  updateJob({
                    processed: i + 1,
                    percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                    phaseText: `Importazione clienti: ${i + 1} / ${rawJson.length}`,
                  });
                }
                continue;
              }

              try {
                const phoneRaw = row["Telefono"] || row["phone"] || row["Cellulare"] || "";
                const phoneClean = (String(phoneRaw).trim() || "0000000").slice(0, 32);
                const emailClean = String(row["Email"] || row["email"] || "").trim().slice(0, 128);
                const birthRaw = row["Data di Nascita"] || row["birthDate"] || row["Compleanno"] || "";
                const birthClean = (normalizeBirthDateInput(String(birthRaw)) || String(birthRaw).trim()).slice(0, 32);
                const notesClean = String(row["Note Tecniche"] || row["notes"] || row["Note"] || "").trim().slice(0, 1000);
                const sedeRaw = row["Sede Associata"] || row["Sede"] || row["salon"] || "";

                const mappedSalonId = await resolveSalonByName(String(sedeRaw));

                const emailKey = normalizeTextKey(emailClean);
                const phoneDigits = normalizePhoneDigits(phoneClean);
                const nameKey = normalizeTextKey(nameClean);

                const existing =
                  (emailKey ? byEmail.get(emailKey) : undefined) ||
                  (phoneDigits.length >= 7 && !/^0+$/.test(phoneDigits) ? byPhone.get(phoneDigits) : undefined) ||
                  byName.get(nameKey);

                if (existing) {
                  const isIdentical =
                    existing.name === nameClean &&
                    existing.phone === phoneClean &&
                    existing.email === emailClean &&
                    existing.birthDate === birthClean &&
                    existing.notes === notesClean &&
                    existing.salonId === mappedSalonId;

                  if (isIdentical) {
                    unchanged++;
                  } else {
                    const updatePayload = {
                      name: nameClean,
                      phone: phoneClean,
                      email: emailClean,
                      birthDate: birthClean,
                      notes: notesClean,
                      salonId: mappedSalonId,
                      ownerId: snapOwnerId,
                      updatedAt: new Date().toISOString(),
                    };
                    await updateDoc(doc(db, "customers", existing.id), updatePayload);
                    const updatedRec: ExistingCustomerRecord = {
                      id: existing.id,
                      name: nameClean,
                      phone: phoneClean,
                      email: emailClean,
                      birthDate: birthClean,
                      notes: notesClean,
                      salonId: mappedSalonId,
                    };
                    indexCustomer(updatedRec);
                    updated++;
                  }
                } else {
                  const nowIso = new Date().toISOString();
                  const createPayload = {
                    name: nameClean,
                    phone: phoneClean,
                    email: emailClean,
                    birthDate: birthClean,
                    notes: notesClean,
                    salonId: mappedSalonId,
                    ownerId: snapOwnerId,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  };
                  const addedRef = await addDoc(collection(db, "customers"), createPayload);
                  indexCustomer({
                    id: addedRef.id,
                    name: nameClean,
                    phone: phoneClean,
                    email: emailClean,
                    birthDate: birthClean,
                    notes: notesClean,
                    salonId: mappedSalonId,
                  });
                  created++;
                }
              } catch (rowErr: any) {
                skippedErrors++;
                if (rowErrorSamples.length < 2) {
                  const friendly = translateImportError(rowErr);
                  rowErrorSamples.push(`Riga ${i + 2} (${nameClean}): ${friendly.cause}`);
                }
              }

              updateJob({
                processed: i + 1,
                percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                phaseText: `Importazione clienti: ${i + 1} / ${rawJson.length}`,
                summary: { created, updated, unchanged, skippedErrors, totalRows: rawJson.length },
              });
              if (i % 4 === 0) await yieldToUI();
            }
          }

          // ======================================================
          // 2. IMPORT TEAM (IDEMPOTENT UPSERT + PROTECTS RECEPTIONISTS)
          // ======================================================
          if (entity === "team") {
            const existingSnap = await getDocs(
              query(collection(db, "team"), where("ownerId", "==", snapOwnerId))
            );
            if (abortRef.current) return;

            interface ExistingTeamRecord {
              id: string;
              uid?: string;
              name: string;
              role: string;
              phone: string;
              email: string;
              salonIds: string[];
              permissions?: Record<string, boolean>;
            }

            const byEmail = new Map<string, ExistingTeamRecord>();
            const byName = new Map<string, ExistingTeamRecord>();

            const indexMember = (rec: ExistingTeamRecord) => {
              const em = normalizeTextKey(rec.email);
              if (em) {
                const prev = byEmail.get(em);
                if (!prev || rec.id === em) {
                  byEmail.set(em, rec);
                }
              }
              const nm = normalizeTextKey(rec.name);
              if (nm) {
                const prev = byName.get(nm);
                if (!prev || (rec.email && rec.id === normalizeTextKey(rec.email))) {
                  byName.set(nm, rec);
                }
              }
            };

            existingSnap.docs.forEach((d) => {
              const data = d.data();
              indexMember({
                id: d.id,
                uid: typeof data.uid === "string" ? data.uid : undefined,
                name: String(data.name || "").trim(),
                role: String(data.role || "").trim(),
                phone: String(data.phone || "").trim(),
                email: String(data.email || "").trim().toLowerCase(),
                salonIds: Array.isArray(data.salonIds) ? data.salonIds.map(String) : [],
                permissions: data.permissions && typeof data.permissions === "object" ? data.permissions : undefined,
              });
            });

            for (let i = 0; i < rawJson.length; i++) {
              if (abortRef.current) return;
              const row = rawJson[i];
              const nameRaw = row["Nome"] || row["name"] || row["Nome Collaboratore"] || "";
              const nameClean = String(nameRaw).trim().slice(0, 128);
              if (!nameClean) {
                updateJob({
                  processed: i + 1,
                  percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                  phaseText: `Importazione team: ${i + 1} / ${rawJson.length}`,
                });
                continue;
              }

              try {
                const roleClean = String(row["Ruolo"] || row["role"] || "Specialista Colore").trim().slice(0, 128);
                const phoneClean = String(row["Telefono"] || row["phone"] || "").trim().slice(0, 32);
                const emailClean = String(row["Email"] || row["email"] || "").trim().toLowerCase().slice(0, 128);
                const rawSedi = String(row["Sedi Associate"] || row["Sede Associata"] || row["Sede"] || row["salons"] || "");

                const salonIdsToAssign: string[] = [];
                const sediList = rawSedi
                  .split(",")
                  .map((s) => s.trim())
                  .filter((s) => !isPlaceholderSede(s));
                for (const sName of sediList) {
                  const resolvedId = await resolveSalonByName(sName);
                  if (resolvedId && !salonIdsToAssign.includes(resolvedId)) {
                    salonIdsToAssign.push(resolvedId);
                  }
                }
                if (salonIdsToAssign.length === 0) {
                  throw new Error("Nessuna sede valida associata al collaboratore.");
                }

                const existing =
                  (emailClean ? byEmail.get(emailClean) : undefined) ||
                  byName.get(normalizeTextKey(nameClean));

                if (existing) {
                  // Protect active Receptionist role, UID, and delegated permissions from accidental overwrite
                  const isProtectedReceptionist =
                    existing.role.toLowerCase() === "receptionist" || Boolean(existing.uid);
                  const finalRole = isProtectedReceptionist ? existing.role : roleClean;
                  const finalEmail = isProtectedReceptionist ? existing.email : (emailClean || existing.email);

                  const isIdentical =
                    existing.name === nameClean &&
                    existing.role === finalRole &&
                    existing.phone === phoneClean &&
                    existing.email === finalEmail &&
                    areSortedStringArraysEqual(existing.salonIds, salonIdsToAssign);

                  if (isIdentical) {
                    unchanged++;
                  } else {
                    const payload: Record<string, any> = {
                      name: nameClean,
                      role: finalRole,
                      phone: phoneClean,
                      email: finalEmail,
                      salonIds: salonIdsToAssign,
                      ownerId: snapOwnerId,
                      updatedAt: new Date().toISOString(),
                      ...(existing.uid ? { uid: existing.uid } : {}),
                      ...(existing.permissions ? { permissions: existing.permissions } : {}),
                    };
                    await setDoc(doc(db, "team", existing.id), payload, { merge: true });
                    if (existing.uid && existing.uid !== existing.id) {
                      await setDoc(doc(db, "team", existing.uid), payload, { merge: true });
                    }
                    indexMember({
                      ...existing,
                      name: nameClean,
                      role: finalRole,
                      phone: phoneClean,
                      email: finalEmail,
                      salonIds: salonIdsToAssign,
                    });
                    updated++;
                  }
                } else {
                  const newMemberPayload = {
                    name: nameClean,
                    role: roleClean,
                    phone: phoneClean,
                    email: emailClean,
                    salonIds: salonIdsToAssign,
                    ownerId: snapOwnerId,
                    updatedAt: new Date().toISOString(),
                  };
                  let createdId = "";
                  if (emailClean && /^[a-zA-Z0-9_.@\-]+$/.test(emailClean)) {
                    await setDoc(doc(db, "team", emailClean), newMemberPayload);
                    createdId = emailClean;
                  } else {
                    const ref = await addDoc(collection(db, "team"), newMemberPayload);
                    createdId = ref.id;
                  }
                  indexMember({
                    id: createdId,
                    name: nameClean,
                    role: roleClean,
                    phone: phoneClean,
                    email: emailClean,
                    salonIds: salonIdsToAssign,
                  });
                  created++;
                }
              } catch (rowErr: any) {
                skippedErrors++;
                if (rowErrorSamples.length < 2) {
                  const friendly = translateImportError(rowErr);
                  rowErrorSamples.push(`Riga ${i + 2} (${nameClean}): ${friendly.cause}`);
                }
              }

              updateJob({
                processed: i + 1,
                percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                phaseText: `Importazione team: ${i + 1} / ${rawJson.length}`,
                summary: { created, updated, unchanged, skippedErrors, totalRows: rawJson.length },
              });
              if (i % 4 === 0) await yieldToUI();
            }
          }

          // ======================================================
          // 3. IMPORT INVENTARIO (IDEMPOTENT UPSERT + DUAL STOCK MERGE)
          // ======================================================
          if (entity === "inventory") {
            const existingSnap = await getDocs(
              query(collection(db, "inventory"), where("ownerId", "==", snapOwnerId))
            );
            if (abortRef.current) return;

            interface ExistingInventoryRecord {
              id: string;
              name: string;
              brand: string;
              category: string;
              price: number;
              minQuantity: number;
              commissionPercentage: number;
              usageType: "retail" | "internal" | "both";
              quantity: number;
              internalQuantity: number;
              salonStocks: Record<string, number>;
              internalSalonStocks: Record<string, number>;
            }

            const byNameBrand = new Map<string, ExistingInventoryRecord>();
            const makeProdKey = (n: string, b: string) =>
              `${normalizeTextKey(n)}::${normalizeTextKey(b || "Nessun brand")}`;

            existingSnap.docs.forEach((d) => {
              const data = d.data();
              const rec: ExistingInventoryRecord = {
                id: d.id,
                name: String(data.name || "").trim(),
                brand: String(data.brand || "Nessun brand").trim(),
                category: String(data.category || "Shampoo").trim(),
                price: Number(data.price || 0),
                minQuantity: Number(data.minQuantity || 0),
                commissionPercentage: Number(data.commissionPercentage || 0),
                usageType: (data.usageType as any) || "retail",
                quantity: Number(data.quantity || 0),
                internalQuantity: Number(data.internalQuantity || 0),
                salonStocks:
                  data.salonStocks && typeof data.salonStocks === "object"
                    ? { ...(data.salonStocks as Record<string, number>) }
                    : {},
                internalSalonStocks:
                  data.internalSalonStocks && typeof data.internalSalonStocks === "object"
                    ? { ...(data.internalSalonStocks as Record<string, number>) }
                    : {},
              };
              byNameBrand.set(makeProdKey(rec.name, rec.brand), rec);
            });

            for (let i = 0; i < rawJson.length; i++) {
              if (abortRef.current) return;
              const row = rawJson[i];
              const nameRaw = row["Nome Prodotto"] || row["Nome"] || row["name"] || row["Prodotto"] || "";
              const nameClean = String(nameRaw).trim().slice(0, 128);
              if (!nameClean) {
                updateJob({
                  processed: i + 1,
                  percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                  phaseText: `Importazione inventario: ${i + 1} / ${rawJson.length}`,
                });
                continue;
              }

              try {
                const brandClean = (String(row["Brand"] || row["Marca"] || row["brand"] || "Nessun brand").trim() || "Nessun brand").slice(0, 128);
                const categoryClean = (String(row["Categoria"] || row["category"] || "Shampoo").trim() || "Shampoo").slice(0, 128);
                const priceClean = Math.max(
                  0,
                  parseFloat(String(row["Prezzo (€)"] ?? row["Prezzo Rivendita (€)"] ?? row["Prezzo"] ?? row["price"] ?? "0").replace(",", ".")) || 0
                );
                const minQtyClean = Math.max(
                  0,
                  parseInt(String(row["Soglia Minima"] ?? row["Soglia Minima Allerta"] ?? row["Soglia"] ?? row["minQuantity"] ?? "3"), 10) || 0
                );
                const commClean = Math.max(
                  0,
                  Math.min(
                    100,
                    parseFloat(String(row["Provvigione (%)"] ?? row["Provvigione"] ?? row["commissionPercentage"] ?? "0").replace("%", "").replace(",", ".")) || 0
                  )
                );

                const rawDest = String(row["Destinazione"] || row["usageType"] || "").toLowerCase();
                const legacyIsInternal = rawDest.includes("intern") || rawDest.includes("cabina");
                const hasExplicitDual =
                  (row["Quantità Rivendita"] !== undefined && row["Quantità Rivendita"] !== "") ||
                  (row["Quantità Uso Interno"] !== undefined && row["Quantità Uso Interno"] !== "") ||
                  (row["Totale Rivendita"] !== undefined && row["Totale Rivendita"] !== "") ||
                  (row["Totale Uso Interno"] !== undefined && row["Totale Uso Interno"] !== "");

                const rowRetailQty = hasExplicitDual
                  ? Math.max(0, parseInt(String(row["Quantità Rivendita"] ?? row["Totale Rivendita"] ?? "0"), 10) || 0)
                  : legacyIsInternal
                    ? 0
                    : Math.max(0, parseInt(String(row["Quantità Iniziale"] ?? row["Quantità"] ?? row["Scorta"] ?? row["quantity"] ?? "5"), 10) || 0);

                const rowInternalQty = hasExplicitDual
                  ? Math.max(0, parseInt(String(row["Quantità Uso Interno"] ?? row["Totale Uso Interno"] ?? "0"), 10) || 0)
                  : legacyIsInternal
                    ? Math.max(0, parseInt(String(row["Quantità Iniziale"] ?? row["Quantità"] ?? row["Scorta"] ?? row["quantity"] ?? "5"), 10) || 0)
                    : 0;

                const rawSede = String(row["Sede"] || row["Sede Associata"] || row["Salone"] || "");
                const resolvedSalonId = await resolveSalonByName(rawSede);

                const prodKey = makeProdKey(nameClean, brandClean);
                const existing = byNameBrand.get(prodKey);

                if (existing) {
                  // Merge stock for the target salon without wiping stocks in other salons
                  const nextSalonStocks = { ...existing.salonStocks };
                  const nextInternalSalonStocks = { ...existing.internalSalonStocks };
                  nextSalonStocks[resolvedSalonId] = rowRetailQty;
                  nextInternalSalonStocks[resolvedSalonId] = rowInternalQty;
                  const nextTotalRetail = Object.values(nextSalonStocks).reduce((a, b) => a + Number(b || 0), 0);
                  const nextTotalInternal = Object.values(nextInternalSalonStocks).reduce((a, b) => a + Number(b || 0), 0);
                  const nextUsageType = deriveUsageType(nextTotalRetail, nextTotalInternal);
                  // Keep Owner's existing commission intact when Receptionist imports
                  const nextCommission = snapRole === "owner" ? commClean : existing.commissionPercentage;

                  const isIdentical =
                    existing.name === nameClean &&
                    existing.brand === brandClean &&
                    existing.category === categoryClean &&
                    Math.abs(existing.price - priceClean) < 0.001 &&
                    existing.minQuantity === minQtyClean &&
                    Math.abs(existing.commissionPercentage - nextCommission) < 0.001 &&
                    existing.usageType === nextUsageType &&
                    existing.quantity === nextTotalRetail &&
                    existing.internalQuantity === nextTotalInternal &&
                    areSalonStockMapsEqual(existing.salonStocks, nextSalonStocks) &&
                    areSalonStockMapsEqual(existing.internalSalonStocks, nextInternalSalonStocks);

                  if (isIdentical) {
                    unchanged++;
                  } else {
                    const updatePayload = {
                      name: nameClean,
                      brand: brandClean,
                      category: categoryClean,
                      usageType: nextUsageType,
                      minQuantity: minQtyClean,
                      price: priceClean,
                      commissionPercentage: nextCommission,
                      salonStocks: nextSalonStocks,
                      quantity: nextTotalRetail,
                      internalSalonStocks: nextInternalSalonStocks,
                      internalQuantity: nextTotalInternal,
                      ownerId: snapOwnerId,
                    };
                    await updateDoc(doc(db, "inventory", existing.id), updatePayload);
                    byNameBrand.set(prodKey, { id: existing.id, ...updatePayload });
                    updated++;
                  }
                } else {
                  const salonStocksMap: Record<string, number> = {
                    [resolvedSalonId]: rowRetailQty,
                  };
                  const internalSalonStocksMap: Record<string, number> = {
                    [resolvedSalonId]: rowInternalQty,
                  };
                  const totalRetail = rowRetailQty;
                  const totalInternal = rowInternalQty;
                  const finalCommission = snapRole === "owner" ? commClean : 0;
                  const createPayload = {
                    name: nameClean,
                    brand: brandClean,
                    category: categoryClean,
                    usageType: deriveUsageType(totalRetail, totalInternal),
                    minQuantity: minQtyClean,
                    price: priceClean,
                    commissionPercentage: finalCommission,
                    salonStocks: salonStocksMap,
                    quantity: totalRetail,
                    internalSalonStocks: internalSalonStocksMap,
                    internalQuantity: totalInternal,
                    ownerId: snapOwnerId,
                  };
                  const addedRef = await addDoc(collection(db, "inventory"), createPayload);
                  byNameBrand.set(prodKey, { id: addedRef.id, ...createPayload });
                  created++;
                }
              } catch (rowErr: any) {
                skippedErrors++;
                if (rowErrorSamples.length < 2) {
                  const friendly = translateImportError(rowErr);
                  rowErrorSamples.push(`Riga ${i + 2} (${nameClean}): ${friendly.cause}`);
                }
              }

              updateJob({
                processed: i + 1,
                percent: Math.min(98, 15 + Math.round(((i + 1) / rawJson.length) * 83)),
                phaseText: `Importazione inventario: ${i + 1} / ${rawJson.length}`,
                summary: { created, updated, unchanged, skippedErrors, totalRows: rawJson.length },
              });
              if (i % 4 === 0) await yieldToUI();
            }
          }

          if (abortRef.current) return;

          // Build concise human-readable notes
          const notes: string[] = [];
          if (newlyCreatedSalons.size > 0) {
            notes.push(`Nuove sedi create: ${Array.from(newlyCreatedSalons).join(", ")}.`);
          }
          if (skippedErrors > 0) {
            notes.push(
              `${skippedErrors} righe non importate.${rowErrorSamples.length > 0 ? " " + rowErrorSamples.join(" ") : ""} Controlla i dati del file e riprova.`
            );
          }

          const hasWarnings = skippedErrors > 0;

          const summary: ImportJobSummary = {
            created,
            updated,
            unchanged,
            skippedErrors,
            totalRows: rawJson.length,
          };

          const parts: string[] = [];
          if (created > 0) parts.push(`${created} nuovi`);
          if (updated > 0) parts.push(`${updated} aggiornati`);
          if (unchanged > 0) parts.push(`${unchanged} invariati`);
          if (skippedErrors > 0) parts.push(`${skippedErrors} saltati`);
          const conciseCounts = parts.length > 0 ? parts.join(" · ") : "Nessuna modifica";

          setJob({
            id: jobId,
            entity,
            label,
            fileName: file.name,
            status: hasWarnings ? "warning" : "success",
            processed: rawJson.length,
            total: rawJson.length,
            percent: 100,
            phaseText: `Completato · ${conciseCounts}`,
            summary,
            notes,
          });

          if (hasWarnings) {
            showWarning(
              `Import ${label}: ${conciseCounts}.\n${notes.join("\n")}`,
              `Import ${label} completato con avvisi`
            );
          } else {
            showSuccess(`Import ${label} completato: ${conciseCounts}.`);
            autoDismissTimerRef.current = setTimeout(() => {
              setJob((curr) => (curr && curr.id === jobId ? null : curr));
            }, 9000);
          }
        } catch (err: any) {
          if (abortRef.current) return;
          console.error(`[BackgroundImport ${entity}] Fatal error:`, err);
          const friendly =
            err?.message === "EMPTY_WORKBOOK"
              ? {
                  cause: "Il file Excel non contiene alcun foglio valido.",
                  solution: "Apri il file, assicurati che ci sia almeno un foglio compilato e risalvalo in formato .xlsx o .csv.",
                }
              : translateImportError(err);

          setJob({
            id: jobId,
            entity,
            label,
            fileName: file.name,
            status: "error",
            processed: 0,
            total: 0,
            percent: 100,
            phaseText: "Importazione interrotta",
            summary: { created: 0, updated: 0, unchanged: 0, skippedErrors: 0, totalRows: 0 },
            notes: [],
            errorCause: friendly.cause,
            errorSolution: friendly.solution,
          });
          showError(`${friendly.cause} Soluzione: ${friendly.solution}`);
        } finally {
          runningRef.current = false;
          activeSessionUidRef.current = null;
        }
      };

      void runAsync();
    },
    [
      user,
      ownerId,
      userRole,
      userSalonIds,
      salons,
      businessSettings?.userPlan,
      receptionistPermissions.canManageInventory,
      showSuccess,
      showWarning,
      showError,
      clearDismissTimer,
    ]
  );

  return (
    <ImportContext.Provider
      value={{
        job,
        isImporting: job?.status === "running",
        startImport,
        dismissJob,
      }}
    >
      {children}
    </ImportContext.Provider>
  );
}
