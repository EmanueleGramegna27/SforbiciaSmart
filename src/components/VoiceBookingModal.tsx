import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  setDoc,
  addDoc,
} from "firebase/firestore";
import { z } from "zod";
import { db, handleFirestoreError, OperationType } from "../lib/firebase";
import { useBusiness } from "../context/BusinessContext";
import { useNotification } from "../context/NotificationContext";
import { authFetch } from "../lib/api";
import { hasCustomPricesAccess, hasVoiceBookingAccess } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import { Appointment, CustomPrice, Customer, Service, TeamMember } from "../types";
import { isDayAndTimePossible } from "./BookingModal";
import {
  Mic,
  Square,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Calendar,
  Clock,
  Store,
  User as UserIcon,
  Scissors,
  Users,
  Sparkles,
  RotateCcw,
  Check,
  UserPlus,
  Lock,
  ArrowRight,
  Keyboard,
  Send,
  AlertTriangle,
  WifiOff,
  ShieldCheck,
} from "lucide-react";

interface VoiceBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToPlans?: () => void;
}

interface ParsedVoiceBooking {
  transcript: string;
  salonId: string;
  customerId: string | null;
  customerCandidateIds?: string[];
  spokenCustomerName: string;
  spokenCustomerPhone: string;
  serviceIds: string[];
  serviceCandidateIds?: string[];
  spokenServices: string[];
  unmatchedSpokenServices?: string[];
  staffNames: string[];
  spokenStaffNames?: string[];
  date: string;
  time: string;
  notes: string;
  warnings: string[];
}

const MAX_RECORDING_SECONDS = 25;

// ==========================================
// PERSISTENT WARM MICROPHONE STREAM (Prevents repeated "Allow" popups in iframe/Firefox/Safari)
// ==========================================
let sharedWarmMicStream: MediaStream | null = null;

async function acquireOrReuseWarmMicStream(): Promise<MediaStream> {
  if (sharedWarmMicStream && sharedWarmMicStream.active) {
    const liveTracks = sharedWarmMicStream
      .getAudioTracks()
      .filter((t) => t.readyState === "live");
    if (liveTracks.length > 0) {
      liveTracks.forEach((t) => {
        t.enabled = true;
      });
      return sharedWarmMicStream;
    }
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });
  sharedWarmMicStream = stream;
  return stream;
}

function muteWarmMicStream(): void {
  if (!sharedWarmMicStream) return;
  sharedWarmMicStream.getAudioTracks().forEach((t) => {
    // Keep track live between retries inside the open modal
    t.enabled = false;
  });
}

function releaseWarmMicStream(): void {
  if (!sharedWarmMicStream) return;
  sharedWarmMicStream.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      // ignore
    }
  });
  sharedWarmMicStream = null;
}

const ITALIAN_DAYS_LONG = [
  "Domenica",
  "Lunedì",
  "Martedì",
  "Mercoledì",
  "Giovedì",
  "Venerdì",
  "Sabato",
];

// Client-side Italian salon semantic dictionary (boosts & verifies service matching even when spoken informally)
const SALON_SEMANTIC_GROUPS: { label: string; triggers: string[]; matchers: string[] }[] = [
  {
    label: "taglio",
    triggers: ["taglio", "capelli", "forbici", "sfumatura", "spuntatina", "rasatura capelli", "haircut", "fade"],
    matchers: ["taglio", "capelli", "haircut", "sfumatura", "fade", "stilizzat", "uomo", "donna", "bimbo"],
  },
  {
    label: "barba",
    triggers: ["barba", "rasatura", "panno caldo", "baffi", "shave", "regolazione barba"],
    matchers: ["barba", "rasatura", "shave", "panno", "baffi"],
  },
  {
    label: "colore",
    triggers: ["colore", "tinta", "ricrescita", "ritocco", "copertura", "rifless", "colorazione"],
    matchers: ["colore", "tinta", "color", "ricrescita", "rifless", "henn"],
  },
  {
    label: "piega",
    triggers: ["piega", "messa in piega", "phon", "piastra", "onde", "brushing", "acconciatura", "styling"],
    matchers: ["piega", "styling", "brushing", "onde", "piastra", "acconciatura", "phon"],
  },
  {
    label: "schiariture",
    triggers: ["meches", "colpi di sole", "balayage", "shatush", "schiariture", "decolorazione", "airtouch"],
    matchers: ["meches", "balayage", "shatush", "schiaritur", "colpi", "decolor", "airtouch", "foil"],
  },
  {
    label: "trattamento",
    triggers: ["shampoo", "lavaggio", "trattamento", "maschera", "ricostruzione", "cheratina", "botox", "fiala", "cute"],
    matchers: ["shampoo", "lavaggio", "trattament", "maschera", "ricostruzion", "cheratina", "keratin", "botox", "cute"],
  },
];

function normalizeText(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Converts Italian spoken number words into digits (critical for PC earphones where Web Speech API
 * writes "sedici e trenta", "quattro e mezza", "il sei dicembre", "l'una e un quarto" as words).
 */
function convertItalianSpokenNumbersToDigits(input: string): string {
  let s = (input || "")
    .replace(/['’]/g, " ")
    .replace(/\ball\s+una\b/gi, "alle 1")
    .replace(/\bl\s+una\b/gi, "1");

  const compoundTens: [RegExp, string][] = [
    [/\bquarantacinque\b/gi, "45"],
    [/\btrentacinque\b/gi, "35"],
    [/\bventicinque\b/gi, "25"],
    [/\bcinquantacinque\b/gi, "55"],
    [/\bcinquanta\b/gi, "50"],
    [/\bquaranta\b/gi, "40"],
    [/\btrentuno\b/gi, "31"],
    [/\btrenta\b/gi, "30"],
    [/\bventinove\b/gi, "29"],
    [/\bventotto\b/gi, "28"],
    [/\bventisette\b/gi, "27"],
    [/\bventisei\b/gi, "26"],
    [/\bventiquattro\b/gi, "24"],
    [/\bventitre\b/gi, "23"],
    [/\bventitré\b/gi, "23"],
    [/\bventidue\b/gi, "22"],
    [/\bventuno\b/gi, "21"],
    [/\bventi\b/gi, "20"],
    [/\bdiciannove\b/gi, "19"],
    [/\bdiciotto\b/gi, "18"],
    [/\bdiciassette\b/gi, "17"],
    [/\bsedici\b/gi, "16"],
    [/\bquindici\b/gi, "15"],
    [/\bquattordici\b/gi, "14"],
    [/\btredici\b/gi, "13"],
    [/\bdodici\b/gi, "12"],
    [/\bundici\b/gi, "11"],
    [/\bdieci\b/gi, "10"],
    [/\bnove\b/gi, "9"],
    [/\botto\b/gi, "8"],
    [/\bsette\b/gi, "7"],
    [/\bsei\b/gi, "6"],
    [/\bcinque\b/gi, "5"],
    [/\bquattro\b/gi, "4"],
    [/\btre\b/gi, "3"],
    [/\bdue\b/gi, "2"],
    [/\bprimo\b/gi, "1"],
  ];

  for (const [pattern, digit] of compoundTens) {
    s = s.replace(pattern, digit);
  }

  // Convert "una" / "uno" when used after time/date prepositions (without touching "un quarto")
  s = s.replace(/\b(alle|ore|per le|verso le|il|del)\s+(?:una|uno)\b/gi, "$1 1");

  // Also normalize 4-digit glued times often produced on PC Chrome (e.g. "1630" -> "16:30", "0930" -> "09:30")
  s = s.replace(/\b([01]\d|2[0-3])(00|15|30|45)\b/g, "$1:$2");

  return s;
}

const ITALIAN_MONTHS_MAP: Record<string, number> = {
  gennaio: 0,
  febbraio: 1,
  marzo: 2,
  aprile: 3,
  maggio: 4,
  giugno: 5,
  luglio: 6,
  agosto: 7,
  settembre: 8,
  ottobre: 9,
  novembre: 10,
  dicembre: 11,
};

function deduplicateLabelsCaseInsensitive(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of labels) {
    const clean = (raw || "").trim();
    if (!clean) continue;
    const key = normalizeText(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function findSemanticServices(
  transcript: string,
  spokenServices: string[],
  salonServices: Service[]
): {
  matchedIds: string[];
  candidateIds: string[];
  detectedLabels: string[];
  unmatchedLabels: string[];
} {
  const combinedText = normalizeText(`${transcript} ${spokenServices.join(" ")}`);
  if (!combinedText) {
    return { matchedIds: [], candidateIds: [], detectedLabels: [], unmatchedLabels: [] };
  }

  const matchedIds = new Set<string>();
  const candidateIds = new Set<string>();
  const detectedLabels: string[] = [];
  const unmatchedLabels: string[] = [];

  // 1. Semantic group synonym matching (also detects requested categories missing from salon price list!)
  for (const group of SALON_SEMANTIC_GROUPS) {
    const groupTriggered = group.triggers.some((t) =>
      new RegExp(`\\b${normalizeText(t)}\\b`).test(combinedText)
    );
    if (!groupTriggered) continue;
    detectedLabels.push(group.label);

    const groupMatches = salonServices.filter((srv) => {
      const normName = normalizeText(srv.name);
      return group.matchers.some((m) => normName.includes(normalizeText(m)));
    });

    if (groupMatches.length > 0) {
      matchedIds.add(groupMatches[0].id);
      groupMatches.forEach((m) => candidateIds.add(m.id));
    } else {
      unmatchedLabels.push(group.label);
    }
  }

  // 2. Direct token overlap with service names
  for (const srv of salonServices) {
    const normSrv = normalizeText(srv.name);
    const words = normSrv.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    if (normSrv && combinedText.includes(normSrv)) {
      matchedIds.add(srv.id);
      candidateIds.add(srv.id);
      detectedLabels.push(srv.name);
    } else if (words.some((w) => combinedText.includes(w))) {
      candidateIds.add(srv.id);
    }
  }

  return {
    matchedIds: Array.from(matchedIds),
    candidateIds: Array.from(candidateIds),
    detectedLabels: deduplicateLabelsCaseInsensitive([...spokenServices, ...detectedLabels]),
    unmatchedLabels: deduplicateLabelsCaseInsensitive(unmatchedLabels),
  };
}

/**
 * Extracts any spoken staff name from a natural Italian transcript
 * (e.g. "con Luca", "operatore Marco", "insieme a Giulia", or direct match against all known staff).
 */
function extractSpokenStaffNamesFromText(
  rawText: string,
  salonTeam: TeamMember[],
  allTeam: TeamMember[] = []
): { matchedSalonStaff: string[]; spokenStaffNames: string[] } {
  const norm = normalizeText(rawText);
  const matchedSalonStaff: string[] = [];
  const spokenStaffNames: string[] = [];

  // 1. Check members of the active salon
  for (const member of salonTeam) {
    const normMember = normalizeText(member.name);
    const firstName = normMember.split(/\s+/)[0];
    if (
      (normMember && norm.includes(normMember)) ||
      (firstName && firstName.length >= 3 && new RegExp(`\\b${firstName}\\b`).test(norm))
    ) {
      matchedSalonStaff.push(member.name);
      spokenStaffNames.push(member.name);
    }
  }

  // 2. Check members of other salons if user mentioned them
  for (const member of allTeam) {
    const normMember = normalizeText(member.name);
    const firstName = normMember.split(/\s+/)[0];
    if (
      (normMember && norm.includes(normMember)) ||
      (firstName && firstName.length >= 3 && new RegExp(`\\b${firstName}\\b`).test(norm))
    ) {
      spokenStaffNames.push(member.name);
    }
  }

  // 3. Extract explicit "con <Nome>" / "operatore <Nome>" / "dipendente <Nome>" patterns
  const STOP_WORDS = new Set([
    "taglio",
    "barba",
    "colore",
    "tinta",
    "piega",
    "shampoo",
    "lavaggio",
    "meches",
    "balayage",
    "schiariture",
    "trattamento",
    "rasatura",
    "sfumatura",
    "capelli",
    "phon",
    "piastra",
    "domani",
    "oggi",
    "dopodomani",
    "lunedi",
    "martedi",
    "mercoledi",
    "giovedi",
    "venerdi",
    "sabato",
    "domenica",
    "gennaio",
    "febbraio",
    "marzo",
    "aprile",
    "maggio",
    "giugno",
    "luglio",
    "agosto",
    "settembre",
    "ottobre",
    "novembre",
    "dicembre",
    "alle",
    "ore",
    "mezza",
    "mezzo",
    "quarto",
    "qualsiasi",
    "chiunque",
    "sconto",
    "listino",
  ]);

  const conRegex =
    /\b(?:con|operatore|collaboratore|dipendente|insieme a)\s+([a-zA-ZÀ-ÿ]{3,24})(?:\s+([a-zA-ZÀ-ÿ]{3,24}))?/gi;
  let m: RegExpExecArray | null;
  while ((m = conRegex.exec(rawText)) !== null) {
    const w1 = (m[1] || "").trim();
    const w2 = (m[2] || "").trim();
    const n1 = normalizeText(w1);
    if (!n1 || STOP_WORDS.has(n1)) continue;

    const n2 = normalizeText(w2);
    const fullCandidate =
      w2 && !STOP_WORDS.has(n2)
        ? `${w1.charAt(0).toUpperCase() + w1.slice(1).toLowerCase()} ${
            w2.charAt(0).toUpperCase() + w2.slice(1).toLowerCase()
          }`
        : w1.charAt(0).toUpperCase() + w1.slice(1).toLowerCase();

    // Only add if not already covered by an exact salon staff match
    const alreadyCovered = spokenStaffNames.some(
      (existing) =>
        normalizeText(existing).includes(normalizeText(fullCandidate)) ||
        normalizeText(fullCandidate).includes(normalizeText(existing))
    );
    if (!alreadyCovered) {
      spokenStaffNames.push(fullCandidate);
    }
  }

  return {
    matchedSalonStaff: deduplicateLabelsCaseInsensitive(matchedSalonStaff),
    spokenStaffNames: deduplicateLabelsCaseInsensitive(spokenStaffNames),
  };
}

function formatDateIso(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayLocalIso(): string {
  return formatDateIso(new Date());
}

function getCurrentLocalTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/**
 * Removes any leftover time/date words or digits from a candidate customer name string
 * so spoken times on PC earphones never stay inside the Customer Name box.
 */
function stripSpokenDateAndTimeFromCustomerName(rawName: string): string {
  if (!rawName) return "";
  const withDigits = convertItalianSpokenNumbersToDigits(rawName);
  const cleaned = withDigits
    .replace(
      /\b(prenota|segna|aggiungi|metti|appuntamento|per|cliente|il|la|lo|del|della|oggi|domani|dopodomani|prossimo|prossima|lunedi|lunedì|martedi|martedì|mercoledi|mercoledì|giovedi|giovedì|venerdi|venerdì|sabato|domenica|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/gi,
      " "
    )
    .replace(/\b(alle|ore|per le|verso le|mezzogiorno|mattina|pomeriggio|sera|mezza|mezzo|quarto|meno)\b/gi, " ")
    .replace(/\b\d{1,4}(?:[:./-]\d{1,4}){0,2}\b/g, " ")
    .replace(/\b(e|ed|piu|più|con|da|a|in|di)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned
    .split(" ")
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w))
    .slice(0, 3)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Instant Client-Side Italian Salon Voice Parser (0.1s latency, zero network dependency fallback).
 * Normalizes Italian number words ("sedici e trenta", "quattro e mezza", "il sei dicembre") into digits
 * and extracts Date (including specific calendar dates), Time, Customer, Services, and Staff.
 */
function parseItalianBookingLocally(
  rawText: string,
  salonId: string,
  salonCustomers: Customer[],
  salonServices: Service[],
  salonTeam: TeamMember[]
): ParsedVoiceBooking {
  const cleanText = rawText.trim();
  const digitNormalizedText = convertItalianSpokenNumbersToDigits(cleanText);
  const norm = normalizeText(digitNormalizedText);
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // 1. Parse Time FIRST (and remove matched time substring from date-search string so "alle 16" isn't confused with day 16)
  let resolvedTime = "";
  let normWithoutTime = norm;

  const normalizeSalonHour = (hh: number): number => {
    // In salon context, "alle 1 / 2 / 3 / 4 / 5 / 6 / 7" means 13:00 - 19:00 unless "mattina" is mentioned
    if (hh >= 1 && hh <= 7 && !/\bmattin/.test(norm)) {
      return hh + 12;
    }
    return hh;
  };

  if (/\bmezzogiorno\s+e\s+(?:mezza|mezzo|30)\b/.test(norm)) {
    resolvedTime = "12:30";
    normWithoutTime = normWithoutTime.replace(/\bmezzogiorno\s+e\s+(?:mezza|mezzo|30)\b/, " ");
  } else if (/\bmezzogiorno\b/.test(norm)) {
    resolvedTime = "12:00";
    normWithoutTime = normWithoutTime.replace(/\bmezzogiorno\b/, " ");
  } else {
    // Pattern A: "<hour> meno un quarto / meno 15 / meno 10 / meno 20"
    const menoRegex = /\b(?:alle|ore|per le|verso le)?\s*(\d{1,2})\s+meno\s+(un quarto|15|10|20|5)\b/i;
    // Pattern B: "alle / ore / per le / verso le <hour> [:/. <min> | e mezza | e un quarto | e <min> | <min>]"
    const prepTimeRegex =
      /\b(?:alle|ore|per le|verso le)(?:\s+ore)?\s+(\d{1,2})(?:[:.](\d{2})|\s+e\s+(mezza|mezzo|un quarto|tre quarti|\d{1,2})|\s+(15|20|25|30|35|40|45|50|55|00))?\b/i;
    // Pattern C: Explicit colon/dot time "16:30" or "16.30"
    const explicitColonRegex = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/;
    // Pattern D: PC earphones without "alle": "<hour> e mezza / e mezzo / e un quarto / e <min>" or "<hour 8..21> <min 15/30/45>"
    const bareSpokenTimeRegex =
      /\b([01]?\d|2[0-3])\s+e\s+(mezza|mezzo|un quarto|tre quarti|[0-5]?\d)\b/i;
    const bareSpaceTimeRegex = /\b(8|9|1\d|2[0-2])\s+(15|30|45)\b/;

    const mMeno = norm.match(menoRegex);
    const mPrep = norm.match(prepTimeRegex);
    const mColon = norm.match(explicitColonRegex);
    const mBareSpoken = norm.match(bareSpokenTimeRegex);
    const mBareSpace = norm.match(bareSpaceTimeRegex);

    if (mMeno) {
      let hh = normalizeSalonHour(parseInt(mMeno[1], 10));
      const sub = mMeno[2] === "un quarto" ? 15 : parseInt(mMeno[2], 10) || 15;
      let totalMins = hh * 60 - sub;
      if (totalMins < 0) totalMins += 24 * 60;
      const finalH = Math.floor(totalMins / 60) % 24;
      const finalM = totalMins % 60;
      resolvedTime = `${String(finalH).padStart(2, "0")}:${String(finalM).padStart(2, "0")}`;
      normWithoutTime = normWithoutTime.replace(mMeno[0], " ");
    } else if (mPrep) {
      let hh = normalizeSalonHour(parseInt(mPrep[1], 10));
      let mm = 0;
      if (mPrep[2]) {
        mm = parseInt(mPrep[2], 10);
      } else if (mPrep[3]) {
        const frac = mPrep[3];
        if (frac === "mezza" || frac === "mezzo") mm = 30;
        else if (frac === "un quarto") mm = 15;
        else if (frac === "tre quarti") mm = 45;
        else mm = parseInt(frac, 10) || 0;
      } else if (mPrep[4]) {
        mm = parseInt(mPrep[4], 10) || 0;
      }
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        resolvedTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        normWithoutTime = normWithoutTime.replace(mPrep[0], " ");
      }
    } else if (mColon) {
      const hh = normalizeSalonHour(parseInt(mColon[1], 10));
      const mm = parseInt(mColon[2], 10);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        resolvedTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        normWithoutTime = normWithoutTime.replace(mColon[0], " ");
      }
    } else if (mBareSpoken) {
      const hh = normalizeSalonHour(parseInt(mBareSpoken[1], 10));
      const frac = mBareSpoken[2];
      let mm = 0;
      if (frac === "mezza" || frac === "mezzo") mm = 30;
      else if (frac === "un quarto") mm = 15;
      else if (frac === "tre quarti") mm = 45;
      else mm = parseInt(frac, 10) || 0;
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        resolvedTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        normWithoutTime = normWithoutTime.replace(mBareSpoken[0], " ");
      }
    } else if (mBareSpace) {
      const hh = normalizeSalonHour(parseInt(mBareSpace[1], 10));
      const mm = parseInt(mBareSpace[2], 10);
      resolvedTime = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      normWithoutTime = normWithoutTime.replace(mBareSpace[0], " ");
    }
  }

  // 2. Parse Date: Specific calendar date ("il 6 dicembre", "15 gennaio", "07/12", "07/12/2026") OR relative day ("oggi", "domani", "dopodomani", "lunedì..domenica")
  let targetDate = new Date(todayMidnight);
  let specificDateMatched = false;

  // 2A. Explicit "<giorno> <mese italiano> [anno]" (e.g. "il 6 dicembre", "domenica 7 dicembre", "15 gennaio 2027")
  const monthNamesRegex =
    /\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?:\s+(20\d{2}))?\b/i;
  const mMonth = normWithoutTime.match(monthNamesRegex);
  if (mMonth) {
    const dayNum = parseInt(mMonth[1], 10);
    const monthIdx = ITALIAN_MONTHS_MAP[mMonth[2].toLowerCase()];
    let yearNum = mMonth[3] ? parseInt(mMonth[3], 10) : todayMidnight.getFullYear();
    if (dayNum >= 1 && dayNum <= 31 && monthIdx !== undefined) {
      let candidate = new Date(yearNum, monthIdx, dayNum);
      if (!mMonth[3] && candidate < todayMidnight) {
        candidate = new Date(yearNum + 1, monthIdx, dayNum);
      }
      targetDate = candidate;
      specificDateMatched = true;
    }
  }

  // 2B. Explicit numeric date "DD/MM" or "DD/MM/YYYY" or "DD-MM"
  if (!specificDateMatched) {
    const slashDateRegex = /\b(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])(?:[\/\-](20\d{2}|\d{2}))?\b/;
    const mSlash = normWithoutTime.match(slashDateRegex);
    if (mSlash) {
      const dayNum = parseInt(mSlash[1], 10);
      const monthIdx = parseInt(mSlash[2], 10) - 1;
      let yearNum = todayMidnight.getFullYear();
      if (mSlash[3]) {
        const yRaw = parseInt(mSlash[3], 10);
        yearNum = yRaw < 100 ? 2000 + yRaw : yRaw;
      }
      let candidate = new Date(yearNum, monthIdx, dayNum);
      if (!mSlash[3] && candidate < todayMidnight) {
        candidate = new Date(yearNum + 1, monthIdx, dayNum);
      }
      targetDate = candidate;
      specificDateMatched = true;
    }
  }

  // 2C. Relative days ("dopodomani", "domani", "oggi", or weekday name "lunedì..domenica")
  if (!specificDateMatched) {
    if (/\bdopodomani\b/.test(normWithoutTime)) {
      targetDate.setDate(targetDate.getDate() + 2);
      specificDateMatched = true;
    } else if (/\bdomani\b/.test(normWithoutTime)) {
      targetDate.setDate(targetDate.getDate() + 1);
      specificDateMatched = true;
    } else if (/\boggi\b/.test(normWithoutTime)) {
      specificDateMatched = true;
    } else {
      const weekdayMap: { pattern: RegExp; dayIdx: number }[] = [
        { pattern: /\bdomenica\b/, dayIdx: 0 },
        { pattern: /\blunedi\b/, dayIdx: 1 },
        { pattern: /\bmartedi\b/, dayIdx: 2 },
        { pattern: /\bmercoledi\b/, dayIdx: 3 },
        { pattern: /\bgiovedi\b/, dayIdx: 4 },
        { pattern: /\bvenerdi\b/, dayIdx: 5 },
        { pattern: /\bsabato\b/, dayIdx: 6 },
      ];
      for (const wd of weekdayMap) {
        if (wd.pattern.test(normWithoutTime)) {
          const currentDay = targetDate.getDay();
          let diff = (wd.dayIdx - currentDay + 7) % 7;
          if (diff === 0) diff = 7;
          targetDate.setDate(targetDate.getDate() + diff);
          specificDateMatched = true;
          break;
        }
      }
    }
  }
  const resolvedDate = formatDateIso(targetDate);

  // 3. Match Staff in selected salon AND detect any spoken staff name (even if not in this salon)
  const staffExtraction = extractSpokenStaffNamesFromText(cleanText, salonTeam);
  const matchedStaff = staffExtraction.matchedSalonStaff;

  // 4. Match Services semantically (including detecting requested services that don't exist in this salon)
  const sem = findSemanticServices(cleanText, [], salonServices);

  // 5. Match Customer in selected salon (or extract spoken customer name without any time/date words)
  const matchedCustomers: Customer[] = [];
  for (const cust of salonCustomers) {
    const normCust = normalizeText(cust.name);
    if (!normCust) continue;
    if (norm.includes(normCust)) {
      matchedCustomers.push(cust);
    }
  }
  if (matchedCustomers.length === 0) {
    for (const cust of salonCustomers) {
      const tokens = normalizeText(cust.name)
        .split(/\s+/)
        .filter((t) => t.length >= 3);
      if (
        tokens.some(
          (t) =>
            new RegExp(`\\b${t}\\b`).test(norm) &&
            !staffExtraction.spokenStaffNames.some((st) => normalizeText(st).includes(t))
        )
      ) {
        matchedCustomers.push(cust);
      }
    }
  }

  let spokenCustomerName = matchedCustomers[0]?.name || "";
  if (!spokenCustomerName) {
    let stripped = digitNormalizedText.replace(
      /\b(?:con|operatore|collaboratore|dipendente|insieme a)\s+[a-zA-ZÀ-ÿ]+(?:\s+[a-zA-ZÀ-ÿ]+)?/gi,
      " "
    );
    for (const group of SALON_SEMANTIC_GROUPS) {
      for (const trig of group.triggers) {
        stripped = stripped.replace(new RegExp(`\\b${trig}\\b`, "gi"), " ");
      }
    }
    for (const stName of staffExtraction.spokenStaffNames) {
      stripped = stripped.replace(new RegExp(`\\b${stName}\\b`, "gi"), " ");
    }
    spokenCustomerName = stripSpokenDateAndTimeFromCustomerName(stripped);
  }

  return {
    transcript: cleanText,
    salonId,
    customerId: matchedCustomers[0]?.id || null,
    customerCandidateIds: matchedCustomers.map((c) => c.id).slice(0, 5),
    spokenCustomerName,
    spokenCustomerPhone: "",
    serviceIds: sem.matchedIds,
    serviceCandidateIds: sem.candidateIds,
    spokenServices: sem.detectedLabels,
    unmatchedSpokenServices: sem.unmatchedLabels,
    staffNames: matchedStaff,
    spokenStaffNames: staffExtraction.spokenStaffNames,
    date: resolvedDate,
    time: resolvedTime,
    notes: "",
    warnings: [],
  };
}

function formatReadableItalianDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",").pop() || "" : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Impossibile leggere l'audio registrato."));
    reader.readAsDataURL(blob);
  });
}

export default function VoiceBookingModal({
  isOpen,
  onClose,
  onNavigateToPlans,
}: VoiceBookingModalProps) {
  const { user, salons, services, customers, ownerId, userRole, userSalonIds, businessSettings } =
    useBusiness();
  const { showSuccess } = useNotification();

  const canUseVoice = hasVoiceBookingAccess(businessSettings?.userPlan);
  const isSoloPro = !hasCustomPricesAccess(businessSettings?.userPlan);
  const isNativeApp = detectIsMobileApp();

  // Receptionist with 1 assigned salon is locked to that salon automatically
  const isReceptionistSingleSalonLocked = userRole === "receptionist" && salons.length <= 1;

  // Step state: "record" | "analyzing" | "review"
  const [step, setStep] = useState<"record" | "analyzing" | "review">("record");

  // Audio recording states
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveBrowserTranscript, setLiveBrowserTranscript] = useState("");
  const [micError, setMicError] = useState("");
  const [micPermissionState, setMicPermissionState] = useState<"unknown" | "granted" | "prompt" | "denied">("unknown");
  const [showTextInput, setShowTextInput] = useState(false);
  const [manualTextCommand, setManualTextCommand] = useState("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecognitionRef = useRef<any>(null);
  const liveTranscriptRef = useRef<string>("");
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);

  // Real-time Team, Custom Prices & Selected Date Appointments (for staff busy check)
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [customPrices, setCustomPrices] = useState<CustomPrice[]>([]);
  const [dayAppointments, setDayAppointments] = useState<Appointment[]>([]);

  // Parsed & Editable Review Form States
  const [transcript, setTranscript] = useState("");
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [salonId, setSalonId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerCandidateIds, setCustomerCandidateIds] = useState<string[]>([]);
  const [spokenCustomerName, setSpokenCustomerName] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [createNewCustomerMode, setCreateNewCustomerMode] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [serviceCandidateIds, setServiceCandidateIds] = useState<string[]>([]);
  const [spokenServicesList, setSpokenServicesList] = useState<string[]>([]);
  const [unmatchedServicesList, setUnmatchedServicesList] = useState<string[]>([]);
  const [selectedStaffNames, setSelectedStaffNames] = useState<string[]>([]);
  const [spokenStaffList, setSpokenStaffList] = useState<string[]>([]);
  const [date, setDate] = useState(getTodayLocalIso);
  const [time, setTime] = useState("09:00");
  const [timeWasSpoken, setTimeWasSpoken] = useState(true);
  const [applyCustomDiscount, setApplyCustomDiscount] = useState(true);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Stop active recording; pass releaseHardware=true when closing modal so iOS/Bluetooth mic releases cleanly
  const stopMediaResources = (releaseHardware = false) => {
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // ignore
      }
      speechRecognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (releaseHardware) {
      releaseWarmMicStream();
    } else {
      muteWarmMicStream();
    }
    setIsRecording(false);
  };

  // Reset modal cleanly on open/close and check browser microphone permission status
  useEffect(() => {
    if (!isOpen) {
      stopMediaResources(true);
      return;
    }
    let mounted = true;
    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (mounted) {
            setMicPermissionState(status.state);
          }
          status.onchange = () => {
            if (mounted) {
              setMicPermissionState(status.state);
            }
          };
        })
        .catch(() => {
          // Safari / WKWebView may not support permissions.query("microphone")
        });
    }
    setStep("record");
    setMicError("");
    setFormError("");
    setRecordingSeconds(0);
    setLiveBrowserTranscript("");
    liveTranscriptRef.current = "";
    setShowTextInput(false);
    setManualTextCommand("");
    setTranscript("");
    setAiWarnings([]);
    setCustomerCandidateIds([]);
    setSpokenCustomerName("");
    setCustomerSearch("");
    setCreateNewCustomerMode(false);
    setNewCustomerName("");
    setNewCustomerPhone("");
    setServiceCandidateIds([]);
    setSpokenServicesList([]);
    setUnmatchedServicesList([]);
    setSpokenStaffList([]);
    setTimeWasSpoken(true);
    setApplyCustomDiscount(true);
    if (salons.length > 0 && (!salonId || !salons.some((s) => s.id === salonId))) {
      setSalonId(salons[0].id);
    }
    return () => {
      mounted = false;
      stopMediaResources(true);
    };
  }, [isOpen, salons]);

  // Subscribe to real-time team list while modal is open
  useEffect(() => {
    if (!ownerId || !isOpen) return;
    const unsub = onSnapshot(
      query(collection(db, "team"), where("ownerId", "==", ownerId)),
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as TeamMember));
        const uniqueMap = new Map<string, TeamMember>();
        list.forEach((m) => {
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
        let filtered = Array.from(uniqueMap.values());
        if (userRole === "receptionist") {
          const allowedIds = userSalonIds || [];
          filtered = filtered.filter((t) => t.salonIds && t.salonIds.some((id) => allowedIds.includes(id)));
        }
        setTeam(filtered);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "team");
      }
    );
    return () => unsub();
  }, [ownerId, isOpen, userRole, userSalonIds]);

  // Subscribe to custom prices while modal is open
  useEffect(() => {
    if (!ownerId || !isOpen) return;
    const unsub = onSnapshot(
      query(collection(db, "custom_prices"), where("ownerId", "==", ownerId)),
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as CustomPrice));
        setCustomPrices(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "custom_prices");
      }
    );
    return () => unsub();
  }, [ownerId, isOpen]);

  // Subscribe to appointments of the active salon & date (for non-blocking staff conflict warning)
  useEffect(() => {
    if (!ownerId || !isOpen || !salonId || !date) {
      setDayAppointments([]);
      return;
    }
    const unsub = onSnapshot(
      query(
        collection(db, "appointments"),
        where("ownerId", "==", ownerId),
        where("salonId", "==", salonId),
        where("date", "==", date)
      ),
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() } as Appointment))
          .filter((a) => a.status !== "cancelled");
        setDayAppointments(list);
      },
      () => {
        // Non-critical for booking creation
      }
    );
    return () => unsub();
  }, [ownerId, isOpen, salonId, date]);

  // Derived salon-scoped lists
  const selectedSalonObj = useMemo(
    () => salons.find((s) => s.id === salonId) || salons[0] || null,
    [salons, salonId]
  );

  const allSalonCustomers = useMemo(() => {
    if (!salonId) return [];
    return customers.filter((c) => c.salonId === salonId);
  }, [customers, salonId]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return allSalonCustomers;
    return allSalonCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q)
    );
  }, [allSalonCustomers, customerSearch]);

  const filteredServices = useMemo(() => {
    if (!salonId) return services;
    return services.filter(
      (s) => !s.salonIds || s.salonIds.length === 0 || s.salonIds.includes(salonId)
    );
  }, [services, salonId]);

  const filteredTeam = useMemo(() => {
    if (!salonId) return [];
    return team.filter((m) => m.salonIds?.includes(salonId));
  }, [team, salonId]);

  // Live hours validation (checks ONLY salon open day & start time, ignoring service duration as requested)
  const hoursCheck = useMemo(() => {
    if (!selectedSalonObj?.hours || !date || !time) return { possible: true };
    return isDayAndTimePossible(date, time, selectedSalonObj.hours);
  }, [selectedSalonObj, date, time]);

  // Non-blocking staff conflict check at the same start time (allows booking same staff anyway!)
  const staffBusyConflicts = useMemo(() => {
    if (!time || selectedStaffNames.length === 0 || dayAppointments.length === 0) {
      return [];
    }
    const conflicts: { staffName: string; customerName: string; time: string; serviceName: string }[] = [];
    for (const staffName of selectedStaffNames) {
      const normTarget = normalizeText(staffName);
      for (const app of dayAppointments) {
        if (app.time !== time) continue;
        const appStaffList = (app.staffName || "")
          .split(",")
          .map((s) => normalizeText(s))
          .filter(Boolean);
        if (appStaffList.includes(normTarget)) {
          conflicts.push({
            staffName,
            customerName: app.customerName || "Altro cliente",
            time: app.time,
            serviceName: app.serviceName || "",
          });
        }
      }
    }
    return conflicts;
  }, [time, selectedStaffNames, dayAppointments]);

  // Price & duration summary
  const priceSummary = useMemo(() => {
    let total = 0;
    let totalDuration = 0;
    let anyCustom = false;

    selectedServiceIds.forEach((sId) => {
      const sObj = services.find((s) => s.id === sId);
      if (!sObj) return;
      totalDuration += sObj.duration || 30;
      const customOverride =
        !isSoloPro && !createNewCustomerMode && customerId
          ? customPrices.find((cp) => cp.customerId === customerId && cp.serviceId === sId)
          : null;

      if (customOverride && applyCustomDiscount) {
        total += customOverride.price;
        anyCustom = true;
      } else {
        total += sObj.price;
      }
    });

    return {
      total,
      totalDuration: totalDuration || 30,
      anyCustom,
    };
  }, [selectedServiceIds, services, customPrices, customerId, applyCustomDiscount, isSoloPro, createNewCustomerMode]);

  // Populate the Review form from a ParsedVoiceBooking object (used by both Backend AI and Local Smart Fallback)
  const applyParsedBookingToReview = (
    p: ParsedVoiceBooking,
    targetSalonId: string,
    salonCustomers: Customer[],
    salonServices: Service[],
    salonTeam: TeamMember[],
    fallbackTranscript?: string
  ) => {
    const todayIso = getTodayLocalIso();
    const finalTranscript = p.transcript || fallbackTranscript || "";
    setTranscript(finalTranscript);
    setSalonId(targetSalonId);

    // Cross-check with local Italian word-number date/time parser so PC earphone word times/dates are never missed or left as text
    const localCrossCheck = parseItalianBookingLocally(
      finalTranscript,
      targetSalonId,
      salonCustomers,
      salonServices,
      salonTeam
    );

    const validAiTime = p.time && /^\d{2}:\d{2}$/.test(p.time.trim()) ? p.time.trim() : "";
    const resolvedTime = validAiTime || localCrossCheck.time || "";
    const validAiDate = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date.trim()) ? p.date.trim() : "";
    // Prioritize Gemini AI's date when it explicitly resolved a non-today date (e.g. "venerdì prossimo", "tra 3 giorni"),
    // falling back to local Italian parser if AI defaulted to today or missed it.
    const resolvedDate =
      validAiDate && validAiDate !== todayIso
        ? validAiDate
        : localCrossCheck.date && localCrossCheck.date !== todayIso
        ? localCrossCheck.date
        : validAiDate || localCrossCheck.date || todayIso;

    setDate(resolvedDate);
    setTimeWasSpoken(Boolean(resolvedTime));
    setTime(resolvedTime || "09:00");

    // 1. Customer verification & homonym resolution within selected salon (stripping any spoken time/date words)
    const rawSpokenCust = (p.spokenCustomerName || "").trim();
    const sanitizedAiCust = stripSpokenDateAndTimeFromCustomerName(rawSpokenCust);
    const spokenCust = sanitizedAiCust || localCrossCheck.spokenCustomerName || "";
    setSpokenCustomerName(spokenCust);

    const aiCandidates = (p.customerCandidateIds || []).filter((id) =>
      salonCustomers.some((c) => c.id === id)
    );

    const normSpokenCust = normalizeText(spokenCust);
    const localHomonyms = normSpokenCust
      ? salonCustomers
          .filter((c) => {
            const normName = normalizeText(c.name);
            const tokens = normName.split(/\s+/);
            return (
              normName.includes(normSpokenCust) ||
              normSpokenCust.includes(normName) ||
              tokens.some((t) => t.length >= 3 && t === normSpokenCust)
            );
          })
          .map((c) => c.id)
      : [];

    const mergedCustomerCandidates = Array.from(
      new Set([...aiCandidates, ...(localCrossCheck.customerCandidateIds || []), ...localHomonyms])
    ).slice(0, 5);
    setCustomerCandidateIds(mergedCustomerCandidates);

    if (p.customerId && salonCustomers.some((c) => c.id === p.customerId)) {
      setCustomerId(p.customerId);
      setCreateNewCustomerMode(false);
      setNewCustomerName("");
      setNewCustomerPhone("");
    } else if (mergedCustomerCandidates.length > 0) {
      setCustomerId(mergedCustomerCandidates[0]);
      setCreateNewCustomerMode(false);
      setNewCustomerName("");
      setNewCustomerPhone("");
    } else if (spokenCust) {
      setCreateNewCustomerMode(true);
      setNewCustomerName(spokenCust);
      setNewCustomerPhone(p.spokenCustomerPhone || "");
      setCustomerId(salonCustomers[0]?.id || "");
    } else {
      setCreateNewCustomerMode(false);
      setCustomerId(salonCustomers[0]?.id || "");
    }

    // 2. Service verification + semantic synonym matcher
    const semanticFallback = findSemanticServices(
      finalTranscript,
      p.spokenServices || [],
      salonServices
    );
    setSpokenServicesList(
      deduplicateLabelsCaseInsensitive([
        ...(p.spokenServices || []),
        ...semanticFallback.detectedLabels,
      ])
    );
    setUnmatchedServicesList(
      deduplicateLabelsCaseInsensitive([
        ...(p.unmatchedSpokenServices || []),
        ...semanticFallback.unmatchedLabels,
      ])
    );

    const validAiServices = (p.serviceIds || []).filter((id) =>
      salonServices.some((s) => s.id === id)
    );

    const resolvedServiceIds =
      validAiServices.length > 0 ? validAiServices : semanticFallback.matchedIds;

    const allServiceCandidates = Array.from(
      new Set([
        ...resolvedServiceIds,
        ...(p.serviceCandidateIds || []).filter((id) => salonServices.some((s) => s.id === id)),
        ...semanticFallback.candidateIds,
      ])
    );
    setServiceCandidateIds(allServiceCandidates);
    setSelectedServiceIds(resolvedServiceIds);

    // 3. Staff verification within selected salon (merging AI spokenStaffNames + client-side transcript extraction)
    const localStaffExtract = extractSpokenStaffNamesFromText(
      finalTranscript,
      salonTeam,
      team
    );
    const combinedSpokenStaff = deduplicateLabelsCaseInsensitive([
      ...(p.spokenStaffNames || []),
      ...localStaffExtract.spokenStaffNames,
    ]);
    setSpokenStaffList(combinedSpokenStaff);

    const validAiStaff = (p.staffNames || []).filter((name) =>
      salonTeam.some((t) => t.name === name)
    );
    const resolvedStaff =
      validAiStaff.length > 0 ? validAiStaff : localStaffExtract.matchedSalonStaff;
    setSelectedStaffNames(resolvedStaff);

    setAiWarnings(Array.from(new Set(p.warnings || [])));
    setStep("review");
  };

  // Send captured audio OR typed/dictated text to backend Gemini parser, with instant Local Smart Fallback
  const parseBookingPayload = async (payload: {
    audioBase64?: string;
    audioMimeType?: string;
    transcript?: string;
  }) => {
    const activePreselectedSalonId = salonId || salons[0]?.id || "";
    const salonCustomers = customers.filter((c) => c.salonId === activePreselectedSalonId);
    const salonServices = services.filter(
      (s) => !s.salonIds || s.salonIds.length === 0 || s.salonIds.includes(activePreselectedSalonId)
    );
    const salonTeam = team.filter((t) => t.salonIds?.includes(activePreselectedSalonId));

    // If offline and we already have a transcript (from SpeechRecognition or keyboard), parse locally immediately!
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (payload.transcript) {
        const localParsed = parseItalianBookingLocally(
          payload.transcript,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam
        );
        applyParsedBookingToReview(
          localParsed,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam,
          payload.transcript
        );
        return;
      }
      setMicError("Sei offline: usa il campo di testo o torna online per l'analisi vocale.");
      setStep("record");
      return;
    }

    setStep("analyzing");
    setMicError("");
    setFormError("");

    try {
      const todayIso = getTodayLocalIso();
      const todayWeekday = ITALIAN_DAYS_LONG[new Date().getDay()];
      const currentTime = getCurrentLocalTime();

      const resp = await authFetch("/api/booking/parse-voice", {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          todayIso,
          todayWeekday,
          currentTime,
          defaultSalonId: activePreselectedSalonId,
          lockToSalon: true,
          salons: salons.map((s) => ({ id: s.id, name: s.name, hours: s.hours || "" })),
          customers: salonCustomers.slice(0, 300).map((c) => ({
            id: c.id,
            name: c.name,
            phone: c.phone || "",
            salonId: c.salonId,
          })),
          services: salonServices.map((s) => ({
            id: s.id,
            name: s.name,
            price: s.price,
            duration: s.duration,
            salonIds: s.salonIds || [],
          })),
          team: salonTeam.map((t) => ({
            id: t.id,
            name: t.name,
            role: t.role || "",
            salonIds: t.salonIds || [],
          })),
        }),
      });

      const rawResponseText = await resp.text();
      let data: any = null;
      try {
        data = rawResponseText ? JSON.parse(rawResponseText) : null;
      } catch {
        data = null;
      }

      if (resp.ok && data?.success && data?.parsed) {
        applyParsedBookingToReview(
          data.parsed,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam,
          payload.transcript
        );
        return;
      }

      // If the preview proxy or un-republished server failed, fall back to Local Smart Parser whenever we have any transcript
      const availableText = (payload.transcript || liveTranscriptRef.current || "").trim();
      if (availableText.length >= 2) {
        const localParsed = parseItalianBookingLocally(
          availableText,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam
        );
        applyParsedBookingToReview(
          localParsed,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam,
          availableText
        );
        return;
      }

      throw new Error(
        data?.error ||
          "Non sono riuscito a sentire l'audio chiaramente. Riprova parlando vicino al microfono oppure scrivi la frase qui sotto."
      );
    } catch (err: any) {
      // Final safety net: if we have a spoken transcript, NEVER block the user — open the Review modal via Local Smart Parser!
      const availableText = (payload.transcript || liveTranscriptRef.current || "").trim();
      if (availableText.length >= 2) {
        const localParsed = parseItalianBookingLocally(
          availableText,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam
        );
        applyParsedBookingToReview(
          localParsed,
          activePreselectedSalonId,
          salonCustomers,
          salonServices,
          salonTeam,
          availableText
        );
        return;
      }

      console.error("Voice booking parse error:", err);
      setMicError(err?.message || "Errore durante l'analisi vocale. Riprova.");
      setStep("record");
    }
  };

  // Start recording with automatic MediaRecorder fallback:
  // 1) Inside native iOS/Android apps (WKWebView / Capacitor), use getUserMedia + MediaRecorder directly
  //    so iOS triggers the native microphone permission alert instead of blocking webkitSpeechRecognition with service-not-allowed.
  // 2) On Web browsers, try Native SpeechRecognition first and automatically fall back to MediaRecorder if SpeechRecognition is blocked.
  const startMediaRecorderEngine = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicError(
        "Il dispositivo non supporta la registrazione vocale diretta. Usa il campo di testo qui sotto."
      );
      setShowTextInput(true);
      return;
    }

    try {
      const stream = await acquireOrReuseWarmMicStream();

      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (timerIntervalRef.current) {
          window.clearInterval(timerIntervalRef.current);
          timerIntervalRef.current = null;
        }
        muteWarmMicStream();
        setIsRecording(false);

        const finalMime = recorder.mimeType || mimeType || "audio/mp4";
        const audioBlob = new Blob(audioChunksRef.current, { type: finalMime });
        audioChunksRef.current = [];

        if (audioBlob.size < 400) {
          setMicError("Registrazione troppo breve. Tocca il microfono, parla chiaramente e poi premi Stop.");
          setStep("record");
          return;
        }

        try {
          const base64 = await blobToBase64(audioBlob);
          await parseBookingPayload({
            audioBase64: base64,
            audioMimeType: finalMime,
          });
        } catch (readErr: any) {
          setMicError(readErr?.message || "Errore lettura registrazione audio.");
          setStep("record");
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);

      timerIntervalRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORDING_SECONDS) {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
              mediaRecorderRef.current.stop();
            }
            return MAX_RECORDING_SECONDS;
          }
          return next;
        });
      }, 1000);
    } catch (err: any) {
      const isDenied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
      setMicError(
        isDenied
          ? "Permesso microfono negato. Abilitalo nelle Impostazioni del dispositivo oppure scrivi nel box qui sotto."
          : "Impossibile accedere al microfono. Puoi comunque scrivere o dettare il comando nel box qui sotto."
      );
      setShowTextInput(true);
    }
  };

  const handleStartRecording = async () => {
    setMicError("");
    setLiveBrowserTranscript("");
    liveTranscriptRef.current = "";

    const isCapacitorNative =
      typeof window !== "undefined" &&
      (window.location.protocol === "capacitor:" ||
        window.location.protocol === "ionic:" ||
        Boolean((window as any).Capacitor?.isNativePlatform?.()));

    // Inside native iOS / Android WebView, webkitSpeechRecognition fails with service-not-allowed;
    // go straight to getUserMedia + MediaRecorder which prompts the native OS microphone permission.
    if (isCapacitorNative) {
      await startMediaRecorderEngine();
      return;
    }

    const SpeechRec =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    // ENGINE 1: Native Browser SpeechRecognition (Primary on desktop/web browsers when available)
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = "it-IT";
        rec.continuous = true;
        rec.interimResults = true;

        let finalizedByStop = false;

        rec.onresult = (event: any) => {
          let built = "";
          for (let i = 0; i < event.results.length; i++) {
            built += event.results[i][0].transcript + " ";
          }
          const clean = built.trim();
          if (clean) {
            liveTranscriptRef.current = clean;
            setLiveBrowserTranscript(clean);
          }
        };

        rec.onerror = (ev: any) => {
          const errCode = String(ev?.error || "");
          if (errCode === "not-allowed" || errCode === "service-not-allowed") {
            finalizedByStop = true;
            if (timerIntervalRef.current) {
              window.clearInterval(timerIntervalRef.current);
              timerIntervalRef.current = null;
            }
            speechRecognitionRef.current = null;
            setIsRecording(false);
            // Automatically fall back to getUserMedia + MediaRecorder (e.g. if Web Speech API service is restricted)
            void startMediaRecorderEngine();
          }
        };

        rec.onend = async () => {
          if (finalizedByStop) return;
          finalizedByStop = true;
          if (timerIntervalRef.current) {
            window.clearInterval(timerIntervalRef.current);
            timerIntervalRef.current = null;
          }
          speechRecognitionRef.current = null;
          setIsRecording(false);

          const capturedText = liveTranscriptRef.current.trim();
          if (capturedText.length >= 2) {
            await parseBookingPayload({ transcript: capturedText });
          } else {
            setMicError(
              "Non ho rilevato parole. Tocca il microfono, parla per 2-3 secondi e poi tocca il pulsante rosso (oppure scrivi nel box qui sotto)."
            );
            setShowTextInput(true);
            setStep("record");
          }
        };

        speechRecognitionRef.current = rec;
        rec.start();
        setIsRecording(true);
        setRecordingSeconds(0);

        timerIntervalRef.current = window.setInterval(() => {
          setRecordingSeconds((prev) => {
            const next = prev + 1;
            if (next >= MAX_RECORDING_SECONDS) {
              if (speechRecognitionRef.current) {
                try {
                  speechRecognitionRef.current.stop();
                } catch {
                  // ignore
                }
              }
              return MAX_RECORDING_SECONDS;
            }
            return next;
          });
        }, 1000);
        return;
      } catch {
        // If SpeechRecognition fails to initialize, fall through to MediaRecorder below
      }
    }

    // ENGINE 2: Warm-Stream MediaRecorder fallback
    await startMediaRecorderEngine();
  };

  const handleStopRecording = () => {
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // ignore
      }
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  };

  const handleAnalyzeManualText = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualTextCommand.trim();
    if (cleaned.length < 3) {
      setMicError("Scrivi o detta almeno qualche parola (es. 'Marco Rossi domani alle 16 taglio').");
      return;
    }
    await parseBookingPayload({ transcript: cleaned });
  };

  const toggleService = (sId: string) => {
    setSelectedServiceIds((prev) =>
      prev.includes(sId) ? prev.filter((id) => id !== sId) : [...prev, sId]
    );
  };

  const toggleStaff = (name: string) => {
    if (name === "Qualsiasi") {
      setSelectedStaffNames([]);
      return;
    }
    setSelectedStaffNames((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  // Confirm & Save Appointment (allows same staff at same time if user chooses so)
  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !ownerId) return;

    if (!salonId) {
      setFormError("Seleziona una sede operativa.");
      return;
    }
    if (createNewCustomerMode) {
      if (newCustomerName.trim().length < 2) {
        setFormError("Inserisci il nome del nuovo cliente (almeno 2 caratteri).");
        return;
      }
    } else if (!customerId) {
      setFormError("Seleziona un cliente dalla rubrica oppure attiva '+ Nuovo cliente al volo'.");
      return;
    }
    if (selectedServiceIds.length === 0) {
      setFormError("Seleziona almeno un servizio di listino.");
      return;
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFormError("Scegli una data valida.");
      return;
    }
    if (!time || !/^\d{2}:\d{2}$/.test(time)) {
      setFormError("Seleziona un orario valido.");
      return;
    }

    if (selectedSalonObj?.hours) {
      const check = isDayAndTimePossible(date, time, selectedSalonObj.hours);
      if (!check.possible) {
        setFormError(check.reason || "Orario fuori fascia operativa della sede.");
        return;
      }
    }

    setSaving(true);
    setFormError("");

    try {
      let resolvedCustomerId = customerId;
      let resolvedCustomerName = "";

      if (createNewCustomerMode) {
        const cleanName = newCustomerName.trim().slice(0, 128);
        const cleanPhone = newCustomerPhone.trim().slice(0, 32);
        const newCustRef = await addDoc(collection(db, "customers"), {
          name: cleanName,
          phone: cleanPhone,
          email: "",
          salonId,
          notes: "",
          ownerId,
          createdAt: new Date().toISOString(),
        });
        resolvedCustomerId = newCustRef.id;
        resolvedCustomerName = cleanName;
      } else {
        const chosenCustomer = customers.find((c) => c.id === customerId);
        if (!chosenCustomer) {
          setFormError("Cliente selezionato non trovato. Scegline un altro.");
          setSaving(false);
          return;
        }
        resolvedCustomerId = chosenCustomer.id;
        resolvedCustomerName = chosenCustomer.name;
      }

      const chosenServices = selectedServiceIds
        .map((id) => services.find((s) => s.id === id))
        .filter(Boolean);

      if (chosenServices.length === 0) {
        setFormError("Seleziona almeno un servizio valido.");
        setSaving(false);
        return;
      }

      let serviceNameJoined = chosenServices.map((s) => s!.name).join(", ");
      if (serviceNameJoined.length > 128) {
        serviceNameJoined = serviceNameJoined.substring(0, 125) + "...";
      }

      const serviceIdJoined = selectedServiceIds.join(",");
      const staffKey = selectedStaffNames.length > 0 ? selectedStaffNames.join(", ") : "Qualsiasi";

      const bookingPayload = {
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        serviceId: serviceIdJoined,
        serviceName: serviceNameJoined,
        salonId,
        staffName: staffKey,
        date,
        time,
        duration: priceSummary.totalDuration,
        price: priceSummary.total,
        ownerId,
      };

      const bookingSchema = z.object({
        customerId: z.string().min(1),
        customerName: z.string().min(1),
        serviceId: z.string().min(1),
        serviceName: z.string().min(1),
        salonId: z.string().min(1),
        staffName: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        duration: z.number().int().positive(),
        price: z.number().nonnegative(),
        ownerId: z.string().min(1),
      });

      const validation = bookingSchema.safeParse(bookingPayload);
      if (!validation.success) {
        setFormError("Controlla i campi evidenziati prima di confermare.");
        setSaving(false);
        return;
      }

      const newAppRef = doc(collection(db, "appointments"));
      const sanitizedStaffKey = staffKey.replace(/[^a-zA-Z0-9]/g, "_");
      const slotId = `${salonId}_${date}_${time}_${sanitizedStaffKey}_${newAppRef.id}`;
      const slotRef = doc(db, "reserved_slots", slotId);

      // Write appointment + update slot reference without blocking parallel appointments on the same staff member
      await Promise.race([
        Promise.all([
          setDoc(slotRef, {
            booked: true,
            appointmentId: newAppRef.id,
            salonId,
            date,
            time,
            staffName: staffKey,
            ownerId,
            createdAt: new Date().toISOString(),
          }),
          setDoc(newAppRef, {
            ...bookingPayload,
            status: "confirmed",
            createdAt: new Date().toISOString(),
          }),
        ]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);

      showSuccess(
        `Prenotazione confermata per ${resolvedCustomerName} (${time})!`,
        "Prenotazione Vocale"
      );
      onClose();
    } catch (err: any) {
      console.error("Voice booking save error:", err);
      handleFirestoreError(err, OperationType.CREATE, "appointments");
      setFormError("Errore durante il salvataggio dell'appuntamento. Riprova.");
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || typeof document === "undefined") return null;

  const formattedTimer = `0:${String(recordingSeconds).padStart(2, "0")}`;

  // Coherence checklist statuses for the Review screen
  const customerCoherence = (() => {
    if (createNewCustomerMode) {
      return {
        tone: "warning" as const,
        label: `Nuovo cliente da creare in ${selectedSalonObj?.name || "sede"}: "${newCustomerName || "Nome da inserire"}"`,
      };
    }
    const found = allSalonCustomers.find((c) => c.id === customerId);
    if (!found) {
      return {
        tone: "error" as const,
        label: "Cliente non selezionato: scegli un cliente o creane uno nuovo",
      };
    }
    if (customerCandidateIds.length > 1) {
      return {
        tone: "warning" as const,
        label: `Trovati ${customerCandidateIds.length} clienti omonimi in questa sede: verifica che "${found.name}" sia quello giusto`,
      };
    }
    return {
      tone: "ok" as const,
      label: `Cliente verificato in anagrafica: ${found.name}${found.phone ? ` (${found.phone})` : ""}`,
    };
  })();

  const serviceCoherence = (() => {
    if (selectedServiceIds.length === 0) {
      return {
        tone: "error" as const,
        label:
          spokenServicesList.length > 0
            ? `Servizio "${spokenServicesList.join(", ")}" non presente nel listino di ${selectedSalonObj?.name || "questa sede"}: tocca il servizio corretto qui sotto`
            : "Nessun servizio selezionato: scegli almeno un trattamento dal listino",
      };
    }
    const chosenNames = selectedServiceIds
      .map((id) => filteredServices.find((s) => s.id === id)?.name)
      .filter(Boolean)
      .join(", ");

    // Check if any unmatched spoken service is still NOT covered by the currently selected services
    const stillUnmatched = unmatchedServicesList.filter((unm) => {
      const normUnm = normalizeText(unm);
      return !selectedServiceIds.some((id) => {
        const srv = filteredServices.find((s) => s.id === id);
        return srv && normalizeText(srv.name).includes(normUnm);
      });
    });

    if (stillUnmatched.length > 0) {
      return {
        tone: "warning" as const,
        label: `Abbinato "${chosenNames}", ma il servizio "${stillUnmatched.join(", ")}" detto nel vocale non esiste nel listino di ${selectedSalonObj?.name || "questa sede"}`,
      };
    }
    return {
      tone: "ok" as const,
      label: `Servizio verificato nel listino sede: ${chosenNames}`,
    };
  })();

  const staffCoherence = (() => {
    const salonName = selectedSalonObj?.name || "questa sede";
    const availableStaffNames = filteredTeam.map((t) => t.name).join(", ");

    // Check if any spoken staff name could not be matched to a staff member in this salon
    const unmatchedSpokenStaff = spokenStaffList.filter((spoken) => {
      const normSpoken = normalizeText(spoken);
      return !filteredTeam.some((member) => {
        const normMember = normalizeText(member.name);
        const firstName = normMember.split(/\s+/)[0];
        return (
          normMember === normSpoken ||
          normMember.includes(normSpoken) ||
          normSpoken.includes(firstName)
        );
      });
    });

    if (unmatchedSpokenStaff.length > 0 && selectedStaffNames.length === 0) {
      // Check if that staff member exists in ANOTHER salon of the owner
      const inOtherSalon = team.find((member) =>
        unmatchedSpokenStaff.some((sp) => {
          const normSp = normalizeText(sp);
          const normM = normalizeText(member.name);
          return normM.includes(normSp) || normSp.includes(normM.split(/\s+/)[0]);
        })
      );
      if (inOtherSalon) {
        const otherSalonsNames = salons
          .filter((s) => inOtherSalon.salonIds?.includes(s.id))
          .map((s) => s.name)
          .join(", ");
        return {
          tone: "warning" as const,
          label: `Collaboratore "${unmatchedSpokenStaff.join(", ")}" lavora in un'altra sede (${otherSalonsNames || "non abilitato qui"}), non in ${salonName}. Scegli tra: ${availableStaffNames || "Qualsiasi"}`,
        };
      }
      return {
        tone: "warning" as const,
        label: `Collaboratore "${unmatchedSpokenStaff.join(", ")}" non esiste nella sede ${salonName}${availableStaffNames ? ` (collaboratori presenti: ${availableStaffNames})` : ""}`,
      };
    }

    if (selectedStaffNames.length === 0) {
      return {
        tone: "warning" as const,
        label: `Nessun collaboratore specificato: impostato su "Qualsiasi disponibile"${availableStaffNames ? ` (tocca ${availableStaffNames} se vuoi assegnarlo)` : ""}`,
      };
    }

    if (staffBusyConflicts.length > 0) {
      const c = staffBusyConflicts[0];
      return {
        tone: "warning" as const,
        label: `${c.staffName} ha già un appuntamento alle ${c.time} (${c.customerName}) — puoi comunque confermarlo in contemporanea o cambiarlo`,
      };
    }

    if (unmatchedSpokenStaff.length > 0) {
      return {
        tone: "warning" as const,
        label: `Assegnato a ${selectedStaffNames.join(", ")} (nota: "${unmatchedSpokenStaff.join(", ")}" non è presente in ${salonName})`,
      };
    }

    return {
      tone: "ok" as const,
      label: `Collaboratore verificato in ${salonName} e libero alle ${time}: ${selectedStaffNames.join(", ")}`,
    };
  })();

  const timeCoherence = (() => {
    if (!hoursCheck.possible) {
      return {
        tone: "error" as const,
        label: hoursCheck.reason || "Orario o giorno fuori apertura della sede",
      };
    }
    if (!timeWasSpoken) {
      return {
        tone: "warning" as const,
        label: `Orario non pronunciato nel vocale: impostato alle ${time}, verificalo`,
      };
    }
    return {
      tone: "ok" as const,
      label: `Giorno e orario coerenti con l'apertura sede (${formatReadableItalianDate(date)} ore ${time})`,
    };
  })();

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-fadeIn"
      onClick={() => {
        if (!isRecording && !saving) onClose();
      }}
    >
      <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs" />

      <div
        className="relative bg-white border border-slate-200/80 w-full max-w-xl rounded-3xl shadow-2xl z-10 overflow-hidden flex flex-col max-h-[92dvh] my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-[#eef2ff]/70 to-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#1a3a8f] text-white flex items-center justify-center shadow-xs shrink-0">
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-[#1a2035] tracking-tight truncate">
                {step === "review" ? "Verifica e Conferma Prenotazione" : "Prenotazione Vocale AI"}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {step === "review"
                  ? `Sede: ${selectedSalonObj?.name || "Selezionata"} · Controllo coerenza completato`
                  : userRole === "receptionist"
                  ? `Receptionist · Sede operativa: ${selectedSalonObj?.name || ""}`
                  : "Scegli la sede, tocca il microfono e parla"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopMediaResources(true);
              onClose();
            }}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition cursor-pointer shrink-0"
            aria-label="Chiudi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Plan Gate if Free */}
          {!canUseVoice ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5 max-w-sm mx-auto">
                <h4 className="text-base font-bold text-[#1a2035]">
                  Prenotazione Vocale AI inclusa da Pro
                </h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Prenota con la voce mentre lavori: l&apos;AI riconosce cliente, servizio, operatore, data e ora e verifica la coerenza in 2 secondi.
                </p>
              </div>
              {isNativeApp ? (
                <p className="text-xs text-slate-500 font-medium bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 max-w-xs mx-auto">
                  Funzionalità inclusa nei profili Pro ed Elite AI del tuo account cloud.
                </p>
              ) : (
                userRole === "owner" &&
                onNavigateToPlans && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToPlans();
                    }}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold uppercase tracking-wider shadow-sm cursor-pointer transition"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Scopri Pro ed Elite AI</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )
              )}
            </div>
          ) : step === "record" ? (
            /* STEP 1: SALON CONTEXT + VOICE RECORDING */
            <div className="space-y-4 py-1">
              {typeof navigator !== "undefined" && !navigator.onLine && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                  <WifiOff className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>Sei offline: la trascrizione vocale AI richiede una connessione internet.</span>
                </div>
              )}

              {/* STEP 1A: Role-based Salon Pre-Selection BEFORE recording */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-[#1a3a8f]" />
                    {isReceptionistSingleSalonLocked
                      ? "Sede Assegnata (Receptionist)"
                      : salons.length > 1
                      ? "1. Seleziona la Sede dell'appuntamento"
                      : "Sede Operativa"}
                  </span>
                  {selectedSalonObj?.hours && (
                    <span className="text-[10px] font-semibold text-slate-400 truncate">
                      {selectedSalonObj.hours}
                    </span>
                  )}
                </div>

                {isReceptionistSingleSalonLocked || salons.length <= 1 ? (
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200/80">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="text-xs font-bold text-[#1a2035] truncate">
                        {selectedSalonObj?.name || "Sede Principale"}
                      </span>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#eef2ff] text-[#1a3a8f]">
                      Attiva
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {salons.map((s) => {
                      const active = s.id === salonId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={isRecording}
                          onClick={() => setSalonId(s.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border ${
                            active
                              ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs"
                              : "bg-white text-slate-700 border-slate-200 hover:border-[#1a3a8f]/40"
                          }`}
                        >
                          {active && <Check className="w-3 h-3 shrink-0" />}
                          <span>{s.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {micError && (
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{micError}</span>
                </div>
              )}

              {/* Big Interactive Mic Area (Premi e Parla -> invio istantaneo allo Stop) */}
              <div className="flex flex-col items-center justify-center py-3 space-y-3.5">
                <div className="relative flex items-center justify-center">
                  {isRecording && (
                    <>
                      <span className="absolute w-32 h-32 rounded-full bg-rose-500/20 animate-ping" />
                      <span className="absolute w-28 h-28 rounded-full bg-rose-500/15 animate-pulse" />
                    </>
                  )}
                  <button
                    type="button"
                    onClick={isRecording ? handleStopRecording : handleStartRecording}
                    className={`relative z-10 w-24 h-24 rounded-full flex items-center justify-center shadow-xl transition-all active:scale-95 cursor-pointer ${
                      isRecording
                        ? "bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/30"
                        : "bg-gradient-to-br from-[#1a3a8f] to-indigo-600 hover:from-[#152f73] hover:to-indigo-700 text-white shadow-blue-900/25"
                    }`}
                    aria-label={isRecording ? "Ferma registrazione e analizza" : "Avvia registrazione vocale"}
                  >
                    {isRecording ? (
                      <Square className="w-8 h-8 fill-current" />
                    ) : (
                      <Mic className="w-10 h-10" />
                    )}
                  </button>
                </div>

                <div className="text-center space-y-1 max-w-md">
                  {isRecording ? (
                    <>
                      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold font-mono">
                        <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse" />
                        <span>In ascolto per {selectedSalonObj?.name}... {formattedTimer}</span>
                      </div>
                      {liveBrowserTranscript && (
                        <p className="text-xs font-semibold text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/15 rounded-xl px-3 py-1.5 mt-1.5 italic">
                          “{liveBrowserTranscript}”
                        </p>
                      )}
                      <p className="text-xs text-slate-500 pt-1">
                        Appena hai finito di parlare, <strong>tocca il pulsante rosso</strong> per aprire subito il riepilogo.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-bold text-[#1a2035]">
                        {salons.length > 1 && !isReceptionistSingleSalonLocked
                          ? `2. Tocca il microfono e parla per "${selectedSalonObj?.name || ""}"`
                          : "Tocca il microfono e detta l'appuntamento"}
                      </p>
                      <p className="text-xs text-slate-500">
                        Dì cliente, giorno, ora, servizio (anche informale, es. "taglio", "tinta", "barba") e collaboratore.
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Practical Spoken Examples */}
              <div className="bg-slate-50 border border-slate-200/70 rounded-2xl p-3 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Esempi rapidi (non serve dire il nome esatto del servizio)
                </p>
                <div className="space-y-1 text-xs text-slate-600">
                  <p className="italic">
                    “<strong>Marco Rossi</strong> <strong>domani alle 16:30</strong> <strong>taglio e barba</strong> con <strong>Luca</strong>”
                  </p>
                  <p className="italic">
                    “<strong>Giulia Bianchi</strong> <strong>venerdì alle 10 e mezza</strong> <strong>tinta e piega</strong>”
                  </p>
                </div>
              </div>

              {/* Keyboard / Dictation Fallback Toggle */}
              <div className="border-t border-slate-100 pt-2.5 space-y-2">
                {!showTextInput ? (
                  <button
                    type="button"
                    onClick={() => setShowTextInput(true)}
                    className="w-full py-1.5 text-xs font-semibold text-slate-500 hover:text-[#1a3a8f] flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    <span>Oppure scrivi / detta con la tastiera</span>
                  </button>
                ) : (
                  <form onSubmit={handleAnalyzeManualText} className="space-y-2 animate-fadeIn">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={manualTextCommand}
                        onChange={(e) => setManualTextCommand(e.target.value)}
                        placeholder={`Es. Marco Rossi domani alle 15:30 taglio e barba`}
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-medium text-slate-800 outline-none focus:border-[#1a3a8f] focus:bg-white"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Verifica</span>
                      </button>
                    </div>
                  </form>
                )}

                {micPermissionState === "denied" && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 text-center font-medium">
                    Microfono bloccato dal dispositivo: riabilitalo nelle impostazioni del browser o dell&apos;app per dettare a voce.
                  </p>
                )}

                <p className="text-[10px] text-slate-400 text-center leading-relaxed">
                  L&apos;audio o il testo dettato viene elaborato temporaneamente tramite Google Gemini AI solo per compilare l&apos;appuntamento.
                </p>
              </div>
            </div>
          ) : step === "analyzing" ? (
            /* STEP 2: AI ANALYZING & COHERENCE CHECK */
            <div className="py-12 flex flex-col items-center justify-center gap-4 text-center">
              <div className="w-16 h-16 rounded-3xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex items-center justify-center text-[#1a3a8f]">
                <Loader2 className="w-8 h-8 animate-spin" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#1a2035]">
                  Controllo coerenza su {selectedSalonObj?.name || "sede"}...
                </p>
                <p className="text-xs text-slate-500">
                  Verifica cliente, servizi, disponibilità collaboratore e orari di apertura.
                </p>
              </div>
            </div>
          ) : (
            /* STEP 3: EDITABLE REVIEW SUMMARY MODAL WITH COHERENCE CHECKLIST */
            <form id="voice-booking-review-form" onSubmit={handleConfirmBooking} className="space-y-3.5">
              {/* What AI Heard Banner + Re-record */}
              <div className="bg-[#eef2ff]/70 border border-[#1a3a8f]/15 rounded-2xl p-3 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#1a3a8f] flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    Frase rilevata
                  </span>
                  <p className="text-xs font-semibold text-slate-800 italic leading-relaxed">
                    “{transcript || "Comando analizzato"}”
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFormError("");
                    setStep("record");
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Rifallo</span>
                </button>
              </div>

              {/* COHERENCE CHECKLIST (Controllo Automatico Cliente / Servizi / Collaboratore / Orario) */}
              <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  <span>Controllo Coerenza ({selectedSalonObj?.name})</span>
                </div>
                <div className="space-y-1 text-[11px]">
                  {[customerCoherence, serviceCoherence, staffCoherence, timeCoherence].map(
                    (item, idx) => (
                      <div
                        key={idx}
                        className={`flex items-start gap-2 px-2.5 py-1.5 rounded-xl border ${
                          item.tone === "ok"
                            ? "bg-emerald-50/70 border-emerald-200/80 text-emerald-900"
                            : item.tone === "warning"
                            ? "bg-amber-50/80 border-amber-200/90 text-amber-900"
                            : "bg-rose-50 border-rose-200 text-rose-800 font-semibold"
                        }`}
                      >
                        {item.tone === "ok" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : item.tone === "warning" ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <span className="leading-snug">{item.label}</span>
                      </div>
                    )
                  )}
                </div>
              </div>

              {formError && (
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Editable Salon (locked if Receptionist has 1 salon) + Date/Time */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                    <Store className="w-3 h-3" />
                    Sede *
                  </label>
                  <select
                    required
                    disabled={isReceptionistSingleSalonLocked || salons.length <= 1}
                    value={salonId}
                    onChange={(e) => {
                      const nextSalon = e.target.value;
                      setSalonId(nextSalon);
                      setFormError("");
                      const nextCusts = customers.filter((c) => c.salonId === nextSalon);
                      if (!createNewCustomerMode && !nextCusts.some((c) => c.id === customerId)) {
                        setCustomerId(nextCusts[0]?.id || "");
                      }
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 outline-none focus:border-[#1a3a8f] focus:bg-white disabled:opacity-75"
                  >
                    {salons.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    Data *
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setFormError("");
                    }}
                    className={`w-full rounded-xl px-3 py-2 text-base sm:text-xs font-semibold outline-none transition ${
                      !hoursCheck.possible
                        ? "bg-rose-50 border-2 border-rose-400 text-rose-900 focus:border-rose-600"
                        : "bg-slate-50 border border-slate-200 text-slate-800 focus:border-[#1a3a8f] focus:bg-white"
                    }`}
                  />
                </div>

                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Orario *
                  </label>
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => {
                      setTime(e.target.value);
                      setTimeWasSpoken(true);
                      setFormError("");
                    }}
                    className={`w-full rounded-xl px-3 py-2 text-base sm:text-xs font-semibold outline-none transition ${
                      !hoursCheck.possible
                        ? "bg-rose-50 border-2 border-rose-400 text-rose-900 focus:border-rose-600"
                        : "bg-slate-50 border border-slate-200 text-slate-800 focus:border-[#1a3a8f] focus:bg-white"
                    }`}
                  />
                </div>
              </div>

              {!hoursCheck.possible && (
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="uppercase tracking-wider text-[10px] text-rose-700 block">
                      Negozio Chiuso / Orario Non Valido ({formatReadableItalianDate(date)})
                    </span>
                    <span>
                      {hoursCheck.reason || "La sede selezionata è chiusa in questa data o fascia oraria. Modifica la data o l'orario per confermare."}
                    </span>
                  </div>
                </div>
              )}

              {/* Editable Customer Block (with 1-tap homonym pills if multiple matches exist) */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <UserIcon className="w-3.5 h-3.5 text-[#1a3a8f]" />
                    Cliente *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateNewCustomerMode((v) => {
                        const next = !v;
                        if (next && !newCustomerName && spokenCustomerName) {
                          setNewCustomerName(spokenCustomerName);
                        }
                        return next;
                      });
                      setFormError("");
                    }}
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer transition ${
                      createNewCustomerMode
                        ? "bg-slate-200 text-slate-700 hover:bg-slate-300"
                        : "bg-indigo-50 text-[#1a3a8f] hover:bg-indigo-100 border border-[#1a3a8f]/15"
                    }`}
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>
                      {createNewCustomerMode ? "Scegli da rubrica" : "+ Nuovo cliente al volo"}
                    </span>
                  </button>
                </div>

                {/* Quick 1-tap disambiguation pills when multiple homonyms exist in the salon */}
                {!createNewCustomerMode && customerCandidateIds.length > 1 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold text-amber-800">
                      Più clienti trovati con questo nome, tocca quello giusto:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {customerCandidateIds.map((cId) => {
                        const cObj = allSalonCustomers.find((c) => c.id === cId);
                        if (!cObj) return null;
                        const active = customerId === cObj.id;
                        return (
                          <button
                            key={cObj.id}
                            type="button"
                            onClick={() => setCustomerId(cObj.id)}
                            className={`px-2.5 py-1 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer border transition ${
                              active
                                ? "bg-[#1a3a8f] text-white border-[#1a3a8f]"
                                : "bg-white text-slate-700 border-amber-300 hover:border-[#1a3a8f]"
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            <span>{cObj.name}</span>
                            {cObj.phone && (
                              <span className={`text-[10px] ${active ? "text-blue-200" : "text-slate-400"}`}>
                                ({cObj.phone})
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {createNewCustomerMode ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={newCustomerName}
                      onChange={(e) => setNewCustomerName(e.target.value)}
                      placeholder="Nome e Cognome *"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 outline-none focus:border-[#1a3a8f]"
                    />
                    <input
                      type="tel"
                      value={newCustomerPhone}
                      onChange={(e) => setNewCustomerPhone(e.target.value)}
                      placeholder="Cellulare (opzionale)"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 outline-none focus:border-[#1a3a8f]"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    {allSalonCustomers.length > 6 && (
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Cerca cliente per nome o telefono..."
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-base sm:text-xs text-slate-700 outline-none focus:border-[#1a3a8f]"
                      />
                    )}
                    <select
                      required
                      value={customerId}
                      onChange={(e) => setCustomerId(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold text-slate-800 outline-none focus:border-[#1a3a8f]"
                    >
                      {filteredCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone ? `(${c.phone})` : ""}
                        </option>
                      ))}
                      {filteredCustomers.length === 0 && (
                        <option value="">Nessun cliente trovato — usa "+ Nuovo cliente al volo"</option>
                      )}
                    </select>
                  </div>
                )}
              </div>

              {/* Editable Services Multi-Select Pills (with semantic candidates highlighted first) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Scissors className="w-3 h-3" />
                    Servizi / Trattamenti * ({selectedServiceIds.length} selezionati)
                  </label>
                  {spokenServicesList.length > 0 && (
                    <span className="text-[10px] font-semibold text-[#1a3a8f]">
                      Detto a voce: “{spokenServicesList.join(", ")}”
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 bg-slate-50 border border-slate-200/80 rounded-2xl">
                  {filteredServices
                    .slice()
                    .sort((a, b) => {
                      const aSel = selectedServiceIds.includes(a.id) ? 2 : serviceCandidateIds.includes(a.id) ? 1 : 0;
                      const bSel = selectedServiceIds.includes(b.id) ? 2 : serviceCandidateIds.includes(b.id) ? 1 : 0;
                      return bSel - aSel;
                    })
                    .map((srv) => {
                      const isSelected = selectedServiceIds.includes(srv.id);
                      const isSuggestedVariant = !isSelected && serviceCandidateIds.includes(srv.id);
                      return (
                        <button
                          key={srv.id}
                          type="button"
                          onClick={() => toggleService(srv.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer border ${
                            isSelected
                              ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs"
                              : isSuggestedVariant
                              ? "bg-indigo-50/80 text-[#1a3a8f] border-indigo-300 hover:border-[#1a3a8f]"
                              : "bg-white text-slate-700 border-slate-200 hover:border-[#1a3a8f]/40"
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 shrink-0" />}
                          <span>{srv.name}</span>
                          <span className={`text-[10px] ${isSelected ? "text-blue-200" : "text-slate-400"}`}>
                            €{srv.price}
                          </span>
                        </button>
                      );
                    })}
                  {filteredServices.length === 0 && (
                    <span className="text-xs text-slate-400 p-1">Nessun servizio configurato in questa sede.</span>
                  )}
                </div>
              </div>

              {/* Editable Staff Multi-Select Pills (always selectable even if already busy at that time) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Users className="w-3 h-3" />
                    Collaboratore / Operatore (sempre assegnabile anche in contemporanea)
                  </label>
                  {spokenStaffList.length > 0 && (
                    <span className="text-[10px] font-semibold text-[#1a3a8f]">
                      Detto a voce: “{spokenStaffList.join(", ")}”
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleStaff("Qualsiasi")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                      selectedStaffNames.length === 0
                        ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    Qualsiasi disponibile
                  </button>
                  {filteredTeam.map((member) => {
                    const isSelected = selectedStaffNames.includes(member.name);
                    const isBusyAtThisTime = dayAppointments.some((app) => {
                      if (app.time !== time) return false;
                      const names = (app.staffName || "").split(",").map((n) => normalizeText(n));
                      return names.includes(normalizeText(member.name));
                    });
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => toggleStaff(member.name)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer border ${
                          isSelected
                            ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-2xs"
                            : "bg-white text-[#1a2035] border-slate-200 hover:border-[#1a3a8f]/40"
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 shrink-0" />}
                        <span>{member.name}</span>
                        {isBusyAtThisTime && (
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full ${
                              isSelected
                                ? "bg-amber-300 text-slate-950"
                                : "bg-amber-100 text-amber-800"
                            }`}
                            title={`Ha già un appuntamento alle ${time}, ma puoi comunque assegnarlo`}
                          >
                            già alle {time}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Final Compact Summary Card */}
              <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <p className="font-bold text-emerald-950 capitalize">
                    {formatReadableItalianDate(date)} · {time || "--:--"}
                  </p>
                  <p className="text-[11px] text-emerald-800">
                    Sede: <strong>{selectedSalonObj?.name}</strong>
                    {priceSummary.anyCustom && " · Listino VIP applicato"}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                    Totale Stimato
                  </span>
                  <span className="text-lg font-extrabold text-emerald-950 font-mono">
                    €{priceSummary.total.toFixed(2)}
                  </span>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Modal Footer Actions (only on Review step) */}
        {canUseVoice && step === "review" && (
          <div className="px-5 py-3.5 pb-safe border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition"
            >
              Annulla
            </button>
            <button
              type="submit"
              form="voice-booking-review-form"
              disabled={saving || !hoursCheck.possible || selectedServiceIds.length === 0}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#1a3a8f] hover:bg-[#152f73] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Salvataggio...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Conferma e Salva Prenotazione</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
