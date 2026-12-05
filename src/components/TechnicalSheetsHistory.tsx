import React, { useEffect, useState } from "react";
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
} from "firebase/firestore";
import {
  ClipboardList,
  Plus,
  Calendar,
  Copy,
  Check,
  Edit3,
  Trash2,
  Loader2,
  Lock,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { db } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { hasTechnicalSheetsAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import { Customer, TechnicalSheet } from "../types";

interface TechnicalSheetsHistoryProps {
  customer: Customer;
  setCurrentTab?: (tab: string) => void;
  onCloseParent?: () => void;
}

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatItalianDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getRoleBadgeStyle(role: TechnicalSheet["authorRole"]): { label: string; className: string } {
  if (role === "owner") {
    return {
      label: "Titolare",
      className: "bg-amber-50 text-amber-700 border-amber-200",
    };
  }
  if (role === "receptionist") {
    return {
      label: "Receptionist",
      className: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  return {
    label: "Operatore",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  };
}

export default function TechnicalSheetsHistory({
  customer,
  setCurrentTab,
  onCloseParent,
}: TechnicalSheetsHistoryProps) {
  const {
    user,
    ownerId,
    userRole,
    currentTeamMemberName,
    userProfile,
    businessSettings,
    salons,
  } = useBusiness();
  const { showSuccess, showError } = useNotification();
  const isNativeApp = detectIsMobileApp();
  const canUseHistory = hasTechnicalSheetsAccess(businessSettings?.userPlan);

  const [sheets, setSheets] = useState<TechnicalSheet[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newDate, setNewDate] = useState<string>(getTodayLocalIso);
  const [newNotes, setNewNotes] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // 2-step inline delete confirmation (no window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Clipboard feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Reset form state when switching customer
  useEffect(() => {
    setShowCreateForm(false);
    setNewDate(getTodayLocalIso());
    setNewNotes("");
    setEditingId(null);
    setConfirmDeleteId(null);
  }, [customer.id]);

  // Subscribe only to this customer's technical sheets (no composite index needed)
  useEffect(() => {
    if (!ownerId || !customer?.id || !canUseHistory) {
      setSheets([]);
      setLoading(false);
      setLoadError(null);
      return;
    }

    setLoading(true);
    setLoadError(null);

    const q = query(
      collection(db, "technical_sheets"),
      where("ownerId", "==", ownerId),
      where("customerId", "==", customer.id)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as TechnicalSheet[];

        list.sort((a, b) => {
          const dateDiff = (b.date || "").localeCompare(a.date || "");
          if (dateDiff !== 0) return dateDiff;
          return (b.createdAt || "").localeCompare(a.createdAt || "");
        });

        setSheets(list);
        setLoading(false);
        setLoadError(null);
      },
      (err) => {
        console.error("Error loading technical sheets:", err);
        setLoading(false);
        setLoadError("Impossibile caricare la cronologia delle schede tecniche.");
      }
    );

    return () => unsubscribe();
  }, [ownerId, customer?.id, canUseHistory]);

  const resolveAuthorName = () => {
    const raw =
      currentTeamMemberName ||
      userProfile?.name ||
      user?.displayName ||
      user?.email?.split("@")[0] ||
      (userRole === "owner"
        ? "Titolare"
        : userRole === "receptionist"
        ? "Receptionist"
        : "Operatore");
    return raw.trim().slice(0, 128) || "Collaboratore";
  };

  const handleCreateSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerId || !user || !canUseHistory) return;

    const trimmedNotes = newNotes.trim();
    if (!trimmedNotes) {
      showError("Inserisci il testo della scheda tecnica prima di salvare.", "Campo obbligatorio");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      showError("Seleziona una data valida.", "Data non valida");
      return;
    }

    setSavingNew(true);
    try {
      const nowIso = new Date().toISOString();
      const targetSalonId =
        (customer.salonId && customer.salonId.trim()) ||
        salons[0]?.id ||
        "default";

      await addDoc(collection(db, "technical_sheets"), {
        ownerId,
        salonId: targetSalonId.slice(0, 128),
        customerId: customer.id,
        customerName: (customer.name || "Cliente").trim().slice(0, 128),
        date: newDate,
        notes: trimmedNotes.slice(0, 2000),
        authorName: resolveAuthorName(),
        authorRole: userRole,
        createdByUid: user.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      setNewNotes("");
      setNewDate(getTodayLocalIso());
      setShowCreateForm(false);
      showSuccess("Scheda tecnica salvata nella cronologia della cliente.", "Scheda registrata");
    } catch (err) {
      console.error("Error saving technical sheet:", err);
      showError("Errore durante il salvataggio della scheda tecnica. Riprova.", "Salvataggio fallito");
    } finally {
      setSavingNew(false);
    }
  };

  const startEdit = (sheet: TechnicalSheet) => {
    setEditingId(sheet.id);
    setEditDate(sheet.date || getTodayLocalIso());
    setEditNotes(sheet.notes || "");
    setConfirmDeleteId(null);
  };

  const handleSaveEdit = async (sheetId: string) => {
    const trimmedNotes = editNotes.trim();
    if (!trimmedNotes) {
      showError("Il testo della scheda tecnica non può essere vuoto.", "Campo obbligatorio");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editDate)) {
      showError("Seleziona una data valida.", "Data non valida");
      return;
    }

    setSavingEdit(true);
    try {
      await updateDoc(doc(db, "technical_sheets", sheetId), {
        date: editDate,
        notes: trimmedNotes.slice(0, 2000),
        updatedAt: new Date().toISOString(),
      });
      setEditingId(null);
      showSuccess("Scheda tecnica aggiornata.", "Modifica salvata");
    } catch (err) {
      console.error("Error updating technical sheet:", err);
      showError("Errore durante la modifica della scheda tecnica.", "Errore aggiornamento");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteSheet = async (sheetId: string) => {
    setDeletingId(sheetId);
    try {
      await deleteDoc(doc(db, "technical_sheets", sheetId));
      setConfirmDeleteId(null);
      if (editingId === sheetId) {
        setEditingId(null);
      }
      showSuccess("Scheda tecnica rimossa dalla cronologia.", "Scheda eliminata");
    } catch (err) {
      console.error("Error deleting technical sheet:", err);
      showError("Errore durante l'eliminazione della scheda tecnica.", "Errore eliminazione");
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyNotes = async (sheet: TechnicalSheet) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(sheet.notes);
      }
      setCopiedId(sheet.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === sheet.id ? null : prev));
      }, 2000);
    } catch {
      showError("Impossibile copiare negli appunti.", "Copia non riuscita");
    }
  };

  const canModifySheet = (sheet: TechnicalSheet) => {
    if (userRole === "owner" || userRole === "receptionist") return true;
    return Boolean(user?.uid && sheet.createdByUid === user.uid);
  };

  // Free Plan Gate
  if (!canUseHistory) {
    return (
      <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200/70 flex items-center justify-center text-[#1a3a8f] shrink-0">
              <ClipboardList className="w-4.5 h-4.5" />
            </div>
            <div>
              <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                Cronologia Schede Tecniche
              </h5>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Archivio cronologico per data di formule, miscele e lavorazioni
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-[#1a3a8f] border border-indigo-200 text-[10px] font-bold uppercase tracking-wider shrink-0">
            <Lock className="w-3 h-3" />
            Pro
          </span>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          {isNativeApp
            ? "La cronologia delle schede tecniche per data è inclusa nel piano Pro. Le note fisse generali restano sempre disponibili qui sopra."
            : "Registra una nuova scheda tecnica ad ogni lavorazione (data + formula) consultabile da Titolare, Receptionist e Operatori. Incluso dal piano Pro."}
        </p>

        {!isNativeApp && userRole === "owner" && setCurrentTab && (
          <button
            type="button"
            onClick={() => {
              onCloseParent?.();
              setCurrentTab("account_info");
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Scopri Piano Pro</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Section Header + New Sheet CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-[#1a3a8f]" />
          <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
            Cronologia Schede Tecniche
          </h5>
          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
            {sheets.length}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateForm((prev) => !prev);
            setEditingId(null);
            setConfirmDeleteId(null);
            if (!showCreateForm) {
              setNewDate(getTodayLocalIso());
            }
          }}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98] ${
            showCreateForm
              ? "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200"
              : "bg-[#1a3a8f] text-white hover:bg-[#132c6e] shadow-xs"
          }`}
        >
          {showCreateForm ? (
            <>
              <X className="w-3.5 h-3.5" />
              <span>Chiudi</span>
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              <span>Nuova Scheda Tecnica</span>
            </>
          )}
        </button>
      </div>

      {/* Inline Create Form (Simple: Date + Single Free-Text Box) */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateSheet}
          className="bg-slate-50 border border-indigo-200/80 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-2xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#1a3a8f]" />
              <span>Data lavorazione</span>
            </label>
            <input
              type="date"
              required
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="w-full sm:w-auto px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-base sm:text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#1a3a8f]/20 focus:border-[#1a3a8f]"
            />
          </div>

          <div className="space-y-1">
            <textarea
              rows={4}
              maxLength={2000}
              required
              placeholder="Scrivi formula, miscela colore, volumi, tempi di posa, taglio o note della lavorazione..."
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-gray-950 text-amber-100 placeholder:text-slate-400 border border-gray-800 rounded-xl text-base sm:text-sm font-mono leading-relaxed outline-none focus:ring-2 focus:ring-[#1a3a8f] resize-y"
            />
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>Registrata a nome di: <strong className="text-slate-600">{resolveAuthorName()}</strong></span>
              <span>{newNotes.length}/2000</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(false);
                setNewNotes("");
              }}
              disabled={savingNew}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={savingNew || !newNotes.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingNew ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Salvataggio...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Salva Scheda</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Chronological History List */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-6 text-slate-400 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-[#1a3a8f]" />
          <span>Caricamento cronologia...</span>
        </div>
      ) : loadError ? (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {loadError}
        </div>
      ) : sheets.length === 0 ? (
        <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Nessuna scheda tecnica registrata finora.
          </p>
          <p className="text-[11px] text-slate-400">
            Clicca su &ldquo;Nuova Scheda Tecnica&rdquo; per salvare la prima lavorazione di questa cliente.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sheets.map((sheet) => {
            const isEditing = editingId === sheet.id;
            const isConfirmingDelete = confirmDeleteId === sheet.id;
            const canEditOrDelete = canModifySheet(sheet);
            const roleBadge = getRoleBadgeStyle(sheet.authorRole);

            return (
              <div
                key={sheet.id}
                className="bg-white border border-slate-200/90 rounded-2xl p-3.5 space-y-2.5 shadow-2xs"
              >
                {/* Sheet Metadata Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 text-[11px] font-bold">
                      <Calendar className="w-3 h-3 text-[#1a3a8f]" />
                      {formatItalianDate(sheet.date)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 truncate max-w-[160px] sm:max-w-[220px]">
                      <UserCheck className="w-3 h-3 text-slate-400 shrink-0" />
                      <span className="truncate">{sheet.authorName}</span>
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${roleBadge.className}`}
                    >
                      {roleBadge.label}
                    </span>
                  </div>

                  {/* Quick Actions */}
                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyNotes(sheet)}
                        title="Copia testo scheda"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-[#1a3a8f] hover:bg-indigo-50 transition-colors cursor-pointer"
                      >
                        {copiedId === sheet.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-600">Copiato</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Copia</span>
                          </>
                        )}
                      </button>

                      {canEditOrDelete && (
                        <>
                          <button
                            type="button"
                            onClick={() => startEdit(sheet)}
                            title="Modifica scheda"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#1a3a8f] hover:bg-indigo-50 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5">
                              <button
                                type="button"
                                disabled={deletingId === sheet.id}
                                onClick={() => handleDeleteSheet(sheet.id)}
                                className="text-[11px] font-bold text-rose-700 hover:text-rose-900 cursor-pointer disabled:opacity-50"
                              >
                                {deletingId === sheet.id ? "..." : "Conferma"}
                              </button>
                              <span className="text-rose-300">|</span>
                              <button
                                type="button"
                                disabled={deletingId === sheet.id}
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(sheet.id)}
                              title="Elimina scheda"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Sheet Body or Inline Edit Mode */}
                {isEditing ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-slate-600">
                        Modifica data:
                      </label>
                      <input
                        type="date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="w-full sm:w-auto px-2.5 py-1 bg-slate-50 border border-slate-300 rounded-lg text-base sm:text-xs font-semibold text-slate-800 outline-none focus:border-[#1a3a8f]"
                      />
                    </div>
                    <textarea
                      rows={4}
                      maxLength={2000}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full px-3 py-2 bg-gray-950 text-amber-100 border border-gray-800 rounded-xl text-base sm:text-sm font-mono leading-relaxed outline-none focus:ring-2 focus:ring-[#1a3a8f] resize-y"
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-slate-400">{editNotes.length}/2000</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          disabled={savingEdit}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          Annulla
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit || !editNotes.trim()}
                          onClick={() => handleSaveEdit(sheet.id)}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {savingEdit ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          <span>Salva</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-gray-950 text-amber-100 rounded-xl p-3 text-xs sm:text-sm font-mono whitespace-pre-wrap break-words leading-relaxed border border-gray-800">
                    {sheet.notes}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
