/**
 * Configurazione legale centralizzata di SforbiciaSmart (Art. 2250 c.c. & D.Lgs. 70/2003).
 *
 * I campi fiscali (ragioneSociale, partitaIva, sedeLegale, pec, ufficioRegistroImprese, numeroRea)
 * sono lasciati vuoti fino all'apertura della Partita IVA e all'avvio della fatturazione
 * commerciale. Compilandoli qui si aggiornano automaticamente tutte le pagine
 * legali (/privacy, /termini, /cookie, /dpa, /contatti) e il footer.
 */
export const LEGAL_CONFIG = {
  brandName: "SforbiciaSmart",
  domain: "https://sforbiciasmart.app",
  contactEmail: "info@sforbiciasmart.app",
  legalVersion: "2026-12",
  lastUpdatedLabel: "Dicembre 2026",
  // Compilare questi 6 campi prima dell'attivazione commerciale / pagamenti live:
  ragioneSociale: "",
  partitaIva: "",
  sedeLegale: "",
  pec: "",
  ufficioRegistroImprese: "",
  numeroRea: "",
} as const;

export function hasFiscalEntityDetails(): boolean {
  return Boolean(
    LEGAL_CONFIG.ragioneSociale.trim() ||
      LEGAL_CONFIG.partitaIva.trim() ||
      LEGAL_CONFIG.sedeLegale.trim() ||
      LEGAL_CONFIG.pec.trim() ||
      LEGAL_CONFIG.ufficioRegistroImprese.trim() ||
      LEGAL_CONFIG.numeroRea.trim()
  );
}

export function getLegalEntityDisplayName(): string {
  return LEGAL_CONFIG.ragioneSociale.trim() || LEGAL_CONFIG.brandName;
}
