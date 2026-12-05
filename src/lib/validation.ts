export const COUNTRY_PREFIXES = [
  { code: "+39", label: "🇮🇹 +39" },
  { code: "+41", label: "🇨🇭 +41" },
  { code: "+33", label: "🇫🇷 +33" },
  { code: "+49", label: "🇩🇪 +49" },
  { code: "+44", label: "🇬🇧 +44" },
  { code: "+34", label: "🇪🇸 +34" },
  { code: "+43", label: "🇦🇹 +43" },
  { code: "+32", label: "🇧🇪 +32" },
  { code: "+1", label: "🇺🇸 +1" }
];

export function splitPhoneNumber(phoneStr: string): { prefix: string; number: string } {
  const cleanPhone = (phoneStr || "").trim();
  for (const pref of COUNTRY_PREFIXES) {
    if (cleanPhone.startsWith(pref.code)) {
      const remaining = cleanPhone.substring(pref.code.length).replace(/[^0-9]/g, "");
      return { prefix: pref.code, number: remaining };
    }
  }
  if (cleanPhone.startsWith("0039")) {
    return { prefix: "+39", number: cleanPhone.substring(4).replace(/[^0-9]/g, "") };
  }
  if (cleanPhone.startsWith("+")) {
    const match = cleanPhone.match(/^\+(\d{1,4})/);
    if (match) {
      const foundPref = "+" + match[1];
      return { prefix: foundPref, number: cleanPhone.substring(foundPref.length).replace(/[^0-9]/g, "") };
    }
  }
  return { prefix: "+39", number: cleanPhone.replace(/[^0-9]/g, "") };
}

export function isValidPartitaIva(piva: string): boolean {
  if (!piva) return false;
  const cleaned = piva.replace(/\s+/g, "");
  return cleaned.length === 11 && /^\d+$/.test(cleaned);
}
