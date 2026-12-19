import express from "express";
import compression from "compression";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import crypto from "crypto";
import nodemailer from "nodemailer";
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getAppCheck } from "firebase-admin/app-check";
import Stripe from "stripe";
import fs from "fs";
import { createOnlineBookingRouter } from "./server/onlineBookingRoutes";

dotenv.config({ override: true });

// Helper to sanitize environment variables (removes quotes, leading/trailing whitespace, and invisible unicode characters)
const sanitizeEnv = (val?: string | null): string => {
  if (!val) return "";
  return val
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
    .trim()
    .replace(/^['"`]+|['"`]+$/g, "")
    .trim();
};

function parseFirebaseServiceAccount(): Record<string, any> | null {
  const raw = sanitizeEnv(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (!raw) return null;
  try {
    if (raw.startsWith("{")) {
      return JSON.parse(raw);
    }
    const decoded = Buffer.from(raw, "base64").toString("utf8").trim();
    if (decoded.startsWith("{")) {
      return JSON.parse(decoded);
    }
  } catch (err: any) {
    console.warn("[Firebase Admin] Invalid FIREBASE_SERVICE_ACCOUNT secret format:", err?.message || err);
  }
  return null;
}

let adminCredentialsConfigured = false;

// Initialize Firebase Admin SDK using Service Account Secret when available, falling back to projectId
try {
  if (getApps().length === 0) {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, "utf-8")) : {};
    const serviceAccount = parseFirebaseServiceAccount();

    if (serviceAccount && serviceAccount.client_email && serviceAccount.private_key) {
      initializeApp({
        credential: cert(serviceAccount as any),
        projectId: config.projectId || serviceAccount.project_id,
      });
      adminCredentialsConfigured = true;
      console.log("[Firebase Admin] Initialized with full Service Account credentials for projectId:", config.projectId || serviceAccount.project_id);
    } else if (config.projectId) {
      initializeApp({
        projectId: config.projectId,
      });
      console.warn("[Firebase Admin] Initialized with projectId only (FIREBASE_SERVICE_ACCOUNT not set). Server Firestore writes may require Service Account credentials.");
    } else {
      initializeApp();
      console.log("[Firebase Admin] Initialized using default environment credentials");
    }
  }
} catch (e: any) {
  console.warn("Firebase Admin SDK initialization warning:", e.message || e);
}

// Helper function to get Firestore with the correct database ID from firebase-applet-config.json
function getAdminDb() {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (config.firestoreDatabaseId) {
        const apps = getApps();
        if (apps.length > 0) {
          return getFirestore(apps[0], config.firestoreDatabaseId);
        }
        return getFirestore(config.firestoreDatabaseId);
      }
    } catch (err) {
      console.error("Error reading firestoreDatabaseId from config:", err);
    }
  }
  const apps = getApps();
  if (apps.length > 0) {
    return getFirestore(apps[0]);
  }
  return getFirestore();
}

interface AuthenticatedRequest extends express.Request {
  authUser?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
  };
  rawBody?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  const enforceAppCheck = sanitizeEnv(process.env.FIREBASE_APPCHECK_ENFORCE).toLowerCase() === "true";
  const appCheckHeader = String(req.headers["x-firebase-appcheck"] || "").trim();
  if (appCheckHeader || enforceAppCheck) {
    if (!appCheckHeader && enforceAppCheck) {
      return res.status(401).json({ success: false, error: "Verifica di sicurezza App Check mancante." });
    }
    if (appCheckHeader) {
      try {
        await getAppCheck().verifyToken(appCheckHeader);
      } catch (appCheckErr: any) {
        console.warn("[AppCheck Middleware] Invalid App Check token:", appCheckErr?.message || appCheckErr);
        if (enforceAppCheck) {
          return res.status(401).json({ success: false, error: "Token di integrità App Check non valido." });
        }
      }
    }
  }

  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Autenticazione richiesta (Token mancante)." });
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({ success: false, error: "Token di autenticazione vuoto." });
  }
  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified,
    };
    return next();
  } catch (err: any) {
    console.warn("[Auth Middleware] Invalid Firebase ID token:", err?.message || err);
    return res.status(401).json({ success: false, error: "Sessione non valida o scaduta. Ricarica la pagina o effettua di nuovo l'accesso." });
  }
}

async function isAuthorizedTenant(authUid: string, requestedOwnerId: string): Promise<boolean> {
  if (!authUid || !requestedOwnerId) return false;
  if (authUid === requestedOwnerId) return true;
  if (!adminCredentialsConfigured) return false;
  try {
    const db = getAdminDb();
    const userDoc = await db.collection("users").doc(authUid).get();
    if (userDoc.exists && userDoc.data()?.tenant_id === requestedOwnerId) return true;
    const teamDoc = await db.collection("team").doc(authUid).get();
    if (teamDoc.exists && teamDoc.data()?.ownerId === requestedOwnerId) return true;
  } catch (err) {
    console.warn("[Auth Tenant Check] Could not verify team membership:", err);
  }
  return false;
}

const EPHEMERAL_VERIFICATION_SECRET = crypto.randomBytes(32).toString("hex");
function getVerificationSecret(): string {
  return (
    sanitizeEnv(process.env.SESSION_SECRET) ||
    sanitizeEnv(process.env.STRIPE_SECRET_KEY) ||
    EPHEMERAL_VERIFICATION_SECRET
  );
}

function escapeHtmlStr(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getClientIp(req: express.Request): string {
  // With app.set("trust proxy", 1), req.ip is resolved from the rightmost trusted load-balancer hop,
  // preventing attackers from spoofing X-Forwarded-For headers to bypass rate limiters.
  if (req.ip && typeof req.ip === "string" && req.ip.trim()) {
    return req.ip.replace(/^::ffff:/, "").trim();
  }
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    const hops = xff.split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1].replace(/^::ffff:/, "");
    }
  }
  if (Array.isArray(xff) && xff.length > 0) {
    return String(xff[xff.length - 1]).replace(/^::ffff:/, "").trim();
  }
  return (req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
}

const rateLimitStore = new Map<string, number[]>();
function checkRateLimit(bucketKey: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateLimitStore.get(bucketKey) || []).filter((ts) => ts > cutoff);

  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitStore.set(bucketKey, existing);
    return { allowed: false, retryAfterSec };
  }

  existing.push(now);
  rateLimitStore.set(bucketKey, existing);

  // Light periodic pruning to keep memory bounded
  if (rateLimitStore.size > 5000) {
    for (const [k, timestamps] of rateLimitStore.entries()) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] < now - 60 * 60 * 1000) {
        rateLimitStore.delete(k);
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

function isAllowedPublicOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "sforbiciasmart.app" ||
      host === "www.sforbiciasmart.app" ||
      host.endsWith(".sforbiciasmart.app") ||
      host.endsWith(".run.app")
    ) {
      return true;
    }
    if (process.env.NODE_ENV !== "production" && (host === "localhost" || host === "127.0.0.1")) {
      return true;
    }
    const envAppUrl = sanitizeEnv(process.env.APP_URL);
    if (envAppUrl) {
      try {
        if (new URL(envAppUrl).hostname.toLowerCase() === host) return true;
      } catch {
        // ignore invalid APP_URL
      }
    }
    return false;
  } catch {
    return false;
  }
}

function resolvePublicAppUrl(req: express.Request, preferredUrl?: string): string {
  const candidates: string[] = [];
  if (preferredUrl && typeof preferredUrl === "string") candidates.push(preferredUrl.trim());
  const origin = req.get("origin");
  if (origin) candidates.push(origin.trim());
  const referer = req.get("referer");
  if (referer) {
    try {
      candidates.push(new URL(referer).origin);
    } catch {
      // ignore invalid referer
    }
  }
  const envAppUrl = sanitizeEnv(process.env.APP_URL);
  if (envAppUrl) candidates.push(envAppUrl);

  for (const candidate of candidates) {
    if (candidate && isAllowedPublicOrigin(candidate)) {
      try {
        return new URL(candidate).origin.replace(/\/+$/, "");
      } catch {
        // continue
      }
    }
  }

  const forwardedHost = (req.get("x-forwarded-host") || req.get("host") || "").trim();
  if (forwardedHost) {
    const proto = req.get("x-forwarded-proto") || (forwardedHost.includes("localhost") ? "http" : "https");
    const constructed = `${proto}://${forwardedHost}`;
    if (isAllowedPublicOrigin(constructed)) {
      return constructed.replace(/\/+$/, "");
    }
  }

  return "https://sforbiciasmart.app";
}

async function resolveTenantAccess(
  authUid: string,
  authEmail?: string
): Promise<{
  ownerId: string;
  plan: string;
  role: "owner" | "receptionist" | "operator";
  allowedSalonIds: string[] | null;
  resolvedFromDb: boolean;
}> {
  if (!adminCredentialsConfigured) {
    return { ownerId: authUid, plan: "unknown", role: "owner", allowedSalonIds: null, resolvedFromDb: false };
  }

  const db = getAdminDb();
  let ownerId = authUid;
  let role: "owner" | "receptionist" | "operator" = "owner";
  let matchedTeamDoc: FirebaseFirestore.DocumentData | null = null;

  const classifyTeamDoc = (t: FirebaseFirestore.DocumentData): "receptionist" | "operator" => {
    const accType = String(t.accountType || "").trim().toLowerCase();
    const roleStr = String(t.role || "").trim().toLowerCase();
    if (accType === "operator") return "operator";
    if (accType === "receptionist" || roleStr === "receptionist") return "receptionist";
    return "operator";
  };

  const fetchStaffTeamDoc = async (expectedOwnerId?: string): Promise<FirebaseFirestore.DocumentData | null> => {
    const teamUidSnap = await db.collection("team").doc(authUid).get();
    if (teamUidSnap.exists) {
      const td = teamUidSnap.data() || {};
      if (!expectedOwnerId || String(td.ownerId || "") === expectedOwnerId) {
        return td;
      }
    }
    if (authEmail) {
      const teamEmailSnap = await db.collection("team").doc(authEmail.trim().toLowerCase()).get();
      if (teamEmailSnap.exists) {
        const td = teamEmailSnap.data() || {};
        if (!expectedOwnerId || String(td.ownerId || "") === expectedOwnerId) {
          return td;
        }
      }
    }
    return null;
  };

  const userSnap = await db.collection("users").doc(authUid).get();
  if (userSnap.exists) {
    const u = userSnap.data() || {};
    if (u.tenant_id && typeof u.tenant_id === "string") {
      ownerId = u.tenant_id;
    }
    const uRole = String(u.role || "").trim().toLowerCase();
    if (uRole === "operator") {
      role = "operator";
      matchedTeamDoc = await fetchStaffTeamDoc(ownerId);
    } else if (uRole === "receptionist") {
      role = "receptionist";
      matchedTeamDoc = await fetchStaffTeamDoc(ownerId);
    } else if (ownerId !== authUid) {
      matchedTeamDoc = await fetchStaffTeamDoc(ownerId);
      role = matchedTeamDoc ? classifyTeamDoc(matchedTeamDoc) : "operator";
    }
  } else {
    matchedTeamDoc = await fetchStaffTeamDoc();
    if (matchedTeamDoc && matchedTeamDoc.ownerId) {
      ownerId = String(matchedTeamDoc.ownerId);
      if (ownerId !== authUid) role = classifyTeamDoc(matchedTeamDoc);
    }
  }

  let allowedSalonIds: string[] | null = null;
  if (role !== "owner") {
    const rawIds = Array.isArray(matchedTeamDoc?.salonIds) ? matchedTeamDoc!.salonIds : [];
    allowedSalonIds = Array.from(
      new Set(rawIds.map((s: any) => String(s || "").trim()).filter(Boolean))
    );
  }

  const settingsSnap = await db.collection("business_settings").doc(ownerId).get();
  const rawPlan = settingsSnap.exists ? String(settingsSnap.data()?.userPlan || "free") : "free";
  return { ownerId, plan: rawPlan, role, allowedSalonIds, resolvedFromDb: true };
}

function isServerProOrHigher(plan: string): boolean {
  return plan === "pro" || plan === "elite_ai" || plan === "unlimited";
}

function isServerEliteAI(plan: string): boolean {
  return plan === "elite_ai" || plan === "unlimited";
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Trust first reverse-proxy hop (Cloud Run Google Front End) for accurate req.ip resolution
app.set("trust proxy", 1);

// Gzip compression for all JS/CSS/HTML/SVG/JSON responses (~70% network payload reduction)
app.use(compression({ threshold: 1024 }));

// Security headers & strict CORS allowlist (enables Capacitor iOS/Android native containers without wildcard CORS)
const NATIVE_ALLOWED_CORS_ORIGINS = new Set([
  "https://sforbiciasmart.app",
  "https://www.sforbiciasmart.app",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost",
  "http://localhost:3000",
]);

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), payment=(self), usb=()");
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  }

  const origin = req.headers.origin;
  if (origin && (NATIVE_ALLOWED_CORS_ORIGINS.has(origin) || isAllowedPublicOrigin(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Requested-With, X-Firebase-AppCheck");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  return next();
});

app.use(express.json({
  limit: "15mb",
  verify: (req: any, res, buf) => {
    req.rawBody = buf.toString();
  }
}));

// ==========================================
// NATIVE iOS / ANDROID OAUTH BRIDGE SESSIONS & SERVER-SIDE REGISTRATION GUARD
// ==========================================
interface NativeOAuthSessionRecord {
  status: "pending" | "completed" | "cancelled" | "unregistered";
  provider?: "apple" | "google";
  userJson?: Record<string, any> | null;
  credentialJson?: Record<string, any> | null;
  displayNameHint?: string;
  emailHint?: string;
  isNewUser?: boolean;
  authorizationCode?: string;
  errorMessage?: string;
  createdAt: number;
}

const nativeOAuthSessions = new Map<string, NativeOAuthSessionRecord>();
const NATIVE_OAUTH_SESSION_TTL_MS = 5 * 60 * 1000;
const NATIVE_OAUTH_TERMINAL_RETAIN_MS = 30 * 1000;
const MAX_NATIVE_OAUTH_SESSIONS = 1000;
const NATIVE_OAUTH_COLLECTION = "native_oauth_sessions";

function pruneNativeOAuthSessions() {
  const now = Date.now();
  for (const [key, val] of nativeOAuthSessions.entries()) {
    if (now - val.createdAt > NATIVE_OAUTH_SESSION_TTL_MS) {
      nativeOAuthSessions.delete(key);
    }
  }
  while (nativeOAuthSessions.size >= MAX_NATIVE_OAUTH_SESSIONS) {
    const oldestKey = nativeOAuthSessions.keys().next().value;
    if (!oldestKey) break;
    nativeOAuthSessions.delete(oldestKey);
  }
}

function isValidNativeOAuthSessionId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(id);
}

async function saveNativeOAuthSession(
  sessionId: string,
  record: NativeOAuthSessionRecord
): Promise<void> {
  pruneNativeOAuthSessions();
  nativeOAuthSessions.set(sessionId, record);
  try {
    const db = getAdminDb();
    const cleanDoc: Record<string, any> = {
      expiresAt: record.createdAt + NATIVE_OAUTH_SESSION_TTL_MS,
    };
    for (const [k, v] of Object.entries(record)) {
      if (v !== undefined) {
        cleanDoc[k] = v;
      }
    }
    await db.collection(NATIVE_OAUTH_COLLECTION).doc(sessionId).set(cleanDoc);
  } catch (err: any) {
    console.warn("[NativeOAuth] Firestore session write fallback to RAM:", err?.message || err);
  }
}

async function getNativeOAuthSession(
  sessionId: string
): Promise<NativeOAuthSessionRecord | null> {
  pruneNativeOAuthSessions();
  const cached = nativeOAuthSessions.get(sessionId);
  if (cached && Date.now() - cached.createdAt <= NATIVE_OAUTH_SESSION_TTL_MS) {
    return cached;
  }
  try {
    const db = getAdminDb();
    const snap = await db.collection(NATIVE_OAUTH_COLLECTION).doc(sessionId).get();
    if (!snap.exists) return null;
    const data = snap.data() as (NativeOAuthSessionRecord & { expiresAt?: number }) | undefined;
    if (!data || typeof data.createdAt !== "number") return null;
    if (Date.now() - data.createdAt > NATIVE_OAUTH_SESSION_TTL_MS) {
      db.collection(NATIVE_OAUTH_COLLECTION).doc(sessionId).delete().catch(() => {});
      return null;
    }
    return data;
  } catch (err: any) {
    console.warn("[NativeOAuth] Firestore session read fallback to RAM:", err?.message || err);
    return null;
  }
}

async function deleteNativeOAuthSession(sessionId: string): Promise<void> {
  nativeOAuthSessions.delete(sessionId);
  try {
    const db = getAdminDb();
    await db.collection(NATIVE_OAUTH_COLLECTION).doc(sessionId).delete();
  } catch {
    // Non-blocking cleanup
  }
}

/**
 * Authoritative server-side check (Firebase Admin SDK) verifying whether a user
 * already owns or belongs to a registered SforbiciaSmart workspace in Firestore.
 * Used to strictly enforce Apple Guideline 3.1.1 (no account creation inside native app)
 * and prevent unregistered logins on the Login tab without any client-side race window.
 */
async function hasRegisteredAccountInFirestore(
  uid: string | null | undefined,
  email: string | null | undefined
): Promise<boolean> {
  const cleanUid = typeof uid === "string" ? uid.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanUid && !cleanEmail) return false;

  const db = getAdminDb();
  const checks: Promise<boolean>[] = [];

  if (cleanUid) {
    checks.push(
      db.collection("users").doc(cleanUid).get().then((s) => s.exists).catch(() => false),
      db.collection("business_settings").doc(cleanUid).get().then((s) => s.exists).catch(() => false),
      db.collection("team").doc(cleanUid).get().then((s) => s.exists).catch(() => false),
      db.collection("salons").where("ownerId", "==", cleanUid).limit(1).get().then((s) => !s.empty).catch(() => false)
    );
  }

  if (cleanEmail) {
    checks.push(
      db.collection("team").doc(cleanEmail).get().then((s) => s.exists).catch(() => false),
      db.collection("team").where("email", "==", cleanEmail).limit(1).get().then((s) => !s.empty).catch(() => false),
      db.collection("users").where("email", "==", cleanEmail).limit(1).get().then((s) => !s.empty).catch(() => false)
    );
  }

  const results = await Promise.all(checks);
  return results.some(Boolean);
}

// Cached Apple public JWKS for cryptographic verification of Apple identity tokens BEFORE touching Firebase Auth
let cachedAppleJwks: { keys: any[]; fetchedAt: number } | null = null;
const APPLE_JWKS_TTL_MS = 60 * 60 * 1000;

async function fetchAppleJwks(forceRefresh = false): Promise<any[]> {
  if (!forceRefresh && cachedAppleJwks && Date.now() - cachedAppleJwks.fetchedAt < APPLE_JWKS_TTL_MS) {
    return cachedAppleJwks.keys;
  }
  const res = await fetch("https://appleid.apple.com/auth/keys", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Impossibile recuperare le chiavi pubbliche Apple (HTTP ${res.status}).`);
  }
  const json: any = await res.json();
  const keys = Array.isArray(json?.keys) ? json.keys : [];
  cachedAppleJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

function decodeBase64UrlToBuffer(str: string): Buffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

async function verifyAppleIdentityToken(
  idToken: string,
  rawNonce?: string
): Promise<{ sub: string; email: string }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Token Apple non valido.");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64UrlToBuffer(headerB64).toString("utf8"));
  const payload = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString("utf8"));

  if (header?.alg !== "RS256" || typeof header?.kid !== "string") {
    throw new Error("Algoritmo firma Apple non supportato.");
  }

  let keys = await fetchAppleJwks(false);
  let jwk = keys.find((k: any) => k && k.kid === header.kid);
  if (!jwk) {
    keys = await fetchAppleJwks(true);
    jwk = keys.find((k: any) => k && k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error("Chiave pubblica Apple non trovata.");
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = decodeBase64UrlToBuffer(sigB64);
  const validSig = crypto.verify("RSA-SHA256", signingInput, publicKey, signature);
  if (!validSig) {
    throw new Error("Firma del token Apple non valida.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload?.iss !== "https://appleid.apple.com") {
    throw new Error("Issuer del token Apple non valido.");
  }
  if (typeof payload?.exp !== "number" || payload.exp < nowSec - 30) {
    throw new Error("Token Apple scaduto.");
  }

  const allowedAudiences = new Set(
    [
      sanitizeEnv(process.env.APPLE_SERVICES_ID) || "app.sforbiciasmart.web",
      sanitizeEnv(process.env.APPLE_BUNDLE_ID) || "app.sforbiciasmart.gestionale",
    ].filter(Boolean)
  );
  if (typeof payload?.aud !== "string" || !allowedAudiences.has(payload.aud)) {
    throw new Error("Audience del token Apple non autorizzata.");
  }

  if (typeof rawNonce === "string" && rawNonce.trim()) {
    const expectedNonceHash = crypto.createHash("sha256").update(rawNonce.trim()).digest("hex");
    if (payload?.nonce !== expectedNonceHash) {
      throw new Error("Nonce del token Apple non corrispondente.");
    }
  }

  const sub = typeof payload?.sub === "string" ? payload.sub.trim() : "";
  const email = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!sub) {
    throw new Error("Soggetto Apple mancante nel token.");
  }

  return { sub, email };
}

/**
 * Zero-UID-creation pre-check for Sign in with Apple:
 * Verifies the Apple identity token cryptographically BEFORE Firebase Auth is ever invoked.
 * If no registered account exists in Firestore / Firebase Auth, rejects immediately without
 * creating any Firebase UID.
 */
app.post("/api/auth/apple-precheck", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`apple_precheck:${clientIp}`, 25, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, allowed: false, error: "Troppe richieste ravvicinate. Riprova tra poco." });
  }
  try {
    const { idToken, rawNonce, sessionId, authorizationCode, redirectUri } = req.body || {};
    if (typeof idToken !== "string" || idToken.length < 40 || idToken.length > 8192) {
      return res.status(400).json({ success: false, allowed: false, error: "Token Apple mancante o non valido." });
    }

    const { email } = await verifyAppleIdentityToken(
      idToken,
      typeof rawNonce === "string" ? rawNonce : undefined
    );

    let existingUid: string | null = null;
    if (email) {
      try {
        const userRecord = await getAuth().getUserByEmail(email);
        existingUid = userRecord.uid;
      } catch {
        existingUid = null;
      }
    }

    const isRegistered = await hasRegisteredAccountInFirestore(existingUid, email);
    if (!isRegistered) {
      if (isValidNativeOAuthSessionId(sessionId)) {
        await saveNativeOAuthSession(sessionId, {
          status: "unregistered",
          errorMessage:
            "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati.",
          createdAt: Date.now(),
        });
      }
      if (typeof authorizationCode === "string" && authorizationCode.trim()) {
        revokeAppleSignInToken(
          authorizationCode.trim(),
          "web",
          typeof redirectUri === "string" ? redirectUri : "https://sforbiciasmart.app/auth/apple/callback"
        ).catch(() => {});
      }
      return res.json({
        success: true,
        allowed: false,
        code: "auth/account-not-registered",
        error:
          "Nessun account registrato trovato per questo indirizzo email. Accedi con un account già esistente.",
      });
    }

    return res.json({ success: true, allowed: true });
  } catch (err: any) {
    console.warn("[Apple Precheck] Verification failed:", err?.message || err);
    return res.status(401).json({
      success: false,
      allowed: false,
      error: "Impossibile verificare l'identità Apple. Riprova.",
    });
  }
});

/**
 * Authoritative server-side verification for social Login (non-registration mode).
 * If an OAuth provider auto-created a brand new Firebase Auth user without an existing
 * Firestore workspace/profile, this endpoint immediately deletes that temporary Auth record
 * via Admin SDK and rejects the sign-in.
 */
app.post("/api/auth/verify-social-login", requireAuth, async (req: AuthenticatedRequest, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`verify_social_login:${clientIp}`, 25, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, allowed: false, error: "Troppe richieste ravvicinate. Riprova tra poco." });
  }
  try {
    const uid = req.authUser?.uid || "";
    const email = (req.authUser?.email || "").toLowerCase();
    const isRegistered = await hasRegisteredAccountInFirestore(uid, email);

    if (!isRegistered) {
      if (uid) {
        try {
          await getAuth().deleteUser(uid);
        } catch (delErr: any) {
          console.warn("[Verify Social Login] Unable to remove unregistered Auth user:", delErr?.message || delErr);
        }
      }
      return res.status(403).json({
        success: false,
        allowed: false,
        code: "auth/account-not-registered",
        error:
          "Nessun account registrato trovato per questo indirizzo email. Per creare un nuovo account usa la sezione \"Crea un account gestore\".",
      });
    }

    return res.json({ success: true, allowed: true });
  } catch (err: any) {
    console.error("[Verify Social Login] Error:", err);
    return res.status(500).json({ success: false, allowed: false, error: "Errore verifica account." });
  }
});

app.post("/api/auth/native-oauth/complete", requireAuth, async (req: AuthenticatedRequest, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`native_oauth_complete:${clientIp}`, 20, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Troppe richieste ravvicinate. Riprova tra poco." });
  }
  try {
    pruneNativeOAuthSessions();
    const {
      sessionId,
      provider,
      userJson,
      credentialJson,
      displayNameHint,
      emailHint,
      isNewUser,
      authorizationCode,
    } = req.body || {};

    if (!isValidNativeOAuthSessionId(sessionId)) {
      return res.status(400).json({ success: false, error: "ID sessione OAuth non valido." });
    }
    if (provider !== "apple" && provider !== "google") {
      return res.status(400).json({ success: false, error: "Provider OAuth non supportato." });
    }
    if (!userJson || typeof userJson !== "object" || userJson.uid !== req.authUser?.uid) {
      return res.status(403).json({ success: false, error: "Identità sessione OAuth non corrispondente." });
    }
    if (JSON.stringify(userJson).length > 32768 || (credentialJson && JSON.stringify(credentialJson).length > 32768)) {
      return res.status(400).json({ success: false, error: "Payload sessione OAuth troppo grande." });
    }

    // Apple Guideline 3.1.1: Native iOS/Android app strictly allows sign-in ONLY for pre-existing accounts.
    // Verify via Firebase Admin SDK BEFORE ever issuing a native bridge session.
    const verifiedUid = req.authUser?.uid || "";
    const verifiedEmail = (req.authUser?.email || "").toLowerCase();
    const isRegistered = await hasRegisteredAccountInFirestore(verifiedUid, verifiedEmail);

    if (!isRegistered) {
      if (verifiedUid) {
        try {
          await getAuth().deleteUser(verifiedUid);
        } catch (delErr: any) {
          console.warn("[Native OAuth Complete] Unable to remove unregistered Auth user:", delErr?.message || delErr);
        }
      }
      if (provider === "apple" && typeof authorizationCode === "string" && authorizationCode.trim()) {
        revokeAppleSignInToken(
          authorizationCode.trim(),
          "web",
          "https://fluted-cycling-tdzmz.firebaseapp.com/__/auth/handler"
        ).catch(() => {});
      }
      const blockedMsg =
        "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati.";
      await saveNativeOAuthSession(sessionId, {
        status: "unregistered",
        errorMessage: blockedMsg,
        createdAt: Date.now(),
      });
      return res.status(403).json({
        success: false,
        code: "auth/account-not-registered",
        error: blockedMsg,
      });
    }

    await saveNativeOAuthSession(sessionId, {
      status: "completed",
      provider,
      userJson,
      credentialJson: credentialJson && typeof credentialJson === "object" ? credentialJson : null,
      displayNameHint: typeof displayNameHint === "string" ? displayNameHint.slice(0, 120) : "",
      emailHint: typeof emailHint === "string" ? emailHint.slice(0, 180) : "",
      isNewUser: Boolean(isNewUser),
      authorizationCode: typeof authorizationCode === "string" ? authorizationCode.slice(0, 512) : undefined,
      createdAt: Date.now(),
    });

    return res.json({ success: true });
  } catch (err: any) {
    console.error("[Native OAuth Complete] Error:", err);
    return res.status(500).json({ success: false, error: "Errore salvataggio sessione OAuth." });
  }
});

app.post("/api/auth/native-oauth/cancel", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`native_oauth_cancel:${clientIp}`, 25, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Troppe richieste." });
  }
  const { sessionId } = req.body || {};
  if (!isValidNativeOAuthSessionId(sessionId)) {
    return res.status(400).json({ success: false, error: "ID sessione OAuth non valido." });
  }
  const existing = await getNativeOAuthSession(sessionId);
  if (existing && (existing.status === "completed" || existing.status === "unregistered")) {
    return res.json({ success: true });
  }
  await saveNativeOAuthSession(sessionId, {
    status: "cancelled",
    createdAt: Date.now(),
  });
  return res.json({ success: true });
});

app.get("/api/auth/native-oauth/poll", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`native_oauth_poll:${clientIp}`, 120, 5 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ status: "rate_limited", error: "Troppe richieste di polling." });
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const sessionId = String(req.query.session_id || "").trim();
  if (!isValidNativeOAuthSessionId(sessionId)) {
    return res.status(400).json({ status: "invalid", error: "ID sessione OAuth non valido." });
  }

  const record = await getNativeOAuthSession(sessionId);
  if (!record || record.status === "pending") {
    return res.json({ status: "pending" });
  }

  if (record.status === "cancelled") {
    if (Date.now() - record.createdAt > NATIVE_OAUTH_TERMINAL_RETAIN_MS) {
      await deleteNativeOAuthSession(sessionId);
    }
    return res.json({ status: "cancelled" });
  }

  if (record.status === "unregistered") {
    if (Date.now() - record.createdAt > NATIVE_OAUTH_TERMINAL_RETAIN_MS) {
      await deleteNativeOAuthSession(sessionId);
    }
    return res.json({
      status: "unregistered",
      error:
        record.errorMessage ||
        "Nessun account registrato trovato per questo indirizzo email. L'app mobile è riservata agli account già registrati.",
    });
  }

  // Delete completed session immediately once consumed so auth tokens never linger
  await deleteNativeOAuthSession(sessionId);

  return res.json({
    status: "completed",
    provider: record.provider,
    userJson: record.userJson,
    credentialJson: record.credentialJson,
    displayNameHint: record.displayNameHint || "",
    emailHint: record.emailHint || "",
    isNewUser: Boolean(record.isNewUser),
    authorizationCode: record.authorizationCode,
  });
});

let aiClient: GoogleGenAI | null = null;
let lastApiKeyUsed = "";

function getGeminiClient(): GoogleGenAI {
  const apiKey = sanitizeEnv(process.env.GEMINI_API_KEY);
  if (!apiKey) {
    throw new Error("La chiave API di Gemini (GEMINI_API_KEY) non è configurata nei Secrets dell'applicazione.");
  }
  if (!aiClient || lastApiKeyUsed !== apiKey) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    lastApiKeyUsed = apiKey;
  }
  return aiClient;
}

// ==========================================
// SELF-HEALING GEMINI MODEL WATERFALL & CREDIT MONITOR
// ==========================================
const TEXT_MODELS_WATERFALL = [
  process.env.GEMINI_TEXT_MODEL,
  "gemini-3.8-flash",
  "gemini-flash-latest",
  "gemini-4-hydrogen",
  "gemini-3.1-flash-lite",
].filter(Boolean) as string[];

const IMAGE_MODELS_WATERFALL = [
  process.env.GEMINI_IMAGE_MODEL,
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image",
].filter(Boolean) as string[];

let cachedWorkingTextModel: string | null = null;
let cachedWorkingImageModel: string | null = null;
let prepayDepletedUntil = 0;

function isPrepayDepletedError(err: any): boolean {
  const msg = String(err?.message || err || "");
  return (
    msg.includes('"code":402') ||
    msg.includes("prepayment credits are depleted") ||
    msg.includes("RESOURCE_EXHAUSTED")
  );
}

function isModelNotFoundError(err: any): boolean {
  const msg = String(err?.message || err || "");
  return msg.includes("404") || msg.includes("NOT_FOUND") || msg.includes("not found");
}

async function discoverFallbackModel(ai: GoogleGenAI, type: "text" | "image"): Promise<string | null> {
  try {
    const pager = await ai.models.list();
    const names: string[] = [];
    for await (const m of pager) {
      if (m?.name) {
        names.push(m.name.replace(/^models\//, ""));
      }
    }
    if (type === "image") {
      return (
        names.find((n) => n.includes("flash") && n.includes("image")) ||
        names.find((n) => n.includes("banana") || n.includes("image")) ||
        null
      );
    }
    return (
      names.find((n) => n.includes("3.8-flash")) ||
      names.find((n) => n === "gemini-flash-latest") ||
      names.find((n) => n.includes("flash-lite")) ||
      names.find((n) => n.includes("flash") && !n.includes("image") && !n.includes("tts") && !n.includes("live")) ||
      null
    );
  } catch {
    return null;
  }
}

async function generateTextWithWaterfall(options: {
  contents: any;
  systemInstruction?: string;
  responseMimeType?: string;
  timeoutMs?: number;
}): Promise<{ text: string; modelUsed: string }> {
  if (Date.now() < prepayDepletedUntil) {
    throw new Error("PREPAY_CREDITS_DEPLETED_CACHED");
  }

  const ai = getGeminiClient();
  const orderedModels = cachedWorkingTextModel
    ? [cachedWorkingTextModel, ...TEXT_MODELS_WATERFALL.filter((m) => m !== cachedWorkingTextModel)]
    : [...TEXT_MODELS_WATERFALL];

  const runCall = async (modelName: string) => {
    const config: Record<string, any> = {};
    if (options.systemInstruction) config.systemInstruction = options.systemInstruction;
    if (options.responseMimeType) config.responseMimeType = options.responseMimeType;

    const callPromise = ai.models.generateContent({
      model: modelName,
      contents: options.contents,
      config: Object.keys(config).length > 0 ? config : undefined,
    });

    if (options.timeoutMs) {
      return await Promise.race([
        callPromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout ${options.timeoutMs}ms on ${modelName}`)), options.timeoutMs)
        ),
      ]);
    }
    return await callPromise;
  };

  let lastErr: any = null;
  for (const modelName of orderedModels) {
    try {
      const response = await runCall(modelName);
      const text = (response.text || "").trim();
      if (text) {
        cachedWorkingTextModel = modelName;
        prepayDepletedUntil = 0;
        return { text, modelUsed: modelName };
      }
    } catch (err: any) {
      lastErr = err;
      if (isPrepayDepletedError(err)) {
        prepayDepletedUntil = Date.now() + 5 * 60 * 1000;
        throw err;
      }
      if (cachedWorkingTextModel === modelName && isModelNotFoundError(err)) {
        cachedWorkingTextModel = null;
      }
    }
  }

  // Tier 3: Dynamic model discovery if all known aliases changed
  const discovered = await discoverFallbackModel(ai, "text");
  if (discovered && !orderedModels.includes(discovered)) {
    const response = await runCall(discovered);
    const text = (response.text || "").trim();
    if (text) {
      cachedWorkingTextModel = discovered;
      prepayDepletedUntil = 0;
      return { text, modelUsed: discovered };
    }
  }

  throw lastErr || new Error("Nessun modello Gemini disponibile.");
}

async function generateImageWithWaterfall(options: {
  parts: any[];
  aspectRatio?: string;
  imageSize?: "1K" | "2K" | "4K";
  bypassCacheCheck?: boolean;
}): Promise<{ imageDataUrl: string; modelUsed: string; textNote?: string }> {
  if (!options.bypassCacheCheck && Date.now() < prepayDepletedUntil) {
    throw new Error("PREPAY_CREDITS_DEPLETED_CACHED");
  }

  const ai = getGeminiClient();
  const orderedModels = cachedWorkingImageModel
    ? [cachedWorkingImageModel, ...IMAGE_MODELS_WATERFALL.filter((m) => m !== cachedWorkingImageModel)]
    : [...IMAGE_MODELS_WATERFALL];

  const extractImage = (response: any, modelName: string) => {
    const parts = response?.candidates?.[0]?.content?.parts ?? [];
    let imageDataUrl = "";
    let textNote = "";
    for (const part of parts) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || "image/png";
        imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
      } else if (part.text) {
        textNote += part.text + " ";
      }
    }
    if (imageDataUrl) {
      cachedWorkingImageModel = modelName;
      prepayDepletedUntil = 0;
      return { imageDataUrl, modelUsed: modelName, textNote: textNote.trim() };
    }
    return null;
  };

  let lastErr: any = null;
  for (const modelName of orderedModels) {
    try {
      const supportsImageSize =
        modelName === "gemini-nano-banana-2.1" || modelName === "gemini-3-pro-image";
      const imageConfig: Record<string, string> = {};
      if (options.aspectRatio) imageConfig.aspectRatio = options.aspectRatio;
      if (options.imageSize && supportsImageSize) imageConfig.imageSize = options.imageSize;

      const response = await ai.models.generateContent({
        model: modelName,
        contents: { parts: options.parts },
        config: Object.keys(imageConfig).length > 0 ? { imageConfig } : undefined,
      });
      const extracted = extractImage(response, modelName);
      if (extracted) return extracted;
    } catch (err: any) {
      lastErr = err;
      if (isPrepayDepletedError(err)) {
        prepayDepletedUntil = Date.now() + 5 * 60 * 1000;
        throw err;
      }
      if (cachedWorkingImageModel === modelName && isModelNotFoundError(err)) {
        cachedWorkingImageModel = null;
      }
    }
  }

  // Tier 3: Dynamic image model discovery
  const discovered = await discoverFallbackModel(ai, "image");
  if (discovered && !orderedModels.includes(discovered)) {
    const response = await ai.models.generateContent({
      model: discovered,
      contents: { parts: options.parts },
    });
    const extracted = extractImage(response, discovered);
    if (extracted) return extracted;
  }

  throw lastErr || new Error("Nessun modello Gemini Image disponibile.");
}

// 1. Live Check / API Health & Firestore Connectivity Probe
app.get("/api/health", async (_req, res) => {
  let dbStatus: "connected" | "client-sdk-only" | "degraded" = adminCredentialsConfigured
    ? "connected"
    : "client-sdk-only";

  if (adminCredentialsConfigured) {
    try {
      await getAdminDb().collection("business_settings").limit(1).get();
      dbStatus = "connected";
    } catch {
      dbStatus = "degraded";
    }
  }

  res.status(dbStatus === "degraded" ? 503 : 200).json({
    status: dbStatus === "degraded" ? "degraded" : "ok",
    service: "SforbiciaSmart Backend",
    database: dbStatus,
    timestamp: new Date().toISOString(),
  });
});

// Stripe integrations and webhook services are fully integrated and configured.
// Persistent pooled SMTP transporters keyed by host:port:user for sub-second warm dispatch
const pooledSmtpTransporters = new Map<string, nodemailer.Transporter>();

function stripHeaderBreaks(val: string): string {
  return String(val || "").replace(/[\r\n]+/g, " ").trim();
}

function getPooledSmtpTransporter(
  smtpHost: string,
  port: number,
  secure: boolean,
  mailUser: string,
  mailPass: string
): nodemailer.Transporter {
  const key = `${smtpHost}:${port}:${secure ? "1" : "0"}:${mailUser}`;
  const existing = pooledSmtpTransporters.get(key);
  if (existing) return existing;

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port,
    secure,
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
    auth: {
      user: mailUser,
      pass: mailPass,
    },
    tls: {
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  });
  pooledSmtpTransporters.set(key, transporter);
  return transporter;
}

function dropPooledSmtpTransporter(smtpHost: string, port: number, secure: boolean, mailUser: string) {
  const key = `${smtpHost}:${port}:${secure ? "1" : "0"}:${mailUser}`;
  const existing = pooledSmtpTransporters.get(key);
  if (existing) {
    try {
      existing.close();
    } catch {
      // Ignore close error
    }
    pooledSmtpTransporters.delete(key);
  }
}

async function trySendViaFastTransactionalHttpApi(options: {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromName: string;
  replyTo: string;
}): Promise<{ sent: boolean; provider?: string }> {
  const zeptoKey = sanitizeEnv(process.env.ZEPTOMAIL_API_KEY);
  const zeptoFrom = sanitizeEnv(process.env.ZEPTOMAIL_FROM_ADDRESS) || sanitizeEnv(process.env.MAIL_FROM_ADDRESS) || "info@sforbiciasmart.app";
  if (zeptoKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const authHeader = zeptoKey.toLowerCase().startsWith("zoho-enczapikey ")
        ? zeptoKey
        : `Zoho-enczapikey ${zeptoKey}`;
      const resp = await fetch("https://api.zeptomail.eu/v1.1/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({
          from: { address: zeptoFrom, name: options.fromName },
          to: [{ email_address: { address: options.to } }],
          reply_to: [{ address: options.replyTo }],
          subject: options.subject,
          htmlbody: options.html,
          textbody: options.text,
        }),
        signal: controller.signal,
      });
      if (resp.ok) {
        return { sent: true, provider: "zeptomail-eu-http" };
      }
      console.warn(`[Transactional HTTP] ZeptoMail HTTP ${resp.status}, falling back to Zoho SMTP pool`);
    } catch (err: any) {
      console.warn("[Transactional HTTP] ZeptoMail unreachable, falling back to Zoho SMTP pool:", err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  const resendKey = sanitizeEnv(process.env.RESEND_API_KEY);
  const resendFrom = sanitizeEnv(process.env.RESEND_FROM_ADDRESS) || sanitizeEnv(process.env.MAIL_FROM_ADDRESS) || "info@sforbiciasmart.app";
  if (resendKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendKey}`,
        },
        body: JSON.stringify({
          from: `${options.fromName} <${resendFrom}>`,
          to: [options.to],
          reply_to: options.replyTo,
          subject: options.subject,
          html: options.html,
          text: options.text,
        }),
        signal: controller.signal,
      });
      if (resp.ok) {
        return { sent: true, provider: "resend-http" };
      }
      console.warn(`[Transactional HTTP] Resend HTTP ${resp.status}, falling back to Zoho SMTP pool`);
    } catch (err: any) {
      console.warn("[Transactional HTTP] Resend unreachable, falling back to Zoho SMTP pool:", err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  return { sent: false };
}

// Helper to send email via optional fast transactional HTTP API (ZeptoMail EU / Resend) with automatic
// pooled Zoho SMTP fallback, self-healing port rotation, and authenticated envelope sender normalization
async function sendEmailViaZoho(options: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  fromName?: string;
  fromAddress?: string;
  ownerId?: string;
  priority?: "otp" | "normal";
}) {
  const smtpHost = sanitizeEnv(process.env.MAIL_HOST) || "smtppro.zoho.eu";
  const smtpPort = process.env.MAIL_PORT ? parseInt(sanitizeEnv(process.env.MAIL_PORT), 10) : 465;
  const mailUser = sanitizeEnv(process.env.MAIL_USERNAME) || "info@sforbiciasmart.app";
  const mailPass = sanitizeEnv(process.env.MAIL_PASSWORD) || null;
  const mailFromName = stripHeaderBreaks(options.fromName || sanitizeEnv(process.env.MAIL_FROM_NAME) || "SforbiciaSmart");
  const mailFromAddr = stripHeaderBreaks(
    options.fromAddress || sanitizeEnv(process.env.MAIL_FROM_ADDRESS) || sanitizeEnv(process.env.MAIL_FROM_ADDR) || mailUser
  );
  const safeTo = stripHeaderBreaks(options.to);
  const safeSubject = stripHeaderBreaks(options.subject);
  const safeText = options.text || safeSubject;

  // 1. Optional fast HTTP transactional channel (ZeptoMail EU / Resend) — ideal for sub-2s OTP delivery
  if (options.priority === "otp") {
    const httpRes = await trySendViaFastTransactionalHttpApi({
      to: safeTo,
      subject: safeSubject,
      html: options.html,
      text: safeText,
      fromName: mailFromName,
      replyTo: mailFromAddr,
    });
    if (httpRes.sent) {
      return { success: true, host: httpRes.provider || "transactional-http", port: 443, simulated: false };
    }
  }

  if (!mailPass) {
    console.warn("[SMTP Security] Attenzione: MAIL_PASSWORD non è configurata in .env!");
  }

  const fromName = mailFromName;
  const replyToAddr = mailFromAddr;
  const fromHeader = `"${fromName}" <${mailUser}>`;

  const portAttempts = [
    { port: smtpPort, secure: smtpPort === 465 },
    { port: 587, secure: false },
    { port: 465, secure: true },
  ];

  const uniqueAttempts = portAttempts.filter((attempt, index, self) =>
    index === self.findIndex((t) => t.port === attempt.port && t.secure === attempt.secure)
  );

  let lastError: any = null;
  const isProdRealSmtp = process.env.NODE_ENV === "production" && Boolean(mailPass);
  const extraHeaders: Record<string, string> =
    options.priority === "otp"
      ? {
          "X-Priority": "1",
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "All",
        }
      : {};

  for (let i = 0; i < uniqueAttempts.length; i++) {
    const attempt = uniqueAttempts[i];
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, i === 1 ? 600 : 1500));
    }
    try {
      const transporter = mailPass
        ? getPooledSmtpTransporter(smtpHost, attempt.port, attempt.secure, mailUser, mailPass)
        : nodemailer.createTransport({
            host: smtpHost,
            port: attempt.port,
            secure: attempt.secure,
            connectionTimeout: 8000,
            greetingTimeout: 8000,
            socketTimeout: 12000,
          });

      await transporter.sendMail({
        from: fromHeader,
        replyTo: replyToAddr,
        to: safeTo,
        subject: safeSubject,
        html: options.html,
        text: safeText,
        headers: extraHeaders,
      });

      return { success: true, host: smtpHost, port: attempt.port, simulated: false };
    } catch (err: any) {
      lastError = err;
      dropPooledSmtpTransporter(smtpHost, attempt.port, attempt.secure, mailUser);
      console.warn(`[SMTP Warning] Attempt failed on ${smtpHost}:${attempt.port} - Error: ${err.message || err}`);
    }
  }

  console.error(`[SMTP FATAL] All SMTP delivery routes exhausted. Error of last attempt:`, lastError?.message || lastError);

  if (isProdRealSmtp) {
    return {
      success: false,
      host: smtpHost,
      port: 0,
      simulated: false,
      warning: lastError?.message || "Consegna SMTP temporaneamente non disponibile.",
    };
  }

  if (options.priority !== "otp") {
    console.log(`[SMTP Dev Simulator] To: ${safeTo} | Subject: ${safeSubject}`);
  }

  return {
    success: true,
    host: "simulated-failsafe",
    port: 0,
    simulated: true,
    warning: "Email sent via local simulator fallback due to transient SMTP network issue.",
  };
}

// ==========================================
// HARDENED 6-LAYER EMAIL OTP ENGINE (LOGIN & MOBILE ACCOUNT DELETION)
// ==========================================
type EmailOtpPurpose = "login" | "account_delete";

interface StoredOtpCodeEntry {
  salt: string;
  hash: string;
  createdAt: number;
  expiresAt: number;
}

interface StoredOtpRecord {
  purpose: EmailOtpPurpose;
  uid: string;
  codes: StoredOtpCodeEntry[];
  attempts: number;
  lockedUntil: number;
  lastSentAt: number;
  sendTimestamps15m: number[];
  sendTimestamps24h: number[];
  updatedAt: number;
}

const EMAIL_OTP_COLLECTION = "email_otp_codes";
const EMAIL_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EMAIL_OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds between resends
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const EMAIL_OTP_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes lockout after 5 failures
const EMAIL_OTP_MAX_SENDS_15M = 5;
const EMAIL_OTP_MAX_SENDS_24H = 12;
const EMAIL_OTP_MAX_ACTIVE_CODES = 2; // Keep last 2 recent codes valid so delayed first email still works
const STRICT_EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

// In-memory fallback only if Firestore Admin is unavailable in a non-IAM dev sandbox
const fallbackOtpStore = new Map<string, StoredOtpRecord>();

function getOtpHmacSecret(): string {
  const dedicated = sanitizeEnv(process.env.OTP_HMAC_SECRET);
  if (dedicated && dedicated.length >= 16) return dedicated;
  return getVerificationSecret();
}

function getEmailOtpDocId(purpose: EmailOtpPurpose, cleanEmail: string): string {
  return crypto.createHash("sha256").update(`${purpose}:${cleanEmail}`).digest("hex");
}

function computeOtpHash(purpose: EmailOtpPurpose, cleanEmail: string, code: string, salt: string): string {
  return crypto
    .createHmac("sha256", getOtpHmacSecret())
    .update(`${purpose}:${cleanEmail}:${salt}:${code}`)
    .digest("hex");
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, "hex");
    const b = Buffer.from(bHex, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function buildOtpEmailHtml(code: string, purpose: EmailOtpPurpose): { subject: string; html: string; text: string } {
  const isDelete = purpose === "account_delete";
  const subject = isDelete
    ? `${code} è il tuo codice di conferma eliminazione SforbiciaSmart`
    : `${code} è il tuo codice di accesso SforbiciaSmart`;
  const title = isDelete
    ? "Conferma eliminazione definitiva account"
    : "Il tuo codice di accesso rapido";
  const bodyLine = isDelete
    ? "Inserisci questo codice monouso a 6 cifre nell'app SforbiciaSmart per confermare l'eliminazione definitiva del tuo account:"
    : "Inserisci questo codice monouso a 6 cifre nell'app SforbiciaSmart per accedere subito al tuo account:";
  const ignoreLine = isDelete
    ? "Se non hai richiesto l'eliminazione del tuo account, ignora questa email: nessun dato verrà toccato."
    : "Se non hai richiesto questo accesso, puoi ignorare questa email in tutta sicurezza.";

  // Ultra-lightweight (<2.5 KB), zero external images, zero marketing links -> instant Inbox delivery (never Spam)
  const html = `<!doctype html><html lang="it"><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;"><div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;"><p style="margin:0 0 8px;font-size:18px;font-weight:800;color:#1a3a8f;">SforbiciaSmart</p><p style="margin:0 0 14px;font-size:15px;font-weight:700;color:#0f172a;">${title}</p><p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#334155;">${bodyLine}</p><div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:12px;padding:18px;text-align:center;margin:0 0 20px;"><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#0f172a;">${code}</span></div><p style="margin:0 0 10px;font-size:12px;line-height:1.5;color:#64748b;">Il codice è personale, valido per <strong>10 minuti</strong> e utilizzabile una sola volta.</p><p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">${ignoreLine}</p></div></body></html>`;
  const text = `SforbiciaSmart - ${title}\n\nCodice: ${code}\n\nValido per 10 minuti, monouso e personale.\n${ignoreLine}`;

  return { subject, html, text };
}

async function issueEmailOtp(
  purpose: EmailOtpPurpose,
  cleanEmail: string,
  uid: string
): Promise<
  | { ok: true; code: string; expiresInSec: number; retryAfterSec: number }
  | { ok: false; status: number; error: string; retryAfterSec?: number }
> {
  const now = Date.now();
  const docId = getEmailOtpDocId(purpose, cleanEmail);
  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = computeOtpHash(purpose, cleanEmail, code, salt);

  const applyRecordTransition = (existing: StoredOtpRecord | null) => {
    if (existing && existing.lockedUntil > now) {
      const waitMin = Math.max(1, Math.ceil((existing.lockedUntil - now) / 60000));
      return {
        blocked: true as const,
        status: 429,
        retryAfterSec: Math.ceil((existing.lockedUntil - now) / 1000),
        error: `Troppi tentativi errati su questa email. Riprova tra ${waitMin} minut${waitMin === 1 ? "o" : "i"}.`,
      };
    }

    if (existing && existing.lastSentAt > 0 && now - existing.lastSentAt < EMAIL_OTP_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((EMAIL_OTP_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000));
      return {
        blocked: true as const,
        status: 429,
        retryAfterSec,
        error: `Codice già inviato. Attendi ${retryAfterSec} secondi prima di richiederne un altro.`,
      };
    }

    const sends15m = (existing?.sendTimestamps15m || []).filter((ts) => now - ts < 15 * 60 * 1000);
    const sends24h = (existing?.sendTimestamps24h || []).filter((ts) => now - ts < 24 * 60 * 60 * 1000);

    if (sends15m.length >= EMAIL_OTP_MAX_SENDS_15M) {
      return {
        blocked: true as const,
        status: 429,
        retryAfterSec: 120,
        error: "Hai richiesto troppi codici negli ultimi 15 minuti. Attendi qualche minuto prima di riprovare.",
      };
    }
    if (sends24h.length >= EMAIL_OTP_MAX_SENDS_24H) {
      return {
        blocked: true as const,
        status: 429,
        retryAfterSec: 900,
        error: "Limite giornaliero di codici email raggiunto per sicurezza. Usa Email e Password o riprova più tardi.",
      };
    }

    const activeExistingCodes = (existing?.codes || []).filter((c) => c.expiresAt > now);
    const nextCodes = [
      ...activeExistingCodes,
      { salt, hash, createdAt: now, expiresAt: now + EMAIL_OTP_TTL_MS },
    ].slice(-EMAIL_OTP_MAX_ACTIVE_CODES);

    // Keep existing failed attempt count if previous codes were still active so resending cannot bypass brute-force protection
    const nextAttempts = activeExistingCodes.length > 0 ? existing?.attempts || 0 : 0;

    const nextRecord: StoredOtpRecord = {
      purpose,
      uid,
      codes: nextCodes,
      attempts: nextAttempts,
      lockedUntil: 0,
      lastSentAt: now,
      sendTimestamps15m: [...sends15m, now],
      sendTimestamps24h: [...sends24h, now],
      updatedAt: now,
    };

    return { blocked: false as const, nextRecord };
  };

  try {
    const db = getAdminDb();
    const docRef = db.collection(EMAIL_OTP_COLLECTION).doc(docId);
    const txResult = await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existing = snap.exists ? (snap.data() as StoredOtpRecord) : null;
      const transition = applyRecordTransition(existing);
      if (transition.blocked) {
        return transition;
      }
      tx.set(docRef, transition.nextRecord);
      return transition;
    });

    if (txResult.blocked) {
      return {
        ok: false,
        status: txResult.status,
        error: txResult.error,
        retryAfterSec: txResult.retryAfterSec,
      };
    }
  } catch (dbErr: any) {
    console.warn("[EmailOTP] Firestore transaction fallback to RAM:", dbErr?.message || dbErr);
    const existing = fallbackOtpStore.get(docId) || null;
    const transition = applyRecordTransition(existing);
    if (transition.blocked) {
      return {
        ok: false,
        status: transition.status,
        error: transition.error,
        retryAfterSec: transition.retryAfterSec,
      };
    }
    fallbackOtpStore.set(docId, transition.nextRecord);
  }

  return { ok: true, code, expiresInSec: Math.floor(EMAIL_OTP_TTL_MS / 1000), retryAfterSec: Math.floor(EMAIL_OTP_COOLDOWN_MS / 1000) };
}

async function clearOtpCooldownAfterMailError(purpose: EmailOtpPurpose, cleanEmail: string): Promise<void> {
  const docId = getEmailOtpDocId(purpose, cleanEmail);
  try {
    const db = getAdminDb();
    await db.collection(EMAIL_OTP_COLLECTION).doc(docId).update({ lastSentAt: 0 });
  } catch {
    const rec = fallbackOtpStore.get(docId);
    if (rec) rec.lastSentAt = 0;
  }
}

async function verifyAndConsumeEmailOtp(
  purpose: EmailOtpPurpose,
  cleanEmail: string,
  rawCode: string,
  expectedUid?: string
): Promise<
  | { ok: true; uid: string }
  | { ok: false; status: number; error: string; locked?: boolean; remainingAttempts?: number }
> {
  const cleanCode = String(rawCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, status: 400, error: "Inserisci un codice valido composto da 6 cifre." };
  }

  const now = Date.now();
  const docId = getEmailOtpDocId(purpose, cleanEmail);

  const evaluateVerification = (existing: StoredOtpRecord | null) => {
    if (!existing) {
      return {
        action: "reject" as const,
        status: 400,
        error: "Nessun codice attivo trovato o codice già utilizzato. Richiedi un nuovo codice.",
      };
    }
    if (existing.lockedUntil > now) {
      const waitMin = Math.max(1, Math.ceil((existing.lockedUntil - now) / 60000));
      return {
        action: "reject" as const,
        status: 429,
        locked: true,
        error: `Troppi tentativi errati. Per sicurezza riprova tra ${waitMin} minut${waitMin === 1 ? "o" : "i"}.`,
      };
    }
    if (expectedUid && existing.uid !== expectedUid) {
      return {
        action: "reject" as const,
        status: 403,
        error: "Codice non associato a questo account.",
      };
    }

    const activeCodes = (existing.codes || []).filter((c) => c.expiresAt > now);
    if (activeCodes.length === 0) {
      return {
        action: "delete_expired" as const,
        status: 400,
        error: "Il codice è scaduto (validità 10 minuti). Richiedi un nuovo codice.",
      };
    }

    let matched = false;
    for (const entry of activeCodes) {
      const expectedHash = computeOtpHash(purpose, cleanEmail, cleanCode, entry.salt);
      if (timingSafeHexEqual(expectedHash, entry.hash)) {
        matched = true;
      }
    }

    if (matched) {
      return {
        action: "consume" as const,
        uid: existing.uid,
      };
    }

    const nextAttempts = (existing.attempts || 0) + 1;
    if (nextAttempts >= EMAIL_OTP_MAX_ATTEMPTS) {
      return {
        action: "lockout" as const,
        nextRecord: {
          ...existing,
          codes: [],
          attempts: 0,
          lockedUntil: now + EMAIL_OTP_LOCKOUT_MS,
          updatedAt: now,
        },
        status: 429,
        locked: true,
        error: "Troppi tentativi errati. Per sicurezza il codice è stato annullato e l'invio è bloccato per 15 minuti.",
      };
    }

    const remainingAttempts = EMAIL_OTP_MAX_ATTEMPTS - nextAttempts;
    return {
      action: "increment" as const,
      nextRecord: {
        ...existing,
        codes: activeCodes,
        attempts: nextAttempts,
        updatedAt: now,
      },
      status: 400,
      remainingAttempts,
      error: `Codice non corretto. Ti restano ${remainingAttempts} tentativ${remainingAttempts === 1 ? "o" : "i"}.`,
    };
  };

  try {
    const db = getAdminDb();
    const docRef = db.collection(EMAIL_OTP_COLLECTION).doc(docId);
    const txOut = await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existing = snap.exists ? (snap.data() as StoredOtpRecord) : null;
      const decision = evaluateVerification(existing);

      if (decision.action === "consume") {
        tx.delete(docRef);
        return { ok: true as const, uid: decision.uid };
      }
      if (decision.action === "delete_expired") {
        tx.delete(docRef);
        return { ok: false as const, status: decision.status, error: decision.error };
      }
      if (decision.action === "lockout" || decision.action === "increment") {
        tx.set(docRef, decision.nextRecord);
        return {
          ok: false as const,
          status: decision.status,
          error: decision.error,
          locked: "locked" in decision ? decision.locked : undefined,
          remainingAttempts: "remainingAttempts" in decision ? decision.remainingAttempts : undefined,
        };
      }
      return {
        ok: false as const,
        status: decision.status,
        error: decision.error,
        locked: "locked" in decision ? decision.locked : undefined,
      };
    });
    return txOut;
  } catch (dbErr: any) {
    console.warn("[EmailOTP] Verify Firestore fallback to RAM:", dbErr?.message || dbErr);
    const existing = fallbackOtpStore.get(docId) || null;
    const decision = evaluateVerification(existing);
    if (decision.action === "consume") {
      fallbackOtpStore.delete(docId);
      return { ok: true, uid: decision.uid };
    }
    if (decision.action === "delete_expired") {
      fallbackOtpStore.delete(docId);
      return { ok: false, status: decision.status, error: decision.error };
    }
    if (decision.action === "lockout" || decision.action === "increment") {
      fallbackOtpStore.set(docId, decision.nextRecord);
    }
    return {
      ok: false,
      status: decision.status,
      error: decision.error,
      locked: "locked" in decision ? decision.locked : undefined,
      remainingAttempts: "remainingAttempts" in decision ? decision.remainingAttempts : undefined,
    };
  }
}

// Public Auth Endpoint: Request 6-digit login OTP for PRE-EXISTING registered accounts ONLY (zero registration)
app.post("/api/auth/email-otp/request", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`email_otp_req_ip:${clientIp}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `Troppe richieste ravvicinate. Riprova tra ${rl.retryAfterSec} secondi.`,
      retryAfterSec: rl.retryAfterSec,
    });
  }

  try {
    const { email, website } = req.body || {};
    // Silent anti-bot honeypot
    if (typeof website === "string" && website.trim().length > 0) {
      return res.json({ success: true, expiresInSec: 600, retryAfterSec: 60 });
    }

    const cleanEmail = stripHeaderBreaks(String(email || "")).toLowerCase();
    if (!cleanEmail || cleanEmail.length > 180 || !STRICT_EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: "Inserisci un indirizzo email valido." });
    }

    // Strict check: user MUST already exist in Firebase Auth AND have an active workspace/team record in Firestore
    let userRecord: any = null;
    try {
      userRecord = await getAuth().getUserByEmail(cleanEmail);
    } catch {
      userRecord = null;
    }

    if (!userRecord || userRecord.disabled) {
      return res.status(404).json({
        success: false,
        code: "auth/account-not-registered",
        error: "Nessun account registrato trovato con questa email. Controlla di aver scritto l'indirizzo esatto del tuo account.",
      });
    }

    const isRegistered = await hasRegisteredAccountInFirestore(userRecord.uid, cleanEmail);
    if (!isRegistered) {
      return res.status(404).json({
        success: false,
        code: "auth/account-not-registered",
        error: "Nessun account registrato trovato con questa email. Controlla di aver scritto l'indirizzo esatto del tuo account.",
      });
    }

    const issued = await issueEmailOtp("login", cleanEmail, userRecord.uid);
    if ("error" in issued) {
      return res.status(issued.status).json({
        success: false,
        error: issued.error,
        retryAfterSec: issued.retryAfterSec,
      });
    }

    const mailContent = buildOtpEmailHtml(issued.code, "login");
    const mailRes = await sendEmailViaZoho({
      to: cleanEmail,
      subject: mailContent.subject,
      html: mailContent.html,
      text: mailContent.text,
      priority: "otp",
    });

    if (!mailRes.success) {
      await clearOtpCooldownAfterMailError("login", cleanEmail);
      return res.status(503).json({
        success: false,
        error: "Servizio email momentaneamente occupato. Riprova tra qualche secondo oppure accedi con la password.",
      });
    }

    return res.json({
      success: true,
      expiresInSec: issued.expiresInSec,
      retryAfterSec: issued.retryAfterSec,
      cooldownSec: issued.retryAfterSec,
    });
  } catch (err: any) {
    console.error("[EmailOTP Request] Error:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: "Impossibile inviare il codice al momento. Riprova tra qualche istante.",
    });
  }
});

// Public Auth Endpoint: Verify 6-digit login OTP atomically and issue Firebase Custom Token for existing account
app.post("/api/auth/email-otp/verify", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`email_otp_ver_ip:${clientIp}`, 15, 15 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `Troppi tentativi ravvicinati. Riprova tra ${rl.retryAfterSec} secondi.`,
    });
  }

  try {
    const { email, code } = req.body || {};
    const cleanEmail = stripHeaderBreaks(String(email || "")).toLowerCase();
    if (!cleanEmail || cleanEmail.length > 180 || !STRICT_EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: "Indirizzo email non valido." });
    }

    const verified = await verifyAndConsumeEmailOtp("login", cleanEmail, String(code || ""));
    if ("error" in verified) {
      return res.status(verified.status).json({
        success: false,
        code: verified.locked ? "OTP_LOCKED" : "OTP_INVALID",
        error: verified.error,
        locked: verified.locked,
        remainingAttempts: verified.remainingAttempts,
      });
    }

    // Double-check account still exists, is active, and belongs to a registered workspace
    let userRecord: any = null;
    try {
      userRecord = await getAuth().getUser(verified.uid);
    } catch {
      userRecord = null;
    }
    if (!userRecord || userRecord.disabled) {
      return res.status(403).json({
        success: false,
        error: "Account non attivo o non trovato.",
      });
    }
    const isRegistered = await hasRegisteredAccountInFirestore(userRecord.uid, cleanEmail);
    if (!isRegistered) {
      return res.status(403).json({
        success: false,
        code: "auth/account-not-registered",
        error: "Nessun account registrato trovato per questo indirizzo email.",
      });
    }

    // Email ownership was just proved cryptographically: mark emailVerified if not already set
    if (!userRecord.emailVerified) {
      getAuth().updateUser(userRecord.uid, { emailVerified: true }).catch(() => {});
    }

    const customToken = await getAuth().createCustomToken(userRecord.uid);
    return res.json({
      success: true,
      customToken,
    });
  } catch (err: any) {
    console.error("[EmailOTP Verify] Error:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: "Impossibile completare l'accesso con codice al momento. Riprova.",
    });
  }
});

// Authenticated Endpoint: Request 6-digit confirmation OTP strictly for GDPR Account Deletion (purpose-isolated)
app.post("/api/account/delete-otp/request", requireAuth, async (req: AuthenticatedRequest, res) => {
  const authUid = req.authUser?.uid || "";
  const authEmail = stripHeaderBreaks(String(req.authUser?.email || "")).toLowerCase();
  if (!authUid || !authEmail || !STRICT_EMAIL_REGEX.test(authEmail)) {
    return res.status(400).json({ success: false, error: "Email dell'account autenticato non disponibile." });
  }

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`acct_del_otp_ip:${clientIp}`, 8, 15 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `Troppe richieste ravvicinate. Riprova tra ${rl.retryAfterSec} secondi.`,
      retryAfterSec: rl.retryAfterSec,
    });
  }

  try {
    if (adminCredentialsConfigured) {
      const isStrictOwner = await verifyStrictOwnerCaller(authUid, authEmail);
      if (!isStrictOwner) {
        return res.status(403).json({
          success: false,
          error: "Solo il Titolare del salone può richiedere il codice di eliminazione account.",
        });
      }
    }

    const issued = await issueEmailOtp("account_delete", authEmail, authUid);
    if ("error" in issued) {
      return res.status(issued.status).json({
        success: false,
        error: issued.error,
        retryAfterSec: issued.retryAfterSec,
      });
    }

    const mailContent = buildOtpEmailHtml(issued.code, "account_delete");
    const mailRes = await sendEmailViaZoho({
      to: authEmail,
      subject: mailContent.subject,
      html: mailContent.html,
      text: mailContent.text,
      priority: "otp",
    });

    if (!mailRes.success) {
      await clearOtpCooldownAfterMailError("account_delete", authEmail);
      return res.status(503).json({
        success: false,
        error: "Impossibile inviare il codice di conferma al momento. Riprova tra qualche secondo.",
      });
    }

    return res.json({
      success: true,
      expiresInSec: issued.expiresInSec,
      retryAfterSec: issued.retryAfterSec,
      cooldownSec: issued.retryAfterSec,
    });
  } catch (err: any) {
    console.error("[Account Delete OTP] Error:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: "Errore interno durante l'invio del codice di conferma.",
    });
  }
});

// Endpoint to test SMTP configuration in real-time (platform admin only via env var)
app.post("/api/smtp/test", requireAuth, async (req: AuthenticatedRequest, res) => {
  const adminEmail = sanitizeEnv(process.env.PLATFORM_ADMIN_EMAIL).toLowerCase();
  const callerEmail = (req.authUser?.email || "").trim().toLowerCase();
  if (!adminEmail || !callerEmail || callerEmail !== adminEmail) {
    return res.status(403).json({ success: false, error: "Operazione riservata esclusivamente all'amministratore della piattaforma." });
  }

  const rl = checkRateLimit(`smtp_test:${req.authUser!.uid}`, 5, 15 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: `Troppi test ravvicinati. Riprova tra ${rl.retryAfterSec} secondi.` });
  }

  const smtpHost = sanitizeEnv(process.env.MAIL_HOST) || "smtppro.zoho.eu";
  const smtpPort = process.env.MAIL_PORT ? parseInt(sanitizeEnv(process.env.MAIL_PORT), 10) : 465;
  const smtpUsername = sanitizeEnv(process.env.MAIL_USERNAME);
  const smtpPassword = sanitizeEnv(process.env.MAIL_PASSWORD);
  const smtpFromName = sanitizeEnv(process.env.MAIL_FROM_NAME) || "SforbiciaSmart Test";
  const smtpFromAddr = sanitizeEnv(process.env.MAIL_FROM_ADDRESS) || sanitizeEnv(process.env.MAIL_FROM_ADDR) || smtpUsername;
  const target = callerEmail;

  if (!smtpHost || !smtpUsername || !smtpPassword) {
    return res.status(400).json({ success: false, error: "Credenziali SMTP non configurate sul server." });
  }

  const port = smtpPort || 465;
  console.log(`[SMTP TEST] Verification starting for admin ${target}`);

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost.trim(),
      port: port,
      secure: port === 465,
      auth: {
        user: smtpUsername.trim(),
        pass: smtpPassword.trim()
      },
      tls: {
        minVersion: "TLSv1.2",
        rejectUnauthorized: true
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000
    });

    await transporter.verify();

    const fromName = smtpFromName || "SforbiciaSmart Test";
    const fromHeader = `"${fromName}" <${smtpUsername.trim()}>`;

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 550px; margin: 0 auto; padding: 30px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff;">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #10b981; margin: 0; font-size: 24px; font-weight: 700;">✓ Connessione SMTP Riuscita!</h2>
          <p style="color: #64748b; font-size: 14px; margin-top: 5px;">Il test di connessione per SforbiciaSmart è stato superato.</p>
        </div>
        <p style="font-size: 13px; color: #475569; line-height: 1.5;">Le notifiche automatiche (recupero password, benvenuto, conferma GDPR, promemoria e recensioni) sono operative tramite TLS sicuro.</p>
        <div style="font-size: 11px; color: #94a3b8; text-align: center; margin-top: 25px; border-top: 1px solid #f1f5f9; padding-top: 15px;">
          Inviato dal server SforbiciaSmart il ${new Date().toLocaleString("it-IT")}
        </div>
      </div>
    `;

    await transporter.sendMail({
      from: fromHeader,
      replyTo: (smtpFromAddr || smtpUsername).trim(),
      to: target,
      subject: "✓ SforbiciaSmart - Test di Connessione SMTP Riuscito!",
      html,
      text: "Test di connessione SMTP SforbiciaSmart superato con successo."
    });

    console.log(`[SMTP TEST] Successfully verified and test email dispatched to ${target}`);
    return res.json({ success: true, message: "Connessione SMTP verificata e email di test inviata all'amministratore!" });
  } catch (err: any) {
    console.error("[SMTP TEST] Connection check or email dispatch failed:", err?.message || err);
    return res.status(502).json({
      success: false,
      error: "Verifica connessione SMTP non riuscita. Controlla le credenziali Zoho nelle variabili ambiente del server."
    });
  }
});

// Auth: Recupero Password (Forgot Password) via Zoho Mail SMTP (rate-limited, anti-enumeration)
app.post("/api/auth/forgot-password", async (req, res) => {
  const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!rawEmail || !emailRegex.test(rawEmail)) {
    return res.status(400).json({ success: false, error: "Inserisci un indirizzo email valido." });
  }

  const clientIp = getClientIp(req);
  const ipLimit = checkRateLimit(`forgot_ip:${clientIp}`, 10, 15 * 60 * 1000);
  const emailLimit = checkRateLimit(`forgot_email:${rawEmail}`, 3, 15 * 60 * 1000);
  if (!ipLimit.allowed || !emailLimit.allowed) {
    return res.status(429).json({
      success: false,
      error: "Hai effettuato troppi tentativi ravvicinati. Attendi qualche minuto prima di riprovare."
    });
  }

  const genericOkMessage = "Se l'indirizzo email è registrato su SforbiciaSmart, riceverai a breve il link per reimpostare la password.";

  try {
    let resetLink = "";
    try {
      resetLink = await getAuth().generatePasswordResetLink(rawEmail);
    } catch (adminError: any) {
      // Do NOT send any email or bogus fallback link if the account does not exist or link cannot be generated
      console.warn("[Forgot Password] Skipping email dispatch (account not found or link unavailable):", adminError?.code || adminError?.message);
      return res.json({ success: true, message: genericOkMessage });
    }

    if (!resetLink) {
      return res.json({ success: true, message: genericOkMessage });
    }

    const safeEmail = escapeHtmlStr(rawEmail);
    const safeLink = escapeHtmlStr(resetLink);

    const emailHtml = `
      <div style="font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
        <div style="text-align: center; margin-bottom: 24px; padding-bottom: 24px; border-bottom: 1px solid #f1f5f9;">
          <h2 style="color: #1a3a8f; margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px;">SforbiciaSmart</h2>
          <p style="color: #64748b; font-size: 13px; margin: 4px 0 0 0; font-weight: 600; text-transform: uppercase;">IL GESTIONALE INTELLIGENTE PER IL TUO SALONE</p>
        </div>
        <div style="color: #334155; line-height: 1.6; font-size: 15px;">
          <p style="font-weight: 700; font-size: 18px; color: #1e293b; margin-top: 0;">Ripristino della Password</p>
          <p>Abbiamo ricevuto una richiesta di ripristino della password per il tuo account associato a <strong>${safeEmail}</strong>.</p>
          <p>Clicca sul pulsante qui sotto per reimpostare la tua password in sicurezza. Se non sei stato tu a richiederlo, ignora pure questa email.</p>
          
          <div style="text-align: center; margin: 32px 0;">
            <a href="${safeLink}" style="background-color: #1a3a8f; color: #ffffff; padding: 14px 32px; text-decoration: none; font-size: 14px; font-weight: 700; border-radius: 10px; display: inline-block; box-shadow: 0 4px 10px rgba(26, 58, 143, 0.2);">Ripristina Password</a>
          </div>
          
          <p style="font-size: 12px; color: #64748b; background-color: #f8fafc; padding: 12px; border-radius: 8px; border: 1px dashed #e2e8f0; word-break: break-all;">
            Se il pulsante sopra non funziona, copia e incolla questo indirizzo nel tuo browser:<br>
            <a href="${safeLink}" style="color: #1a3a8f; text-decoration: underline; font-family: monospace; display: block; margin-top: 6px;">${safeLink}</a>
          </p>
        </div>
        <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 12px; line-height: 1.5;">
          <p style="margin: 0;">Questa email è stata inviata da SforbiciaSmart con Zoho Mail SMTP sicuro.</p>
          <p style="margin: 4px 0 0 0;">&copy; ${new Date().getFullYear()} SforbiciaSmart. Tutti i diritti riservati.</p>
        </div>
      </div>
    `;

    await sendEmailViaZoho({
      to: rawEmail,
      subject: "Ripristina la tua password - SforbiciaSmart",
      html: emailHtml,
      text: `Ripristina la tua password di SforbiciaSmart copiando questo link nel browser: ${resetLink}`
    });

    return res.json({ success: true, message: genericOkMessage });
  } catch (error: any) {
    console.error("Error in forgot-password API:", error);
    return res.status(500).json({ success: false, error: "Errore durante l'invio dell'email di recupero." });
  }
});

// Auth: Completamento Registrazione (Welcome Email) via Zoho Mail SMTP (authenticated user's own email only)
app.post("/api/auth/send-welcome-email", requireAuth, async (req: AuthenticatedRequest, res) => {
  const authEmail = (req.authUser?.email || "").trim().toLowerCase();
  const authUid = req.authUser?.uid || "";
  if (!authEmail || !authUid) {
    return res.status(400).json({ success: false, error: "Email dell'account autenticato non disponibile." });
  }

  const rl = checkRateLimit(`welcome:${authUid}`, 2, 60 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Email di benvenuto già inviata di recente." });
  }

  try {
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const firstName = escapeHtmlStr((rawName ? rawName.split(" ")[0] : "Professionista").slice(0, 60));
    const targetUrl = resolvePublicAppUrl(req);
    const safeTargetUrl = escapeHtmlStr(targetUrl);

    const emailHtml = `
      <div style="font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
        <div style="text-align: center; margin-bottom: 24px; padding-bottom: 24px; border-bottom: 1px solid #f1f5f9;">
          <h2 style="color: #1a3a8f; margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px;">SforbiciaSmart</h2>
          <p style="color: #64748b; font-size: 13px; margin: 4px 0 0 0; font-weight: 600; text-transform: uppercase;">IL GESTIONALE INTELLIGENTE PER IL TUO SALONE</p>
        </div>
        <div style="color: #334155; line-height: 1.6; font-size: 15px;">
          <p style="font-weight: 700; font-size: 18px; color: #1e293b; margin-top: 0;">Benvenuto ${firstName}! 🎉</p>
          <p>Grazie per aver completato l'iscrizione a <strong>SforbiciaSmart</strong>!</p>
          <p>Il tuo spazio di lavoro professionale è ora pronto per essere utilizzato. Da oggi potrai ottimizzare la gestione dei tuoi saloni, l'agenda degli appuntamenti, il team e la fidelizzazione dei tuoi clienti in modo semplice ed efficiente.</p>
          
          <div style="background-color: #f8fafc; border: 1px solid #f1f5f9; padding: 20px; border-radius: 12px; margin: 24px 0;">
            <p style="margin: 0 0 12px 0; font-weight: 700; color: #1e293b; font-size: 14px;">🚀 Muovi i tuoi primi passi:</p>
            <ul style="margin: 0; padding-left: 20px; font-size: 13.5px; color: #475569; line-height: 1.7;">
              <li style="margin-bottom: 8px;">Configura la tua sede e i servizi nel menu <strong>Servizi</strong></li>
              <li style="margin-bottom: 8px;">Aggiungi i collaboratori del tuo team nella sezione <strong>Team</strong></li>
              <li style="margin-bottom: 8px;">Inizia a registrare gli appuntamenti nell'<strong>Agenda</strong></li>
              <li style="margin-bottom: 0;">Gestisci sedi, team, report e il tuo piano di abbonamento in qualsiasi momento dalla tua area account web su <strong>${safeTargetUrl}</strong></li>
            </ul>
          </div>
          
          <div style="background-color: #eef2ff; border: 1px solid #c7d2fe; padding: 16px 20px; border-radius: 12px; margin: 20px 0;">
            <p style="margin: 0 0 6px 0; font-weight: 700; color: #1a3a8f; font-size: 13.5px;">📱 Il tuo indirizzo email di accesso (anche su App Mobile)</p>
            <p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 700; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">${escapeHtmlStr(authEmail)}</p>
            <p style="margin: 0; font-size: 12.5px; color: #334155; line-height: 1.5;">Sull'app mobile puoi accedere in un attimo con questa email scegliendo <strong>Codice via Email (6 cifre, senza password)</strong> oppure impostando una password dalle <strong>Impostazioni Account</strong> sul web.</p>
          </div>

          <p>Il tuo account cloud si sincronizza automaticamente tra web e smartphone. Se hai domande, <strong>SforbiciaSmart AI Coach</strong> è sempre pronto a guidarti in chat gratuitamente.</p>
          
          <div style="text-align: center; margin: 32px 0;">
            <a href="${safeTargetUrl}" style="background-color: #1a3a8f; color: #ffffff; padding: 14px 32px; text-decoration: none; font-size: 14px; font-weight: 700; border-radius: 10px; display: inline-block; box-shadow: 0 4px 10px rgba(26, 58, 143, 0.2);">Accedi al tuo Account Web</a>
          </div>
        </div>
        <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 12px; line-height: 1.5;">
          <p style="margin: 0;">SforbiciaSmart - Eleviamo il successo dei barbieri e acconciatori.</p>
          <p style="margin: 4px 0 0 0;">&copy; ${new Date().getFullYear()} SforbiciaSmart. Tutti i diritti riservati.</p>
        </div>
      </div>
    `;

    try {
      await sendEmailViaZoho({
        to: authEmail,
        subject: "Benvenuto su SforbiciaSmart! Completamento Registrazione 🎉",
        html: emailHtml,
        text: `Benvenuto su SforbiciaSmart! La tua email di accesso è ${authEmail}. Sull'app mobile puoi accedere subito con questa email tramite Codice via Email (6 cifre) o password.`
      });
      return res.json({ success: true, message: "Email di benvenuto inviata con successo!" });
    } catch (emailErr: any) {
      console.warn("[SMTP Warn] Impossibile inviare l'email di benvenuto:", emailErr.message || emailErr);
      return res.json({ 
        success: true, 
        emailSent: false, 
        warning: "L'account è stato creato con successo, ma l'email di benvenuto non è stata recapitata al momento." 
      });
    }
  } catch (error: any) {
    console.error("Error sending welcome email API:", error);
    return res.status(500).json({ success: false, error: "Errore generico durante l'invio dell'email di benvenuto." });
  }
});

// Auth: Invio Email di Verifica Account con Bottone di Conferma
app.post("/api/auth/send-verification-email", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { email, uid, name, appUrl } = req.body;
  if (!email || !uid) {
    return res.status(400).json({ success: false, error: "Email e UID utente sono obbligatori." });
  }
  if (req.authUser?.uid !== String(uid).trim()) {
    return res.status(403).json({ success: false, error: "Non autorizzato a richiedere la verifica per un altro account." });
  }

  const rl = checkRateLimit(`verify_email:${req.authUser!.uid}`, 5, 60 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Hai già richiesto diverse email di verifica. Attendi qualche minuto prima di riprovare." });
  }

  try {
    const cleanEmail = (req.authUser?.email || email).trim().toLowerCase();
    const cleanUid = uid.trim();
    const firstName = escapeHtmlStr((name ? String(name).split(" ")[0] : "Professionista").slice(0, 60));

    // 1. Generate secure HMAC token valid for 14 days
    const secret = getVerificationSecret();
    const timestamp = Date.now();
    const signature = crypto.createHmac("sha256", secret).update(`${cleanUid}:${cleanEmail}:${timestamp}`).digest("hex");
    const token = Buffer.from(JSON.stringify({ uid: cleanUid, email: cleanEmail, ts: timestamp, sig: signature })).toString("base64url");

    // 2. Resolve Public App URL / Verification Link safely
    const baseOrigin = resolvePublicAppUrl(req, typeof appUrl === "string" ? appUrl : undefined);
    const verifyUrl = `${baseOrigin}/?verify_token=${token}`;
    const safeVerifyUrl = escapeHtmlStr(verifyUrl);
    const safeCleanEmail = escapeHtmlStr(cleanEmail);

    const emailHtml = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 20px; background-color: #ffffff; box-shadow: 0 4px 14px rgba(0,0,0,0.03);">
        <div style="text-align: center; margin-bottom: 26px; padding-bottom: 22px; border-bottom: 1px solid #f1f5f9;">
          <h2 style="color: #1a3a8f; margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px;">SforbiciaSmart</h2>
          <p style="color: #64748b; font-size: 12px; margin: 4px 0 0 0; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Verifica Ufficiale dell'Account</p>
        </div>
        
        <div style="color: #334155; line-height: 1.6; font-size: 15px;">
          <p style="font-weight: 700; font-size: 18px; color: #0f172a; margin-top: 0;">Ciao ${firstName}! 👋</p>
          <p>Abbiamo quasi finito di preparare tutto per il tuo salone. Per garantire la massima sicurezza del tuo account e dei dati dei tuoi clienti, conferma il tuo indirizzo email cliccando sul pulsante qui sotto:</p>
          
          <div style="text-align: center; margin: 34px 0;">
            <a href="${safeVerifyUrl}" style="background-color: #1a3a8f; color: #ffffff; padding: 15px 36px; text-decoration: none; font-size: 15px; font-weight: 700; border-radius: 12px; display: inline-block; box-shadow: 0 4px 12px rgba(26, 58, 143, 0.25);">✓ Verifica il mio Account</a>
          </div>
          
          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 14px 16px; border-radius: 12px; margin: 24px 0; font-size: 12px; color: #64748b;">
            <strong style="color: #0f172a; display: block; margin-bottom: 4px;">⏰ Ricorda:</strong>
            Hai a disposizione <strong>3 giorni di tempo</strong> dalla registrazione per confermare il tuo account e continuare a utilizzare tutte le funzionalità del gestionale senza interruzioni.
          </div>

          <p style="font-size: 12px; color: #64748b; word-break: break-all; margin-top: 24px;">
            Se il pulsante sopra non funziona, copia e incolla questo indirizzo direttamente nella barra del browser:<br>
            <a href="${safeVerifyUrl}" style="color: #1a3a8f; text-decoration: underline; font-family: monospace; display: block; margin-top: 6px;">${safeVerifyUrl}</a>
          </p>
        </div>

        <div style="margin-top: 36px; padding-top: 20px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 11.5px; line-height: 1.5;">
          <p style="margin: 0;">Questa email è stata generata automaticamente per l'account ${safeCleanEmail}.</p>
          <p style="margin: 4px 0 0 0;">&copy; ${new Date().getFullYear()} SforbiciaSmart. Tutti i diritti riservati.</p>
        </div>
      </div>
    `;

    // 3. Dispatch email via Zoho Mail SMTP
    const mailResult = await sendEmailViaZoho({
      to: cleanEmail,
      subject: "Verifica il tuo Account - SforbiciaSmart",
      html: emailHtml,
      text: `Verifica il tuo account SforbiciaSmart cliccando su questo link: ${verifyUrl}`
    });

    return res.json({ 
      success: true, 
      simulated: mailResult?.simulated || false,
      sentAt: new Date().toISOString(),
      message: "Email di verifica inviata con successo! Controlla la tua casella di posta." 
    });
  } catch (err: any) {
    console.error("[Verification Email Error]:", err);
    return res.status(500).json({ success: false, error: err.message || "Impossibile inviare l'email di verifica." });
  }
});

// Auth: Callback di Conferma Verifica Account (chiamata dal link email o dal client)
app.post("/api/auth/verify-email", async (req, res) => {
  const { token } = req.body;
  if (!token || typeof token !== "string") {
    return res.status(400).json({ success: false, error: "Token di verifica mancante." });
  }

  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const payload = JSON.parse(raw);
    const { uid, email, ts, sig } = payload;

    if (!uid || !email || !ts || !sig || typeof sig !== "string") {
      return res.status(400).json({ success: false, error: "Formato del token non valido." });
    }

    // Verify HMAC signature using constant-time comparison
    const secret = getVerificationSecret();
    const expectedSig = crypto.createHmac("sha256", secret).update(`${uid}:${email}:${ts}`).digest("hex");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return res.status(400).json({ success: false, error: "Firma di sicurezza del token non valida o manomessa." });
    }

    // Check expiration: valid for 14 days
    const maxAge = 14 * 24 * 60 * 60 * 1000;
    if (Date.now() - Number(ts) > maxAge) {
      return res.status(400).json({ success: false, error: "Il link di verifica è scaduto. Richiedine uno nuovo dalle impostazioni del tuo account." });
    }

    const verifiedAt = new Date().toISOString();

    try {
      const db = getAdminDb();
      await db.collection("users").doc(uid).set(
        {
          uid,
          email,
          emailVerified: true,
          emailVerifiedAt: verifiedAt,
        },
        { merge: true }
      );
      await getAuth().updateUser(uid, { emailVerified: true }).catch(() => {});
    } catch (adminErr: any) {
      console.error("[Email Verify Admin Write Error]:", adminErr?.message || adminErr);
      return res.status(500).json({ success: false, error: "Errore nel salvataggio della verifica sul database." });
    }

    return res.json({
      success: true,
      uid,
      email,
      verifiedAt,
      message: "Account verificato con successo! Ora hai accesso completo a tutte le funzionalità di SforbiciaSmart."
    });
  } catch (err: any) {
    console.error("[Email Verification Processing Error]:", err);
    return res.status(500).json({ success: false, error: "Errore durante la verifica dell'account. Il token potrebbe essere danneggiato." });
  }
});

// ==========================================
// SECURE RECEPTIONIST ACCOUNT MANAGEMENT (ADMIN SDK — STRICT OWNER ONLY)
// ==========================================

async function verifyStrictOwnerCaller(callerUid: string, callerEmail?: string): Promise<boolean> {
  if (!callerUid) return false;
  try {
    const db = getAdminDb();
    const userSnap = await db.collection("users").doc(callerUid).get();
    if (userSnap.exists) {
      const u = userSnap.data() || {};
      const uRole = String(u.role || "").trim().toLowerCase();
      if (uRole === "receptionist" || uRole === "operator") return false;
      if (u.tenant_id && u.tenant_id !== callerUid) return false;
    }
    const teamUidSnap = await db.collection("team").doc(callerUid).get();
    if (teamUidSnap.exists) {
      const t = teamUidSnap.data() || {};
      if (t.ownerId && t.ownerId !== callerUid) return false;
    }
    if (callerEmail) {
      const cleanCallerEmail = callerEmail.trim().toLowerCase();
      const teamEmailSnap = await db.collection("team").doc(cleanCallerEmail).get();
      if (teamEmailSnap.exists) {
        const t = teamEmailSnap.data() || {};
        if (t.ownerId && t.ownerId !== callerUid) return false;
      }
    }
    return true;
  } catch (err: any) {
    console.error("[verifyStrictOwnerCaller] Error:", err?.message || err);
    return false;
  }
}

const handleStaffAccountUpsert = async (req: AuthenticatedRequest, res: any) => {
  const ownerUid = req.authUser?.uid || "";
  const ownerEmail = (req.authUser?.email || "").trim().toLowerCase();

  try {
    const isOwner = await verifyStrictOwnerCaller(ownerUid, ownerEmail);
    if (!isOwner) {
      return res.status(403).json({
        success: false,
        error: "Solo il Titolare può creare o modificare gli account del team.",
      });
    }

    const db = getAdminDb();
    const adminAuth = getAuth();

    // Verify subscription plan allows Receptionist & Operator accounts (Pro, Elite AI, or VIP Unlimited)
    const settingsSnap = await db.collection("business_settings").doc(ownerUid).get();
    const userPlan = String(settingsSnap.data()?.userPlan || "free").toLowerCase();
    if (!["pro", "elite_ai", "unlimited"].includes(userPlan)) {
      return res.status(403).json({
        success: false,
        error: "Gli account dedicati Receptionist e Operatore sono riservati ai piani Pro ed Elite AI.",
      });
    }

    const {
      memberId,
      existingUid,
      oldEmail,
      name,
      role,
      accountType,
      email,
      password,
      phone,
      salonIds,
      permissions,
    } = req.body || {};

    const cleanAccountType: "receptionist" | "operator" =
      accountType === "operator" ? "operator" : "receptionist";
    const accountLabel = cleanAccountType === "operator" ? "Operatore" : "Receptionist";

    const cleanName = typeof name === "string" ? name.trim().slice(0, 128) : "";
    const rawRole = typeof role === "string" ? role.trim().slice(0, 128) : "";
    const resolvedDisplayRole =
      cleanAccountType === "receptionist"
        ? "Receptionist"
        : rawRole && rawRole.toLowerCase() !== "receptionist" && rawRole.toLowerCase() !== "amministratore"
        ? rawRole
        : "Operatore";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase().slice(0, 128) : "";
    const cleanPassword = typeof password === "string" ? password.trim() : "";
    const cleanPhone = typeof phone === "string" ? phone.trim().slice(0, 32) : "";
    const cleanMemberId = typeof memberId === "string" ? memberId.trim().slice(0, 128) : "";
    const cleanExistingUid = typeof existingUid === "string" ? existingUid.trim().slice(0, 128) : "";
    const cleanOldEmail = typeof oldEmail === "string" ? oldEmail.trim().toLowerCase().slice(0, 128) : "";

    if (!cleanName) {
      return res.status(400).json({ success: false, error: "Il nome del collaboratore è obbligatorio." });
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: `Inserisci un indirizzo Email valido per l'account ${accountLabel}.` });
    }
    if (cleanEmail === ownerEmail) {
      return res.status(400).json({
        success: false,
        error: `Non puoi usare la stessa email del Titolare per creare un account ${accountLabel}.`,
      });
    }
    if (cleanPassword && (cleanPassword.length < 6 || cleanPassword.length > 128)) {
      return res.status(400).json({
        success: false,
        error: "La password deve contenere tra 6 e 128 caratteri.",
      });
    }

    const cleanSalonIds: string[] = Array.isArray(salonIds)
      ? Array.from(
          new Set(
            salonIds
              .filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0 && id.trim().length <= 128)
              .map((id: string) => id.trim())
          )
        ).slice(0, 100)
      : [];

    if (cleanSalonIds.length === 0) {
      return res.status(400).json({ success: false, error: "Seleziona almeno una sede operativa." });
    }

    // Operators strictly have zero elevated receptionist permissions (no Excel export, no inventory/services edits, no Look AI)
    const cleanPermissions =
      cleanAccountType === "receptionist"
        ? {
            canExportExcel: Boolean(permissions?.canExportExcel),
            canManageInventory: Boolean(permissions?.canManageInventory),
            canManageServices: Boolean(permissions?.canManageServices),
            canUseLookStudio: Boolean(permissions?.canUseLookStudio),
          }
        : {
            canExportExcel: false,
            canManageInventory: false,
            canManageServices: false,
            canUseLookStudio: false,
          };

    // Helper to prove an existing Firebase Auth UID strictly belongs to this owner's team (prevents cross-tenant takeover)
    const verifyStaffOwnership = async (candidateUid: string, candidateEmail: string): Promise<{ allowed: boolean; reason?: string }> => {
      if (!candidateUid || candidateUid === ownerUid) {
        return { allowed: false, reason: "Non puoi modificare l'account del Titolare da questa sezione." };
      }
      const [bizSnap, userSnap, teamUidSnap, teamEmailSnap] = await Promise.all([
        db.collection("business_settings").doc(candidateUid).get(),
        db.collection("users").doc(candidateUid).get(),
        db.collection("team").doc(candidateUid).get(),
        candidateEmail ? db.collection("team").doc(candidateEmail).get() : Promise.resolve(null),
      ]);

      if (bizSnap.exists) {
        return { allowed: false, reason: "Questa email appartiene già a un Titolare SforbiciaSmart. Usa un indirizzo email dedicato." };
      }

      const userData = userSnap.exists ? userSnap.data() : null;
      const teamUidData = teamUidSnap.exists ? teamUidSnap.data() : null;
      const teamEmailData = teamEmailSnap && teamEmailSnap.exists ? teamEmailSnap.data() : null;

      if (userData?.tenant_id && userData.tenant_id !== ownerUid) {
        return { allowed: false, reason: "Questa email è già associata a un altro salone." };
      }
      if (teamUidData?.ownerId && teamUidData.ownerId !== ownerUid) {
        return { allowed: false, reason: "Questa email è già associata a un altro salone." };
      }
      if (teamEmailData?.ownerId && teamEmailData.ownerId !== ownerUid) {
        return { allowed: false, reason: "Questa email è già associata a un altro salone." };
      }

      const userRoleLower = String(userData?.role || "").toLowerCase();
      const ownedByCaller =
        (userData?.tenant_id === ownerUid && (userRoleLower === "receptionist" || userRoleLower === "operator")) ||
        teamUidData?.ownerId === ownerUid ||
        teamEmailData?.ownerId === ownerUid;

      if (!ownedByCaller) {
        return {
          allowed: false,
          reason: `Questa email è già registrata su un altro account SforbiciaSmart. Usa un indirizzo email dedicato per l'account ${accountLabel}.`,
        };
      }
      return { allowed: true };
    };

    let foundAuthByEmail: any = null;
    try {
      foundAuthByEmail = await adminAuth.getUserByEmail(cleanEmail);
    } catch (err: any) {
      if (err?.code !== "auth/user-not-found") {
        throw err;
      }
    }

    let targetUid = "";
    let createdNewAuth = false;
    let passwordUpdated = false;

    // Case 1: Editing an existing staff account whose email changed
    if (cleanExistingUid && !foundAuthByEmail) {
      const ownership = await verifyStaffOwnership(cleanExistingUid, cleanOldEmail || cleanEmail);
      if (!ownership.allowed) {
        return res.status(409).json({ success: false, error: ownership.reason });
      }
      try {
        await adminAuth.getUser(cleanExistingUid);
        const updatePayload: Record<string, any> = {
          email: cleanEmail,
          displayName: cleanName,
          emailVerified: true,
          disabled: false,
        };
        if (cleanPassword) {
          updatePayload.password = cleanPassword;
          passwordUpdated = true;
        }
        await adminAuth.updateUser(cleanExistingUid, updatePayload);
        await adminAuth.revokeRefreshTokens(cleanExistingUid);
        targetUid = cleanExistingUid;
      } catch (err: any) {
        if (err?.code !== "auth/user-not-found") {
          throw err;
        }
      }
    }

    // Case 2: Auth account with this email already exists
    if (!targetUid && foundAuthByEmail) {
      const ownership = await verifyStaffOwnership(foundAuthByEmail.uid, cleanEmail);
      if (!ownership.allowed) {
        return res.status(409).json({ success: false, error: ownership.reason });
      }
      targetUid = foundAuthByEmail.uid;
      const updatePayload: Record<string, any> = {
        displayName: cleanName,
        emailVerified: true,
        disabled: false,
      };
      if (cleanPassword) {
        updatePayload.password = cleanPassword;
        passwordUpdated = true;
      }
      await adminAuth.updateUser(targetUid, updatePayload);
      if (cleanPassword) {
        await adminAuth.revokeRefreshTokens(targetUid);
      }
    }

    // Case 3: Brand new Staff Auth account (new member or promoted collaborator)
    if (!targetUid) {
      if (!cleanPassword) {
        return res.status(400).json({
          success: false,
          error: `La Password di Accesso (minimo 6 caratteri) è obbligatoria per creare l'account ${accountLabel}.`,
        });
      }
      const created = await adminAuth.createUser({
        email: cleanEmail,
        password: cleanPassword,
        displayName: cleanName,
        emailVerified: true,
      });
      targetUid = created.uid;
      createdNewAuth = true;
      passwordUpdated = true;
    }

    const nowIso = new Date().toISOString();
    const teamPayload = {
      name: cleanName,
      role: resolvedDisplayRole,
      accountType: cleanAccountType,
      portalAccess: true,
      phone: cleanPhone,
      email: cleanEmail,
      salonIds: cleanSalonIds,
      ownerId: ownerUid,
      uid: targetUid,
      permissions: cleanPermissions,
      updatedAt: nowIso,
    };

    const existingUserSnap = await db.collection("users").doc(targetUid).get();
    const userPayload: Record<string, any> = {
      uid: targetUid,
      name: cleanName,
      email: cleanEmail,
      role: cleanAccountType,
      tenant_id: ownerUid,
      emailVerified: true,
      emailVerifiedAt: existingUserSnap.data()?.emailVerifiedAt || nowIso,
      createdAt: existingUserSnap.data()?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const batch = db.batch();
    batch.set(db.collection("users").doc(targetUid), userPayload, { merge: true });
    batch.set(db.collection("team").doc(cleanEmail), teamPayload);
    batch.set(db.collection("team").doc(targetUid), teamPayload);

    // Clean up obsolete team document IDs (e.g., if promoted from auto-ID or if email changed)
    const staleIds = new Set<string>();
    if (cleanMemberId && cleanMemberId !== cleanEmail && cleanMemberId !== targetUid) {
      staleIds.add(cleanMemberId);
    }
    if (cleanOldEmail && cleanOldEmail !== cleanEmail && cleanOldEmail !== targetUid) {
      staleIds.add(cleanOldEmail);
    }
    for (const staleId of staleIds) {
      const staleSnap = await db.collection("team").doc(staleId).get();
      if (staleSnap.exists && staleSnap.data()?.ownerId === ownerUid) {
        batch.delete(db.collection("team").doc(staleId));
      }
    }

    await batch.commit();

    return res.json({
      success: true,
      uid: targetUid,
      accountType: cleanAccountType,
      created: createdNewAuth,
      passwordUpdated,
      message: createdNewAuth
        ? `Account ${accountLabel} creato e pronto per l'accesso.`
        : passwordUpdated
        ? `Account ${accountLabel} aggiornato: nuova password attiva e sessioni precedenti disconnesse.`
        : `Profilo ${accountLabel} aggiornato con successo.`,
    });
  } catch (err: any) {
    console.error("[Staff Account Upsert Error]:", err?.code || "", err?.message || err);
    if (err?.code === "auth/email-already-exists") {
      return res.status(409).json({
        success: false,
        error: "Questo indirizzo email è già in uso su un altro account.",
      });
    }
    if (err?.code === "auth/invalid-password") {
      return res.status(400).json({
        success: false,
        error: "La password non rispetta i requisiti minimi (almeno 6 caratteri).",
      });
    }
    return res.status(500).json({
      success: false,
      error: "Errore durante il salvataggio dell'account collaboratore. Riprova tra poco.",
    });
  }
};

app.post("/api/team/receptionist/upsert", requireAuth, handleStaffAccountUpsert);
app.post("/api/team/staff-account/upsert", requireAuth, handleStaffAccountUpsert);

const handleStaffAccountDelete = async (req: AuthenticatedRequest, res: any) => {
  const ownerUid = req.authUser?.uid || "";
  const ownerEmail = (req.authUser?.email || "").trim().toLowerCase();

  try {
    const isOwner = await verifyStrictOwnerCaller(ownerUid, ownerEmail);
    if (!isOwner) {
      return res.status(403).json({
        success: false,
        error: "Solo il Titolare può rimuovere o revocare gli account del team.",
      });
    }

    const db = getAdminDb();
    const adminAuth = getAuth();

    const { memberId, uid, email, revokeAuthOnly } = req.body || {};
    const cleanMemberId = typeof memberId === "string" ? memberId.trim().slice(0, 128) : "";
    const cleanUidParam = typeof uid === "string" ? uid.trim().slice(0, 128) : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase().slice(0, 128) : "";

    if (!cleanMemberId && !cleanUidParam && !cleanEmail) {
      return res.status(400).json({ success: false, error: "Identificativo collaboratore mancante." });
    }

    // Collect verified team documents strictly belonging to ownerUid
    const candidateTeamIds = Array.from(new Set([cleanMemberId, cleanEmail, cleanUidParam].filter(Boolean)));
    const verifiedTeamIdsToDelete = new Set<string>();
    let resolvedUid = "";
    let resolvedEmail = cleanEmail;

    for (const docId of candidateTeamIds) {
      const snap = await db.collection("team").doc(docId).get();
      if (snap.exists && snap.data()?.ownerId === ownerUid) {
        verifiedTeamIdsToDelete.add(docId);
        const d = snap.data()!;
        if (d.uid && typeof d.uid === "string" && !resolvedUid) {
          resolvedUid = d.uid.trim();
        }
        if (d.email && typeof d.email === "string" && !resolvedEmail) {
          resolvedEmail = d.email.trim().toLowerCase();
        }
      }
    }

    // Also query by email within this ownerId in case a doc had an auto-ID
    if (resolvedEmail) {
      const qSnap = await db
        .collection("team")
        .where("ownerId", "==", ownerUid)
        .where("email", "==", resolvedEmail)
        .get();
      qSnap.forEach((docSnap) => {
        verifiedTeamIdsToDelete.add(docSnap.id);
        const d = docSnap.data();
        if (d.uid && typeof d.uid === "string" && !resolvedUid) {
          resolvedUid = d.uid.trim();
        }
      });
    }

    if (!resolvedUid && cleanUidParam) {
      const uSnap = await db.collection("users").doc(cleanUidParam).get();
      if (uSnap.exists && uSnap.data()?.tenant_id === ownerUid) {
        resolvedUid = cleanUidParam;
      }
    }

    if (!resolvedUid && resolvedEmail && verifiedTeamIdsToDelete.size > 0) {
      try {
        const authUser = await adminAuth.getUserByEmail(resolvedEmail);
        if (authUser && authUser.uid !== ownerUid) {
          const [bizSnap, uSnap, tSnap] = await Promise.all([
            db.collection("business_settings").doc(authUser.uid).get(),
            db.collection("users").doc(authUser.uid).get(),
            db.collection("team").doc(authUser.uid).get(),
          ]);
          const belongsToOther =
            bizSnap.exists ||
            (uSnap.exists && uSnap.data()?.tenant_id && uSnap.data()?.tenant_id !== ownerUid) ||
            (tSnap.exists && tSnap.data()?.ownerId && tSnap.data()?.ownerId !== ownerUid);
          if (!belongsToOther) {
            resolvedUid = authUser.uid;
          }
        }
      } catch (err: any) {
        if (err?.code !== "auth/user-not-found") {
          console.warn("[Receptionist Delete] getUserByEmail warning:", err?.message || err);
        }
      }
    }

    if (verifiedTeamIdsToDelete.size === 0 && !resolvedUid) {
      return res.status(404).json({
        success: false,
        error: "Collaboratore non trovato o non appartenente al tuo salone.",
      });
    }

    // Safety check before touching Firebase Auth or /users/{resolvedUid}
    let revokedAuth = false;
    let canDeleteUserDoc = false;

    if (resolvedUid && resolvedUid !== ownerUid) {
      const [bizSnap, uSnap, tUidSnap] = await Promise.all([
        db.collection("business_settings").doc(resolvedUid).get(),
        db.collection("users").doc(resolvedUid).get(),
        db.collection("team").doc(resolvedUid).get(),
      ]);

      const safeToRevoke =
        !bizSnap.exists &&
        (!uSnap.exists || uSnap.data()?.tenant_id === ownerUid) &&
        (!tUidSnap.exists || tUidSnap.data()?.ownerId === ownerUid);

      if (safeToRevoke) {
        if (tUidSnap.exists && tUidSnap.data()?.ownerId === ownerUid) {
          verifiedTeamIdsToDelete.add(resolvedUid);
        }
        if (uSnap.exists && uSnap.data()?.tenant_id === ownerUid) {
          canDeleteUserDoc = true;
        }
        try {
          await adminAuth.revokeRefreshTokens(resolvedUid);
          await adminAuth.deleteUser(resolvedUid);
          revokedAuth = true;
        } catch (authErr: any) {
          if (authErr?.code === "auth/user-not-found") {
            revokedAuth = true;
          } else {
            console.error("[Receptionist Delete Auth Error]:", authErr?.message || authErr);
            throw authErr;
          }
        }
      }
    }

    // Delete verified Firestore documents atomically
    const batch = db.batch();
    if (canDeleteUserDoc && resolvedUid) {
      batch.delete(db.collection("users").doc(resolvedUid));
    }

    if (revokeAuthOnly) {
      // Only remove the /team/{uid} mirror doc when demoting a Receptionist to a non-login role
      if (resolvedUid && verifiedTeamIdsToDelete.has(resolvedUid)) {
        batch.delete(db.collection("team").doc(resolvedUid));
      }
    } else {
      for (const docId of verifiedTeamIdsToDelete) {
        batch.delete(db.collection("team").doc(docId));
      }
    }

    await batch.commit();

    return res.json({
      success: true,
      revokedAuth,
      message: revokeAuthOnly
        ? "Accesso al portale revocato immediatamente."
        : "Collaboratore eliminato e accesso al portale revocato definitivamente.",
    });
  } catch (err: any) {
    console.error("[Staff Account Delete Error]:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: "Errore durante la revoca o eliminazione dell'account collaboratore. Riprova.",
    });
  }
};

app.post("/api/team/receptionist/delete", requireAuth, handleStaffAccountDelete);
app.post("/api/team/staff-account/delete", requireAuth, handleStaffAccountDelete);

function normalizeApplePrivateKey(raw: string): string {
  const cleaned = sanitizeEnv(raw);
  if (!cleaned) return "";

  const formatPemFromHeaders = (text: string): string | null => {
    const match = text.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
    if (!match) return null;
    const base64Body = match[1].replace(/\\n/g, "").replace(/\s+/g, "");
    if (!base64Body) return null;
    const chunks = base64Body.match(/.{1,64}/g) || [base64Body];
    return `-----BEGIN PRIVATE KEY-----\n${chunks.join("\n")}\n-----END PRIVATE KEY-----`;
  };

  // 1. Direct PEM (multiline, escaped \n, or space-collapsed single line)
  const directPem = formatPemFromHeaders(cleaned);
  if (directPem) return directPem;

  // 2. Base64-encoded full PEM
  try {
    const decoded = Buffer.from(cleaned.replace(/\s+/g, ""), "base64").toString("utf8").trim();
    const decodedPem = formatPemFromHeaders(decoded);
    if (decodedPem) return decodedPem;
  } catch {
    // Ignore invalid base64
  }

  // 3. Raw base64 PKCS#8 body pasted without BEGIN/END headers
  const compact = cleaned.replace(/\\n/g, "").replace(/\s+/g, "");
  if (/^[A-Za-z0-9+/=]{100,}$/.test(compact)) {
    const chunks = compact.match(/.{1,64}/g) || [compact];
    return `-----BEGIN PRIVATE KEY-----\n${chunks.join("\n")}\n-----END PRIVATE KEY-----`;
  }

  return cleaned.replace(/\\n/g, "\n");
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function buildAppleClientSecret(clientId: string): string | null {
  const teamId = sanitizeEnv(process.env.APPLE_TEAM_ID);
  const keyId = sanitizeEnv(process.env.APPLE_KEY_ID);
  const privateKeyPem = normalizeApplePrivateKey(process.env.APPLE_PRIVATE_KEY || "");

  if (!teamId || !keyId || !privateKeyPem || !clientId) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: teamId,
      iat: now,
      exp: now + 300, // 5-minute short-lived JWT
      aud: "https://appleid.apple.com",
      sub: clientId,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: privateKeyPem,
    dsaEncoding: "ieee-p1363",
  });

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

const ALLOWED_APPLE_WEB_REDIRECT_URIS = new Set([
  "https://sforbiciasmart.app/auth/apple/callback",
  "https://www.sforbiciasmart.app/auth/apple/callback",
  "https://fluted-cycling-tdzmz.firebaseapp.com/__/auth/handler",
]);

/**
 * Revokes a user's Sign in with Apple authorization token via Apple's official
 * /auth/token + /auth/revoke endpoints (required by App Store Guideline 5.1.1(v)).
 */
async function revokeAppleSignInToken(
  authorizationCode: string,
  clientType: "ios" | "web",
  redirectUri?: string
): Promise<{ attempted: boolean; revoked: boolean }> {
  const cleanCode = authorizationCode.trim();
  if (!cleanCode) return { attempted: false, revoked: false };

  const clientId =
    clientType === "ios"
      ? sanitizeEnv(process.env.APPLE_BUNDLE_ID) || sanitizeEnv(process.env.APPLE_SERVICES_ID)
      : sanitizeEnv(process.env.APPLE_SERVICES_ID) || sanitizeEnv(process.env.APPLE_BUNDLE_ID);

  if (!clientId) {
    console.warn("[Apple Revoke] APPLE_SERVICES_ID / APPLE_BUNDLE_ID non configurati. Revoca saltata.");
    return { attempted: false, revoked: false };
  }

  let clientSecret: string | null = null;
  try {
    clientSecret = buildAppleClientSecret(clientId);
  } catch (jwtErr: any) {
    console.error("[Apple Revoke] Errore firma client_secret Apple:", jwtErr?.message || jwtErr);
    return { attempted: true, revoked: false };
  }

  if (!clientSecret) {
    console.warn("[Apple Revoke] Credenziali APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_PRIVATE_KEY non configurate. Revoca saltata.");
    return { attempted: false, revoked: false };
  }

  try {
    // Step 1: Exchange authorization_code for refresh_token / access_token at official Apple endpoint
    const tokenParams = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: cleanCode,
      grant_type: "authorization_code",
    });

    if (clientType === "web" && redirectUri && ALLOWED_APPLE_WEB_REDIRECT_URIS.has(redirectUri)) {
      tokenParams.set("redirect_uri", redirectUri);
    }

    const tokenRes = await fetch("https://appleid.apple.com/auth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenParams.toString(),
    });

    if (!tokenRes.ok) {
      const errBody: any = await tokenRes.json().catch(() => ({}));
      console.warn(
        `[Apple Revoke] Scambio token Apple fallito con status ${tokenRes.status} (${errBody?.error || "unknown"}).`
      );
      return { attempted: true, revoked: false };
    }

    const tokenData: any = await tokenRes.json().catch(() => ({}));
    const tokenToRevoke: string = tokenData.refresh_token || tokenData.access_token || "";
    const tokenHint: string = tokenData.refresh_token ? "refresh_token" : "access_token";

    if (!tokenToRevoke) {
      console.warn("[Apple Revoke] Nessun refresh_token o access_token restituito da Apple.");
      return { attempted: true, revoked: false };
    }

    // Step 2: Revoke the token at official Apple /auth/revoke endpoint
    const revokeParams = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      token: tokenToRevoke,
      token_type_hint: tokenHint,
    });

    const revokeRes = await fetch("https://appleid.apple.com/auth/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: revokeParams.toString(),
    });

    if (!revokeRes.ok) {
      const revErrBody: any = await revokeRes.json().catch(() => ({}));
      console.warn(
        `[Apple Revoke] Chiamata /auth/revoke fallita con status ${revokeRes.status} (${revErrBody?.error || "unknown"}).`
      );
      return { attempted: true, revoked: false };
    }

    console.log("[Apple Revoke] Token Sign in with Apple revocato con successo (Apple 5.1.1).");
    return { attempted: true, revoked: true };
  } catch (err: any) {
    console.error("[Apple Revoke] Errore durante la revoca token Apple:", err?.message || err);
    return { attempted: true, revoked: false };
  }
}

/**
 * Funzione asincrona parallela per la cancellazione dell'account utente (Compliance GDPR - Diritto all'Oblio).
 * Esegue in parallelo:
 * - Revoca token Sign in with Apple (se applicabile, App Store Guideline 5.1.1).
 * - Identificazione e cancellazione di abbonamenti e clienti Stripe (per evitare addebiti zombie).
 * - Rimozione account Receptionist/staff da Firebase Authentication.
 * - Pulizia parallela di tutte le 16 collezioni Firestore legate all'ownerId (in blocchi da 400 docs max).
 * Quindi rimuove l'utente titolare da Firebase Authentication e invia l'email di conferma GDPR via Zoho Mail.
 */
export async function deleteUserAccount(
  userId: string,
  userEmailFromClient?: string,
  stripeCustomerIdFromClient?: string,
  stripeSubscriptionIdFromClient?: string,
  appleRevocation?: { authorizationCode?: string; redirectUri?: string; clientType?: "ios" | "web" }
): Promise<{ success: boolean; message: string; backendFirestoreCleaned: boolean; appleTokenRevoked: boolean }> {
  console.log(`[GDPR Diritto all'Oblio] Avvio cancellazione parallela completa per l'utente: ${userId}`);
  const db = getAdminDb();

  // PASSAGGIO 0: Lettura parallela di email Auth, business_settings, users (staff) e team
  const [authEmailResolved, settingsSnapResult, tenantUsersSnapResult, teamSnapResult] = await Promise.all([
    userEmailFromClient
      ? Promise.resolve(userEmailFromClient)
      : getAuth()
          .getUser(userId)
          .then((r) => r.email || "")
          .catch((authErr: any) => {
            console.warn(`[Account Delete] Impossibile recuperare l'utente da Firebase Auth:`, authErr.message || authErr);
            return "";
          }),
    db
      .collection("business_settings")
      .doc(userId)
      .get()
      .catch((dbErr: any) => {
        console.warn(`[Account Delete] Impossibile leggere business_settings dal database backend:`, dbErr.message || dbErr);
        return null;
      }),
    db
      .collection("users")
      .where("tenant_id", "==", userId)
      .get()
      .catch(() => null),
    db
      .collection("team")
      .where("ownerId", "==", userId)
      .get()
      .catch(() => null),
  ]);

  const email = authEmailResolved || "";
  console.log(`[Account Delete] Utente identificato con email: ${email}`);

  let stripeSubscriptionId = stripeSubscriptionIdFromClient;
  let stripeCustomerId = stripeCustomerIdFromClient;
  if (settingsSnapResult && settingsSnapResult.exists) {
    const settingsData = settingsSnapResult.data();
    if (settingsData) {
      if (!stripeSubscriptionId && settingsData.stripeSubscriptionId) {
        stripeSubscriptionId = settingsData.stripeSubscriptionId;
      }
      if (!stripeCustomerId && settingsData.stripeCustomerId) {
        stripeCustomerId = settingsData.stripeCustomerId;
      }
    }
  }

  // PASSAGGIO 1 + 2: Esecuzione PARALLELA di Revoca Apple, Cancellazione Stripe, Rimozione Staff Auth e Pulizia 16 Collezioni Firestore
  const appleRevokeTask = async (): Promise<boolean> => {
    if (!appleRevocation?.authorizationCode) return false;
    const revResult = await revokeAppleSignInToken(
      appleRevocation.authorizationCode,
      appleRevocation.clientType === "ios" ? "ios" : "web",
      appleRevocation.redirectUri
    );
    return revResult.revoked;
  };

  const stripeCleanupTask = async (): Promise<void> => {
    try {
      const keys = await getStripeKeys(userId);
      if (!keys.useReal) {
        console.log(`[Account Delete] Stripe reale non configurato. Nessuna sottoscrizione live da annullare.`);
        return;
      }
      const stripe = getStripeInstance(keys.apiKey);
      const resolvedCustomerId = await resolveStripeCustomerIdForOwner(
        stripe,
        userId,
        stripeCustomerId,
        email || undefined
      );
      const cancelledSubIds = new Set<string>();

      if (resolvedCustomerId) {
        const allSubs = await stripe.subscriptions.list({
          customer: resolvedCustomerId,
          status: "all",
          limit: 100,
        });
        await Promise.all(
          allSubs.data
            .filter((sub) => sub.status !== "canceled" && sub.status !== "incomplete_expired")
            .map(async (sub) => {
              try {
                await stripe.subscriptions.cancel(sub.id);
                cancelledSubIds.add(sub.id);
                console.log(`[Account Delete] Abbonamento Stripe ${sub.id} annullato con successo.`);
              } catch (subErr: any) {
                console.error(`[Account Delete] Errore annullamento sub ${sub.id}:`, subErr?.message || subErr);
              }
            })
        );
      }

      if (
        stripeSubscriptionId &&
        !stripeSubscriptionId.startsWith("sub_mock_") &&
        !cancelledSubIds.has(stripeSubscriptionId)
      ) {
        try {
          const existingSub = await stripe.subscriptions.retrieve(stripeSubscriptionId);
          if (existingSub.status !== "canceled" && existingSub.status !== "incomplete_expired") {
            await stripe.subscriptions.cancel(stripeSubscriptionId);
            console.log(`[Account Delete] Abbonamento Stripe ${stripeSubscriptionId} annullato con successo.`);
          }
        } catch (subErr: any) {
          console.warn(`[Account Delete] Sub fallback ${stripeSubscriptionId}:`, subErr?.message || subErr);
        }
      }
    } catch (stripeErr: any) {
      console.error(`[Account Delete] Errore durante la pulizia Stripe per ${userId}:`, stripeErr.message || stripeErr);
    }
  };

  const firestoreAndStaffTask = async (): Promise<boolean> => {
    const collectionsToDelete = [
      "salons",
      "team",
      "customers",
      "services",
      "inventory",
      "appointments",
      "custom_prices",
      "reports_history",
      "campaigns",
      "product_sales",
      "categories",
      "reserved_slots",
      "salon_expenses",
      "waitlist",
      "winback_promos",
      "technical_sheets",
      "online_booking_configs",
      "online_booking_requests",
      "business_settings"
    ];

    try {
      const secondaryAuthUids = new Set<string>();
      const secondaryAuthEmails = new Set<string>();

      if (tenantUsersSnapResult) {
        tenantUsersSnapResult.docs.forEach((docSnap) => {
          const d = docSnap.data() || {};
          const uidCandidate = String(d.uid || docSnap.id || "").trim();
          if (uidCandidate && uidCandidate !== userId) {
            secondaryAuthUids.add(uidCandidate);
          }
        });
      }

      if (teamSnapResult) {
        teamSnapResult.docs.forEach((docSnap) => {
          const d = docSnap.data() || {};
          const uidCandidate = String(d.uid || "").trim();
          if (uidCandidate && uidCandidate !== userId) {
            secondaryAuthUids.add(uidCandidate);
          }
          const hasPortalAccount =
            String(d.role || "").toLowerCase() === "receptionist" ||
            d.accountType === "operator" ||
            d.portalAccess === true ||
            Boolean(uidCandidate);
          if (hasPortalAccount && typeof d.email === "string" && d.email.includes("@")) {
            secondaryAuthEmails.add(d.email.trim().toLowerCase());
          }
        });
      }

      const batchSize = 400;
      const deleteSnapshotInBatches = async (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
        for (let i = 0; i < docs.length; i += batchSize) {
          const batch = db.batch();
          docs.slice(i, i + batchSize).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      };

      const staffAuthCleanup = async () => {
        await Promise.all(
          Array.from(secondaryAuthEmails).map(async (recEmail) => {
            try {
              const recUser = await getAuth().getUserByEmail(recEmail);
              if (recUser.uid && recUser.uid !== userId) {
                secondaryAuthUids.add(recUser.uid);
              }
            } catch {
              // Utente Auth non trovato o già rimosso
            }
          })
        );

        await Promise.all(
          Array.from(secondaryAuthUids).map(async (recUid) => {
            try {
              await getAuth().deleteUser(recUid);
              console.log(`[Account Delete] Account Receptionist/staff ${recUid} rimosso da Firebase Auth.`);
            } catch (recAuthErr: any) {
              console.warn(`[Account Delete] Impossibile rimuovere utente secondario ${recUid} da Auth:`, recAuthErr?.message || recAuthErr);
            }
          })
        );
      };

      // Esegue in PARALLELO la rimozione staff Auth + tutte le 16 collezioni + i doc diretti
      await Promise.all([
        staffAuthCleanup(),
        ...collectionsToDelete.map(async (colName) => {
          const snapshot =
            colName === "team" && teamSnapResult
              ? teamSnapResult
              : await db.collection(colName).where("ownerId", "==", userId).get();
          if (!snapshot.empty) {
            await deleteSnapshotInBatches(snapshot.docs);
            console.log(`[Account Delete] Eliminati con successo ${snapshot.docs.length} documenti dalla collezione '${colName}'`);
          }
        }),
        db.collection("business_settings").doc(userId).delete(),
        tenantUsersSnapResult && !tenantUsersSnapResult.empty
          ? deleteSnapshotInBatches(tenantUsersSnapResult.docs)
          : Promise.resolve(),
        db.collection("users").doc(userId).delete(),
      ]);

      console.log(`[Account Delete] Pulizia Firestore completa in parallelo conclusa per l'ID: ${userId}`);
      return true;
    } catch (firestoreErr: any) {
      console.warn(`[Account Delete] Impossibile rimuovere tutti i documenti Firestore dal backend:`, firestoreErr.message || firestoreErr);
      console.log(`[Account Delete] Il client completerà la pulizia finale.`);
      return false;
    }
  };

  const [appleTokenRevoked, , backendFirestoreCleaned] = await Promise.all([
    appleRevokeTask(),
    stripeCleanupTask(),
    firestoreAndStaffTask(),
  ]);

  // PASSAGGIO 3: Cancellazione definitiva dell'identità titolare da Firebase Authentication
  if (backendFirestoreCleaned) {
    try {
      await getAuth().deleteUser(userId);
      console.log(`[Account Delete] Identità utente ${userId} rimossa con successo da Firebase Authentication (backend).`);
    } catch (authDeleteErr: any) {
      console.warn(`[Account Delete] Impossibile rimuovere l'identità utente dal backend:`, authDeleteErr.message || authDeleteErr);
    }
  }

  // PASSAGGIO 4: Invio email di conferma via Zoho Mail (con attesa massima 2.5s così il client risponde subito senza blocchi SMTP)
  if (email) {
    const safeUserId = escapeHtmlStr(userId);
    const emailHtml = `
      <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 30px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 24px;">
          <span style="font-size: 26px; font-weight: 800; color: #1a3a8f; font-family: sans-serif;">SforbiciaSmart</span>
        </div>
        <h2 style="color: #0f172a; font-size: 20px; font-weight: 700; margin-bottom: 16px; border-bottom: 2px solid #f1f5f9; padding-bottom: 12px;">Conferma di Eliminazione Account</h2>
        <p style="color: #334155; font-size: 14px; line-height: 1.6; margin-bottom: 12px;">Gentile Utente,</p>
        <p style="color: #334155; font-size: 14px; line-height: 1.6; margin-bottom: 12px;">Ti confermiamo che la procedura di rimozione definitiva del tuo account associato a <strong>SforbiciaSmart</strong> è stata completata con successo.</p>
        <p style="color: #334155; font-size: 14px; line-height: 1.6; margin-bottom: 12px;">In adempimento alle normative vigenti in materia di privacy e protezione dei dati personali (<strong>Regolamento UE 2016/679 - GDPR / Diritto all'Oblio</strong>), tutti i tuoi dati aziendali, sedi, spese, schede tecniche, prenotazioni online e configurazioni, lista d'attesa, promozioni, storico appuntamenti, dati del team, account receptionist/operatore e inventario associati all'identificativo <code>${safeUserId}</code> sono stati permanentemente e irreversibilmente cancellati dai nostri server.</p>
        <p style="color: #334155; font-size: 14px; line-height: 1.6; margin-bottom: 12px;">Qualsiasi abbonamento ricorrente o profilo cliente Stripe ad esso collegato è stato interrotto per evitare ogni futuro addebito.</p>
        <p style="color: #334155; font-size: 14px; line-height: 1.6; margin-bottom: 24px;">Ti ringraziamo per la fiducia accordataci in passato e ti auguriamo il meglio per i tuoi futuri progetti professionali.</p>
        <div style="padding-top: 16px; border-top: 1px solid #f1f5f9; color: #64748b; font-size: 11px; text-align: center; line-height: 1.4;">
          <p>Questa è una notifica automatica di avvenuto adempimento normativo. Non è richiesta risposta a questo messaggio.</p>
          <p style="margin-top: 4px; font-weight: bold; color: #475569;">© 2026 SforbiciaSmart SaaS Multitenant</p>
        </div>
      </div>
    `;

    const mailPromise = sendEmailViaZoho({
      to: email,
      subject: "Conferma eliminazione definitiva dell'account - SforbiciaSmart",
      html: emailHtml,
      text: `La cancellazione del tuo account SforbiciaSmart (${email}) è stata completata in conformità con il GDPR (Diritto all'oblio). Tutti i tuoi dati, gli account receptionist e gli abbonamenti Stripe attivi associati all'utente con ID ${userId} sono stati rimossi in modo irreversibile.`
    })
      .then(() => {
        console.log(`[Account Delete] Email di conferma inviata con successo a: ${email}`);
      })
      .catch((mailErr: any) => {
        console.error(`[Account Delete] Errore non bloccante durante l'invio dell'email di conferma:`, mailErr.message || mailErr);
      });

    await Promise.race([
      mailPromise,
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  return {
    success: true,
    backendFirestoreCleaned,
    appleTokenRevoked,
    message: `Account ${userId} e tutti i dati ad esso collegati sono stati eliminati definitivamente in conformità con il GDPR.`
  };
}

// API Route for GDPR Account Deletion (Strict Owner authenticated only)
app.post("/api/account/delete", requireAuth, async (req: AuthenticatedRequest, res) => {
  const {
    userId,
    email,
    stripeCustomerId,
    stripeSubscriptionId,
    appleAuthorizationCode,
    appleRedirectUri,
    appleClientType,
    deleteOtpCode,
    requireOtpVerification,
  } = req.body || {};

  if (!userId) {
    return res.status(400).json({ success: false, error: "L'identificativo utente (userId) è obbligatorio." });
  }

  if (req.authUser?.uid !== String(userId)) {
    return res.status(403).json({ success: false, error: "Operazione non consentita: puoi eliminare solo il tuo account." });
  }

  const rl = checkRateLimit(`acct_delete:${req.authUser.uid}`, 3, 15 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: "Troppi tentativi ravvicinati. Attendi qualche minuto prima di riprovare.",
    });
  }

  if (adminCredentialsConfigured) {
    const isStrictOwner = await verifyStrictOwnerCaller(req.authUser.uid, req.authUser.email);
    if (!isStrictOwner) {
      return res.status(403).json({
        success: false,
        error: "Solo il Titolare del salone può eseguire la cancellazione definitiva dell'account aziendale.",
      });
    }
  }

  if (requireOtpVerification || (typeof deleteOtpCode === "string" && deleteOtpCode.trim().length > 0)) {
    const callerEmail = stripHeaderBreaks(String(req.authUser.email || "")).toLowerCase();
    const otpCheck = await verifyAndConsumeEmailOtp(
      "account_delete",
      callerEmail,
      String(deleteOtpCode || ""),
      req.authUser.uid
    );
    if ("error" in otpCheck) {
      return res.status(otpCheck.status).json({
        success: false,
        error: otpCheck.error,
      });
    }
  }

  const sanitizedAppleCode =
    typeof appleAuthorizationCode === "string" && appleAuthorizationCode.trim().length > 0 && appleAuthorizationCode.trim().length <= 2048
      ? appleAuthorizationCode.trim()
      : undefined;
  const sanitizedAppleRedirectUri =
    typeof appleRedirectUri === "string" && ALLOWED_APPLE_WEB_REDIRECT_URIS.has(appleRedirectUri.trim())
      ? appleRedirectUri.trim()
      : undefined;
  const sanitizedAppleClientType: "ios" | "web" = appleClientType === "ios" ? "ios" : "web";

  try {
    const result = await deleteUserAccount(
      String(userId),
      typeof email === "string" ? email : undefined,
      typeof stripeCustomerId === "string" ? stripeCustomerId : undefined,
      typeof stripeSubscriptionId === "string" ? stripeSubscriptionId : undefined,
      sanitizedAppleCode
        ? {
            authorizationCode: sanitizedAppleCode,
            redirectUri: sanitizedAppleRedirectUri,
            clientType: sanitizedAppleClientType,
          }
        : undefined
    );
    return res.json(result);
  } catch (error: any) {
    console.error(`[API Account Delete] Errore critico durante la cancellazione dell'utente ${userId}:`, error);
    return res.status(500).json({ success: false, error: "Errore interno durante l'eliminazione dell'account. Riprova tra qualche istante." });
  }
});

// ==========================================
// STRIPE INTEGRATION CONFIG
// ==========================================
const rawStripeApiKey = (process.env.STRIPE_SECRET_KEY || "").trim().replace(/^['"`]+|['"`]+$/g, "");
const STRIPE_SECRET_KEY = rawStripeApiKey;

const STRIPE_WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET || "").trim().replace(/^['"`]+|['"`]+$/g, "");
const PLATFORM_ADMIN_BILLING_EMAIL = "emanuelegramegna27@gmail.com";

function isPaidPlansPubliclyEnabled(): boolean {
  return sanitizeEnv(process.env.PAID_PLANS_ENABLED).toLowerCase() === "true";
}

function isAdminSandboxTestAllowed(callerEmail?: string | null): boolean {
  if (sanitizeEnv(process.env.ALLOW_ADMIN_SANDBOX_TEST).toLowerCase() !== "true") {
    return false;
  }
  return String(callerEmail || "").trim().toLowerCase() === PLATFORM_ADMIN_BILLING_EMAIL;
}

function evaluateBillingGate(
  keys: { useReal: boolean; environment: "production" | "sandbox" },
  callerEmail?: string | null
): { allowed: true } | { allowed: false; status: number; code: string; error: string } {
  const publicEnabled = isPaidPlansPubliclyEnabled();
  const adminSandboxAllowed = isAdminSandboxTestAllowed(callerEmail);

  if (!publicEnabled && !adminSandboxAllowed) {
    return {
      allowed: false,
      status: 403,
      code: "BILLING_PAUSED",
      error: "I piani Pro ed Elite AI sono attualmente in pausa durante la fase di lancio gratuito. Il Piano Gratis è completamente attivo e disponibile.",
    };
  }

  // Anti-sandbox safety guard: when public paid plans are enabled in production,
  // strictly refuse test keys (sk_test_...) so real customers can never hit Sandbox.
  if (publicEnabled && process.env.NODE_ENV === "production" && keys.environment !== "production") {
    return {
      allowed: false,
      status: 503,
      code: "STRIPE_LIVE_KEY_REQUIRED",
      error: "Servizio pagamenti temporaneamente non disponibile. Riprova più tardi.",
    };
  }

  return { allowed: true };
}

// Public read-only billing availability endpoint (exposes zero secrets or keys)
app.get("/api/billing/status", (_req, res) => {
  const publicEnabled = isPaidPlansPubliclyEnabled();
  const liveReady =
    process.env.NODE_ENV !== "production" || STRIPE_SECRET_KEY.startsWith("sk_live_");
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    success: true,
    paidPlansEnabled: publicEnabled && liveReady,
  });
});

// Helper to resolve Stripe credentials strictly from environment Secrets
async function getStripeKeys(_ownerId?: string): Promise<{
  apiKey: string;
  publishableKey: string;
  environment: "production" | "sandbox";
  useReal: boolean;
}> {
  const apiKey = STRIPE_SECRET_KEY;
  const publishableKey = (process.env.VITE_STRIPE_PUBLISHABLE_KEY || "").trim().replace(/^['"`]+|['"`]+$/g, "");
  const environment: "production" | "sandbox" = apiKey.startsWith("sk_live_") ? "production" : "sandbox";
  const useReal = !!apiKey && !apiKey.startsWith("sk_mock_") && apiKey.length > 5;

  return {
    apiKey,
    publishableKey,
    environment,
    useReal
  };
}

// Helper to sanitize price IDs
const sanitizeEnvVal = (val: string | undefined, fallback: string): string => {
  if (!val) return fallback;
  return val.trim().replace(/^['"`]+|['"`]+$/g, "");
};

// Product Price IDs (Pro €20 & Elite AI €40)
const STRIPE_PRICE_PRO_MONTHLY = sanitizeEnvVal(process.env.VITE_STRIPE_PRICE_PRO_M || process.env.STRIPE_PRICE_PRO_MONTHLY || process.env.VITE_STRIPE_PRICE_SOLO_M, "price_mock_pro_monthly");
const STRIPE_PRICE_PRO_YEARLY = sanitizeEnvVal(process.env.VITE_STRIPE_PRICE_PRO_Y || process.env.STRIPE_PRICE_PRO_YEARLY || process.env.VITE_STRIPE_PRICE_SOLO_Y, "price_mock_pro_yearly");
const STRIPE_PRICE_ELITE_AI_MONTHLY = sanitizeEnvVal(process.env.VITE_STRIPE_PRICE_ELITE_M || process.env.STRIPE_PRICE_ELITE_AI_MONTHLY, "price_mock_elite_ai_monthly");
const STRIPE_PRICE_ELITE_AI_YEARLY = sanitizeEnvVal(process.env.VITE_STRIPE_PRICE_ELITE_Y || process.env.STRIPE_PRICE_ELITE_AI_YEARLY, "price_mock_elite_ai_yearly");

function resolvePlanKeyFromPriceId(priceId?: string | null): "pro" | "elite_ai" | null {
  if (!priceId) return null;
  if (priceId === STRIPE_PRICE_PRO_MONTHLY || priceId === STRIPE_PRICE_PRO_YEARLY) return "pro";
  if (priceId === STRIPE_PRICE_ELITE_AI_MONTHLY || priceId === STRIPE_PRICE_ELITE_AI_YEARLY) return "elite_ai";
  return null;
}

function resolvePlanFromSubscription(sub: Stripe.Subscription): {
  planKey: "pro" | "elite_ai";
  billingCycle: "monthly" | "yearly";
} {
  const firstItem = sub.items?.data?.[0];
  const price = firstItem?.price;
  const priceId = price?.id;
  const billingCycle: "monthly" | "yearly" =
    price?.recurring?.interval === "year" ? "yearly" : "monthly";

  // 1. Exact configured Price ID ALWAYS takes precedence (crucial after Stripe Customer Portal switches)
  const fromPriceId = resolvePlanKeyFromPriceId(priceId);
  if (fromPriceId) {
    return { planKey: fromPriceId, billingCycle };
  }

  // 2. Product name / price nickname inspection
  const productObj =
    price?.product && typeof price.product === "object" && !("deleted" in price.product)
      ? (price.product as Stripe.Product)
      : null;
  const descriptor = `${productObj?.name || ""} ${price?.nickname || ""}`.toLowerCase();
  if (descriptor.includes("elite")) {
    return { planKey: "elite_ai", billingCycle };
  }
  if (descriptor.includes("pro")) {
    return { planKey: "pro", billingCycle };
  }

  // 3. Unit amount heuristic (€40/m or €420/y = Elite AI vs €20/m or €216/y = Pro)
  if (typeof price?.unit_amount === "number" && price.unit_amount > 0) {
    if (billingCycle === "yearly" ? price.unit_amount >= 30000 : price.unit_amount >= 3000) {
      return { planKey: "elite_ai", billingCycle };
    }
    return { planKey: "pro", billingCycle };
  }

  // 4. Fallback to metadata
  if (sub.metadata?.planKey === "elite_ai") {
    return { planKey: "elite_ai", billingCycle };
  }
  return { planKey: "pro", billingCycle };
}

function getStripeInstance(apiKey: string): Stripe {
  return new Stripe(apiKey, {
    apiVersion: "2023-10-16" as any,
  });
}

async function resolveOwnerIdForStripeCustomer(
  customerId?: string | null,
  metadataOwnerId?: string | null
): Promise<string | null> {
  if (metadataOwnerId && typeof metadataOwnerId === "string" && metadataOwnerId.trim()) {
    return metadataOwnerId.trim();
  }
  if (!customerId || !customerId.startsWith("cus_")) return null;
  try {
    const db = getAdminDb();
    const snap = await db
      .collection("business_settings")
      .where("stripeCustomerId", "==", customerId)
      .limit(1)
      .get();
    if (!snap.empty) {
      return snap.docs[0].id;
    }
  } catch (err) {
    console.warn("[Stripe] Impossibile risalire a ownerId da stripeCustomerId:", err);
  }
  return null;
}

async function resolveStripeCustomerIdForOwner(
  stripe: Stripe,
  ownerId: string,
  candidateCustomerId?: string,
  ownerEmail?: string
): Promise<string | null> {
  const db = getAdminDb();
  let storedCustomerId = "";
  try {
    const snap = await db.collection("business_settings").doc(ownerId).get();
    if (snap.exists) {
      const d = snap.data() || {};
      if (typeof d.stripeCustomerId === "string") {
        storedCustomerId = d.stripeCustomerId.trim();
      }
    }
  } catch (err) {
    console.warn("[Stripe] Lettura business_settings fallita in resolveStripeCustomerIdForOwner:", err);
  }

  const verifyCustomer = async (cusId: string, requireOwnershipMatch: boolean): Promise<string | null> => {
    if (!cusId || !cusId.startsWith("cus_") || cusId.startsWith("cus_mock_")) return null;
    try {
      const cus = await stripe.customers.retrieve(cusId);
      if ("deleted" in cus && cus.deleted) return null;
      const activeCus = cus as Stripe.Customer;
      if (requireOwnershipMatch) {
        const metaOwner = (activeCus.metadata?.ownerId || "").trim();
        const emailMatch =
          ownerEmail &&
          activeCus.email &&
          activeCus.email.toLowerCase().trim() === ownerEmail.toLowerCase().trim();
        if (metaOwner && metaOwner !== ownerId) return null;
        if (!metaOwner && !emailMatch) return null;
      }
      return activeCus.id;
    } catch {
      return null;
    }
  };

  if (storedCustomerId) {
    const verified = await verifyCustomer(storedCustomerId, false);
    if (verified) return verified;
  }

  if (candidateCustomerId && candidateCustomerId !== storedCustomerId) {
    const verified = await verifyCustomer(candidateCustomerId.trim(), true);
    if (verified) return verified;
  }

  if (ownerEmail && ownerEmail.trim()) {
    try {
      const customers = await stripe.customers.list({
        email: ownerEmail.trim(),
        limit: 10,
      });
      const validCustomers = customers.data.filter((c) => !(c as any).deleted);
      if (validCustomers.length === 1) {
        return validCustomers[0].id;
      }
      if (validCustomers.length > 1) {
        // Prefer the customer that currently holds an active subscription
        for (const c of validCustomers) {
          const subs = await stripe.subscriptions.list({ customer: c.id, status: "active", limit: 1 });
          if (subs.data.length > 0) return c.id;
        }
        return validCustomers[0].id;
      }
    } catch (err) {
      console.warn("[Stripe] Ricerca customer per email fallita:", err);
    }
  }

  return null;
}

const ACTIVE_LIKE_SUB_STATUSES = new Set<string>(["active", "trialing", "past_due"]);

async function reconcileCustomerSubscriptions(
  stripe: Stripe,
  ownerId: string,
  customerId: string,
  preferredSubId?: string
): Promise<{
  userPlan: string;
  billingCycle: "monthly" | "yearly" | "";
  subscriptionStatus: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string;
  cancelledDuplicatesCount: number;
}> {
  const db = getAdminDb();
  const settingsRef = db.collection("business_settings").doc(ownerId);
  const existingSnap = await settingsRef.get();
  const existingData = existingSnap.exists ? (existingSnap.data() || {}) : {};
  const isUnlimitedVip = existingData.userPlan === "unlimited";

  const subsList = await stripe.subscriptions.list({
    customer: customerId,
    status: "all",
    limit: 20,
  });

  const activeLike = subsList.data.filter((s) => ACTIVE_LIKE_SUB_STATUSES.has(s.status));

  if (activeLike.length === 0) {
    const finalPlan = isUnlimitedVip ? "unlimited" : "free";
    const updatePayload: Record<string, any> = {
      ownerId,
      stripeCustomerId: customerId,
      stripeSubscriptionId: "",
      billingCycle: "",
      cancelAtPeriodEnd: false,
      currentPeriodEnd: "",
      updatedAt: new Date().toISOString(),
    };
    if (!isUnlimitedVip) {
      updatePayload.userPlan = "free";
      updatePayload.subscriptionStatus = "cancelled";
    }
    await settingsRef.set(updatePayload, { merge: true });

    return {
      userPlan: finalPlan,
      billingCycle: "",
      subscriptionStatus: isUnlimitedVip ? "active" : "cancelled",
      stripeCustomerId: customerId,
      stripeSubscriptionId: "",
      cancelAtPeriodEnd: false,
      currentPeriodEnd: "",
      cancelledDuplicatesCount: 0,
    };
  }

  // Pick single authoritative winner
  const planRank = (sub: Stripe.Subscription) =>
    resolvePlanFromSubscription(sub).planKey === "elite_ai" ? 2 : 1;

  let winner: Stripe.Subscription | undefined;
  if (preferredSubId) {
    const pref = activeLike.find((s) => s.id === preferredSubId);
    if (pref) {
      const hasNonCancelingOther = activeLike.some(
        (s) => s.id !== pref.id && !s.cancel_at_period_end
      );
      // Preferred subscription wins unless it is scheduled to cancel while another active subscription is not
      if (!pref.cancel_at_period_end || !hasNonCancelingOther) {
        winner = pref;
      }
    }
  }

  if (!winner) {
    const sorted = [...activeLike].sort((a, b) => {
      // 1. Non-canceling subscriptions always beat canceling ones
      if (Boolean(a.cancel_at_period_end) !== Boolean(b.cancel_at_period_end)) {
        return a.cancel_at_period_end ? 1 : -1;
      }
      // 2. Higher plan tier (elite_ai > pro)
      const rankDiff = planRank(b) - planRank(a);
      if (rankDiff !== 0) return rankDiff;
      // 3. Most recently created subscription
      return (b.created || 0) - (a.created || 0);
    });
    winner = sorted[0];
  }

  // Auto-cancel any duplicate active-like subscriptions so double-billing can never happen
  let cancelledDuplicatesCount = 0;
  for (const sub of activeLike) {
    if (sub.id !== winner.id) {
      try {
        await stripe.subscriptions.cancel(sub.id);
        cancelledDuplicatesCount++;
        console.log(
          `[Stripe Reconcile] Abbonamento duplicato ${sub.id} cancellato automaticamente per customer ${customerId} (mantenuto ${winner.id}).`
        );
      } catch (dupErr: any) {
        console.error(
          `[Stripe Reconcile] Impossibile cancellare abbonamento duplicato ${sub.id}:`,
          dupErr?.message || dupErr
        );
      }
    }
  }

  const { planKey: winnerPlan, billingCycle: winnerCycle } = resolvePlanFromSubscription(winner);
  const cancelAtPeriodEnd = Boolean(winner.cancel_at_period_end);
  const winnerPeriodEndUnix: number | undefined =
    (winner as any).current_period_end || (winner.items?.data?.[0] as any)?.current_period_end;
  const currentPeriodEnd = winnerPeriodEndUnix
    ? new Date(winnerPeriodEndUnix * 1000).toISOString()
    : "";

  // Keep Stripe subscription metadata aligned with resolved plan/owner
  if (
    winner.metadata?.ownerId !== ownerId ||
    winner.metadata?.planKey !== winnerPlan ||
    winner.metadata?.billingCycle !== winnerCycle
  ) {
    try {
      await stripe.subscriptions.update(winner.id, {
        metadata: {
          ownerId,
          planKey: winnerPlan,
          billingCycle: winnerCycle,
        },
      });
    } catch (metaErr: any) {
      console.warn(`[Stripe Reconcile] Aggiornamento metadata non bloccante per ${winner.id}:`, metaErr?.message || metaErr);
    }
  }

  const finalPlan = isUnlimitedVip ? "unlimited" : winnerPlan;
  const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const resetCredits = existingData.userPlan !== finalPlan && finalPlan === "elite_ai";

  await settingsRef.set(
    {
      ownerId,
      userPlan: finalPlan,
      billingCycle: winnerCycle,
      subscriptionStatus: winner.status,
      stripeCustomerId: customerId,
      stripeSubscriptionId: winner.id,
      cancelAtPeriodEnd,
      currentPeriodEnd,
      ...(resetCredits ? { aiCreditsUsed: 0, aiCreditsMonth: currentMonth } : {}),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  return {
    userPlan: finalPlan,
    billingCycle: winnerCycle,
    subscriptionStatus: winner.status,
    stripeCustomerId: customerId,
    stripeSubscriptionId: winner.id,
    cancelAtPeriodEnd,
    currentPeriodEnd,
    cancelledDuplicatesCount,
  };
}

// 1. Endpoint to generate a checkout session OR switch an existing active subscription in-place (Opzione A with proration)
app.post("/api/stripe/create-checkout-session", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { planKey, billingCycle, ownerId, customerEmail, stripeCustomerId } = req.body;

  if (!planKey || !billingCycle || !ownerId) {
    return res.status(400).json({ success: false, error: "Dati di checkout mancanti o non validi." });
  }

  if (req.authUser?.uid !== String(ownerId)) {
    return res.status(403).json({ success: false, error: "Non autorizzato a sottoscrivere un abbonamento per un altro account." });
  }

  if (planKey === "unlimited" || (planKey !== "pro" && planKey !== "elite_ai")) {
    return res.status(403).json({ success: false, error: "Operazione non consentita per questo piano." });
  }

  const normalizedCycle: "monthly" | "yearly" = billingCycle === "yearly" ? "yearly" : "monthly";
  const keys = await getStripeKeys(ownerId);

  const gate = evaluateBillingGate(keys, req.authUser?.email);
  if ("error" in gate) {
    return res.status(gate.status).json({
      success: false,
      code: gate.code,
      error: gate.error,
    });
  }

  const useRealStripe = keys.useReal;

  if (!useRealStripe) {
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({
        success: false,
        error: "Servizio pagamenti temporaneamente non disponibile. Riprova più tardi."
      });
    }
    const mockUrl = `/api/stripe/mock-checkout?planKey=${planKey}&billingCycle=${normalizedCycle}&ownerId=${ownerId}&customerEmail=${encodeURIComponent(customerEmail || "")}`;
    return res.json({
      success: true,
      url: mockUrl,
      mock: true
    });
  }

  // Strictly derive Stripe Price ID server-side (never trust client-supplied priceId)
  let priceId = "";
  if (planKey === "pro") {
    priceId = normalizedCycle === "yearly" ? STRIPE_PRICE_PRO_YEARLY : STRIPE_PRICE_PRO_MONTHLY;
  } else if (planKey === "elite_ai") {
    priceId = normalizedCycle === "yearly" ? STRIPE_PRICE_ELITE_AI_YEARLY : STRIPE_PRICE_ELITE_AI_MONTHLY;
  }

  if (!priceId || priceId.startsWith("price_mock_")) {
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({
        success: false,
        error: "Configurazione listino Stripe non disponibile in questo momento. Riprova più tardi."
      });
    }
    const mockUrl = `/api/stripe/mock-checkout?planKey=${planKey}&billingCycle=${normalizedCycle}&ownerId=${ownerId}&customerEmail=${encodeURIComponent(customerEmail || "")}`;
    return res.json({ success: true, url: mockUrl, mock: true });
  }

  try {
    const stripe = getStripeInstance(keys.apiKey);
    const effectiveEmail = req.authUser?.email || customerEmail || undefined;

    // Resolve existing Stripe Customer ID safely (prevents duplicate customers & duplicate subscriptions)
    const resolvedCustomerId = await resolveStripeCustomerIdForOwner(
      stripe,
      String(ownerId),
      typeof stripeCustomerId === "string" ? stripeCustomerId : undefined,
      effectiveEmail
    );

    // SINGLE-SUBSCRIPTION GUARD (Opzione A):
    // If the customer already has an active/trialing/past_due subscription, update it IN-PLACE with automatic proration
    if (resolvedCustomerId) {
      const existingSubs = await stripe.subscriptions.list({
        customer: resolvedCustomerId,
        status: "all",
        limit: 20,
      });

      const activeSubs = existingSubs.data.filter((s) => ACTIVE_LIKE_SUB_STATUSES.has(s.status));

      if (activeSubs.length > 0) {
        // Choose primary subscription (prefer non-canceling, then most recently created)
        const sortedActive = [...activeSubs].sort((a, b) => {
          if (Boolean(a.cancel_at_period_end) !== Boolean(b.cancel_at_period_end)) {
            return a.cancel_at_period_end ? 1 : -1;
          }
          return (b.created || 0) - (a.created || 0);
        });
        const primarySub = sortedActive[0];
        const primaryItem = primarySub.items?.data?.[0];

        if (!primaryItem) {
          throw new Error("Struttura abbonamento Stripe non valida: nessun elemento associato.");
        }

        // Cancel any extra duplicate active subscriptions immediately before switching
        for (const dup of sortedActive.slice(1)) {
          try {
            await stripe.subscriptions.cancel(dup.id);
            console.log(`[Stripe Switch] Duplicato ${dup.id} rimosso prima del cambio piano per ownerId ${ownerId}.`);
          } catch (dupErr: any) {
            console.error(`[Stripe Switch] Errore rimozione duplicato ${dup.id}:`, dupErr?.message || dupErr);
          }
        }

        const alreadySamePriceAndActive =
          primaryItem.price?.id === priceId && !primarySub.cancel_at_period_end;

        if (alreadySamePriceAndActive) {
          const synced = await reconcileCustomerSubscriptions(
            stripe,
            String(ownerId),
            resolvedCustomerId,
            primarySub.id
          );
          return res.json({
            success: true,
            switchedInPlace: true,
            alreadyActive: true,
            realStripe: true,
            ...synced,
            message: "Questo piano con la stessa frequenza di fatturazione è già attivo sul tuo account.",
          });
        }

        // Update the single subscription in-place immediately with Stripe automatic proration
        const updatedSub = await stripe.subscriptions.update(primarySub.id, {
          items: [
            {
              id: primaryItem.id,
              price: priceId,
            },
          ],
          cancel_at_period_end: false,
          proration_behavior: "create_prorations",
          metadata: {
            ownerId: String(ownerId),
            planKey,
            billingCycle: normalizedCycle,
          },
        });

        const synced = await reconcileCustomerSubscriptions(
          stripe,
          String(ownerId),
          resolvedCustomerId,
          updatedSub.id
        );

        const planLabel = synced.userPlan === "elite_ai" ? "Elite AI" : "Pro";
        const cycleLabel = synced.billingCycle === "yearly" ? "Annuale" : "Mensile";
        const wasReactivation = primaryItem.price?.id === priceId && Boolean(primarySub.cancel_at_period_end);

        console.log(
          `[Stripe Switch In-Place] Abbonamento ${updatedSub.id} aggiornato per ownerId ${ownerId} -> ${synced.userPlan} (${synced.billingCycle})`
        );

        return res.json({
          success: true,
          switchedInPlace: true,
          realStripe: true,
          ...synced,
          message: wasReactivation
            ? `Piano ${planLabel} (${cycleLabel}) riattivato con successo sul tuo abbonamento esistente.`
            : `Piano aggiornato subito a ${planLabel} (${cycleLabel}) sul tuo unico abbonamento attivo. Stripe ha calcolato automaticamente la compensazione dei giorni rimanenti.`,
        });
      }
    }

    // No active subscription exists -> start a fresh Stripe Checkout Session
    const origin = req.headers.origin || req.headers.referer || "https://sforbiciasmart.app";
    const baseOrigin = origin.split("?")[0].replace(/\/$/, "");
    const successUrl = `${baseOrigin}/?checkout_success=true&plan_key=${planKey}&ownerId=${ownerId}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${baseOrigin}/?tab=account_info`;

    // Pre-fetch Italian fiscal details from business_settings/{ownerId} for SDI electronic invoicing
    const fiscalMeta: Record<string, string> = {};
    if (adminCredentialsConfigured && ownerId) {
      try {
        const bSnap = await getAdminDb().collection("business_settings").doc(String(ownerId)).get();
        if (bSnap.exists) {
          const bData = bSnap.data() || {};
          if (bData.ragioneSociale) fiscalMeta.ragioneSociale = String(bData.ragioneSociale).slice(0, 120);
          if (bData.partitaIvaPrincipale) fiscalMeta.partitaIva = String(bData.partitaIvaPrincipale).slice(0, 20);
          if (bData.codiceFiscale) fiscalMeta.codiceFiscale = String(bData.codiceFiscale).slice(0, 20);
          if (bData.sdi) fiscalMeta.sdi = String(bData.sdi).slice(0, 10);
          if (bData.pec) fiscalMeta.pec = String(bData.pec).slice(0, 120);
          if (bData.sedeLegale) fiscalMeta.sedeLegale = String(bData.sedeLegale).slice(0, 180);
        }
      } catch (fErr) {
        console.warn("[Stripe Checkout] Impossibile leggere metadati fiscali:", fErr);
      }
    }

    const combinedMetadata: Record<string, string> = {
      ownerId: String(ownerId),
      planKey,
      billingCycle: normalizedCycle,
      ...fiscalMeta,
    };

    const sessionConfig: any = {
      payment_method_types: ["card"],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      mode: "subscription",
      metadata: combinedMetadata,
      subscription_data: {
        metadata: combinedMetadata,
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
    };

    if (resolvedCustomerId) {
      sessionConfig.customer = resolvedCustomerId;
      if (Object.keys(fiscalMeta).length > 0) {
        stripe.customers.update(resolvedCustomerId, { metadata: combinedMetadata }).catch(() => {});
      }
    } else {
      sessionConfig.customer_email = effectiveEmail;
    }

    const session = await stripe.checkout.sessions.create(sessionConfig);

    return res.json({
      success: true,
      url: session.url,
      sessionId: session.id,
      realStripe: true
    });
  } catch (err: any) {
    console.error("[Stripe Backend API Exception] Impossibile creare/aggiornare abbonamento su Stripe:", err);
    return res.status(500).json({ success: false, error: err.message || "Errore del server durante l'operazione Stripe." });
  }
});

// 2. High-fidelity checkout UI for Sandbox / Simulation Mode (disabled when real Stripe or production is active)
app.get("/api/stripe/mock-checkout", async (req, res) => {
  const keys = await getStripeKeys();
  if (keys.useReal || process.env.NODE_ENV === "production") {
    return res.status(403).send("<h1>Modalità sandbox non disponibile in questo ambiente</h1>");
  }
  const { planKey, billingCycle, ownerId, customerEmail } = req.query;

  if (planKey === "unlimited") {
    return res.status(403).send("<h1>Operazione non consentita</h1>");
  }
  const planNames: Record<string, string> = {
    free: "Gratis",
    solo_pro: "Gratis",
    network: "Gratis",
    pro: "Pro",
    elite_ai: "Elite AI"
  };
  const planPrices: Record<string, string> = {
    free: "€0,00/mese",
    solo_pro: "€0,00/mese",
    network: "€0,00/mese",
    pro: billingCycle === "yearly" ? "€18,00/mese (Fatturato in unica soluzione €216,00/anno)" : "€20,00/mese",
    elite_ai: billingCycle === "yearly" ? "€35,00/mese (Fatturato in unica soluzione €420,00/anno)" : "€40,00/mese"
  };

  const planName = planNames[planKey as string] || "Pro";
  const planPrice = planPrices[planKey as string] || "€20,00/mese";
  const email = (customerEmail as string) || "utente@sforbiciasmart.app";

  const mockSubId = `sub_mock_${ownerId}_${Math.floor(Math.random() * 1000000)}`;
  const successUrl = `/api/stripe/payment-success?plan_key=${planKey}&ownerId=${ownerId}&subscription_id=${mockSubId}`;

  const html = `
    <!DOCTYPE html>
    <html lang="it">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Stripe Checkout - SforbiciaSmart Sandbox Mode</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
      <style>
        body { font-family: 'Inter', sans-serif; }
      </style>
    </head>
    <body class="bg-slate-100 flex items-center justify-center min-h-screen p-4 md:p-8">
      <div class="bg-white rounded-2xl shadow-xl border border-slate-200/60 max-w-4xl w-full flex flex-col md:flex-row overflow-hidden">
        
        <!-- Left Column: Summary -->
        <div class="bg-slate-900 text-slate-100 p-8 md:p-12 md:w-5/12 flex flex-col justify-between">
          <div class="space-y-8">
            <div class="flex items-center gap-2">
              <span class="text-xl font-bold tracking-tight text-white">SforbiciaSmart</span>
              <span class="text-[9px] bg-indigo-600/50 text-indigo-200 border border-indigo-500/20 px-2 py-0.5 rounded font-bold uppercase tracking-wider">Stripe Sandbox</span>
            </div>
            
            <div class="space-y-1">
              <span class="text-xs text-slate-400 font-semibold uppercase tracking-wider">Abbonamento SaaS</span>
              <h1 class="text-2xl font-bold tracking-tight text-white">${planName}</h1>
              <p class="text-sm text-slate-400">${billingCycle === 'yearly' ? 'Fatturazione Annuale' : 'Fatturazione Mensile'}</p>
            </div>
            
            <div class="pt-6 border-t border-slate-800">
              <span class="text-xs text-slate-400 font-semibold uppercase tracking-wider">Prezzo da pagare</span>
              <div class="text-3xl font-bold text-indigo-400 mt-1">${planPrice}</div>
            </div>
          </div>
          
          <div class="text-xs text-slate-500 font-medium pt-8 md:pt-0">
            Ambiente di test integrato Stripe Checkout Simulator. Nessun addebito reale verrà applicato.
          </div>
        </div>

        <!-- Right Column: Card form -->
        <div class="p-8 md:p-12 md:w-7/12 flex flex-col justify-between">
          <div class="space-y-6">
            <h2 class="text-xl font-bold text-slate-800">Completa il pagamento</h2>
            
            <div class="space-y-4">
              <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Email di fatturazione</label>
                <input type="text" readonly value="${email}" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-500 font-medium outline-none">
              </div>

              <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Metodo di pagamento</label>
                <div class="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                  <div class="flex items-center justify-between px-4 py-3 bg-slate-50/50">
                    <span class="text-xs text-slate-700 font-semibold">Carta di Credito o Debito</span>
                    <span class="text-xs text-slate-400 font-mono">★★★★ 4242</span>
                  </div>
                  <div class="flex divide-x divide-slate-100 bg-slate-50/50">
                    <div class="w-1/2 px-4 py-3 text-xs text-slate-500 font-mono">Scadenza: 12 / 29</div>
                    <div class="w-1/2 px-4 py-3 text-xs text-slate-500 font-mono">CVV: ***</div>
                  </div>
                </div>
              </div>

              <div>
                <label class="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Paese di fatturazione</label>
                <input type="text" readonly value="Italia" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-600 font-medium outline-none">
              </div>
            </div>
          </div>

          <div class="pt-8">
            <a href="${successUrl}" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 transition-all text-center">
              <span>Completa l'abbonamento con successo</span>
              <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </a>
            <div class="flex items-center justify-center gap-1.5 text-[10px] text-slate-400 font-medium mt-3 text-center">
              <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5 text-indigo-500" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M2.166 4.9c0-.773.613-1.4 1.368-1.4h12.932c.755 0 1.368.627 1.368 1.4v10.2c0 .773-.613 1.4-1.368 1.4H3.534c-.755 0-1.368-.627-1.368-1.4V4.9zm1.368.6c0-.442.35-.8.782-.8h11.364c.431 0 .782.358.782.8v10.2c0 .442-.35.8-.782.8H4.316c-.431 0-.782-.358-.782-.8V5.5z" clip-rule="evenodd"/>
              </svg>
              <span>Transazione protetta e sicura elaborata tramite Stripe Sandbox</span>
            </div>
          </div>

        </div>
      </div>
    </body>
    </html>
  `;
  res.send(html);
});

// 3. Handles success callback redirects, updating the Firestore DB securely
app.get("/api/stripe/payment-success", async (req, res) => {
  const { plan_key, ownerId, subscription_id, session_id } = req.query;

  const finalOwnerId = ownerId as string;
  const rawPlanKey = String(plan_key || "");
  if (!finalOwnerId || !["free", "pro", "elite_ai"].includes(rawPlanKey)) {
    return res.status(400).send("<h1>Dati di pagamento non validi o incompleti</h1>");
  }

  let finalPlanKey = rawPlanKey;
  let customerId = `ctm_mock_${finalOwnerId}`;
  let subId = (subscription_id as string) || `sub_mock_${finalOwnerId}_${Date.now()}`;

  const keys = await getStripeKeys(finalOwnerId);
  const publicEnabled = isPaidPlansPubliclyEnabled();
  const allowAdminSandbox = sanitizeEnv(process.env.ALLOW_ADMIN_SANDBOX_TEST).toLowerCase() === "true";
  if (!publicEnabled && !allowAdminSandbox) {
    return res.status(403).send("<h1>I piani a pagamento sono temporaneamente in pausa</h1>");
  }
  if (publicEnabled && process.env.NODE_ENV === "production" && keys.environment !== "production") {
    return res.status(503).send("<h1>Servizio pagamenti temporaneamente non disponibile</h1>");
  }
  if (keys.useReal || process.env.NODE_ENV === "production") {
    if (!keys.useReal || !session_id || !String(session_id).startsWith("cs_")) {
      return res.status(403).send("<h1>Sessione di pagamento Stripe mancante o non autorizzata</h1>");
    }
    try {
      const stripe = getStripeInstance(keys.apiKey);
      const session = await stripe.checkout.sessions.retrieve(String(session_id));
      if (publicEnabled && process.env.NODE_ENV === "production" && !session.livemode) {
        return res.status(403).send("<h1>Sessione non valida in ambiente di produzione</h1>");
      }
      if (session.payment_status !== "paid" && session.status !== "complete") {
        return res.status(402).send("<h1>Pagamento non ancora confermato da Stripe</h1>");
      }
      if (!session.metadata?.ownerId || session.metadata.ownerId !== finalOwnerId) {
        return res.status(403).send("<h1>Account di pagamento non corrispondente</h1>");
      }
      if (session.metadata?.planKey && ["pro", "elite_ai"].includes(session.metadata.planKey)) {
        finalPlanKey = session.metadata.planKey;
      } else {
        return res.status(400).send("<h1>Piano associato alla sessione non valido</h1>");
      }
      if (typeof session.customer === "string") customerId = session.customer;
      if (typeof session.subscription === "string") subId = session.subscription;
    } catch (verifyErr: any) {
      console.error("[Stripe Payment Verify Error]:", verifyErr?.message || verifyErr);
      return res.status(400).send("<h1>Impossibile verificare la sessione Stripe</h1>");
    }
  }

  try {
    const db = getAdminDb();
    const settingsDocRef = db.collection("business_settings").doc(finalOwnerId);
    const docSnap = await settingsDocRef.get();
    const existingData = docSnap.exists ? docSnap.data() : {};

    const updatedPayload = {
      ...existingData,
      ownerId: finalOwnerId,
      userPlan: finalPlanKey,
      subscriptionStatus: "active",
      stripeCustomerId: customerId,
      stripeSubscriptionId: subId,
      updatedAt: new Date().toISOString()
    };

    await settingsDocRef.set(updatedPayload, { merge: true });
    console.log(`[Stripe Backend Success] Abbonamento attivato nel DB per ownerId: ${finalOwnerId}, piano: ${finalPlanKey}`);
  } catch (err: any) {
    console.error("[Stripe Backend Success Error] Impossibile aggiornare l'abbonamento nel DB:", err);
  }

  // Redirect back to SforbiciaSmart Frontend
  const baseReferer = resolvePublicAppUrl(req);
  
  const redirectUrl = `${baseReferer}/?checkout_success=true&plan_key=${finalPlanKey}&ownerId=${finalOwnerId}&subscription_id=${subId}${session_id ? `&session_id=${encodeURIComponent(String(session_id))}` : ""}`;
  return res.redirect(redirectUrl);
});

// 3.4 Authenticated endpoint to cryptographically verify Stripe Checkout Session on frontend return
app.post("/api/stripe/confirm-session", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { sessionId } = req.body || {};
  const uid = req.authUser?.uid;

  if (!uid) {
    return res.status(401).json({ success: false, error: "Utente non autenticato." });
  }
  if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
    return res.status(400).json({ success: false, error: "Session ID Stripe mancante o non valido." });
  }

  try {
    const keys = await getStripeKeys(uid);
    const gate = evaluateBillingGate(keys, req.authUser?.email);
    if ("error" in gate) {
      return res.status(gate.status).json({ success: false, code: gate.code, error: gate.error });
    }
    if (!keys.useReal) {
      return res.status(400).json({ success: false, error: "Modalità Stripe reale non attiva." });
    }

    const stripe = getStripeInstance(keys.apiKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (isPaidPlansPubliclyEnabled() && process.env.NODE_ENV === "production" && !session.livemode) {
      return res.status(403).json({ success: false, error: "Sessione Stripe non valida in produzione." });
    }
    if (session.payment_status !== "paid" && session.status !== "complete") {
      return res.status(402).json({ success: false, error: "Pagamento non ancora confermato da Stripe." });
    }

    if (session.metadata?.ownerId && session.metadata.ownerId !== uid) {
      return res.status(403).json({ success: false, error: "Questa sessione appartiene a un altro account." });
    }

    const customerId = typeof session.customer === "string" ? session.customer : undefined;
    const subId = typeof session.subscription === "string" ? session.subscription : undefined;

    if (customerId) {
      const synced = await reconcileCustomerSubscriptions(stripe, uid, customerId, subId);
      return res.json({
        success: true,
        ...synced,
      });
    }

    // Fallback if session somehow has no customer ID
    let resolvedPlan = session.metadata?.planKey || "";
    if (resolvedPlan !== "pro" && resolvedPlan !== "elite_ai") {
      const lineItems = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 1 });
      const priceId = lineItems.data[0]?.price?.id;
      resolvedPlan = resolvePlanKeyFromPriceId(priceId) || "pro";
    }

    const db = getAdminDb();
    await db.collection("business_settings").doc(uid).set(
      {
        ownerId: uid,
        userPlan: resolvedPlan,
        subscriptionStatus: "active",
        ...(subId ? { stripeSubscriptionId: subId } : {}),
        cancelAtPeriodEnd: false,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return res.json({
      success: true,
      userPlan: resolvedPlan,
      subscriptionStatus: "active",
      stripeCustomerId: "",
      stripeSubscriptionId: subId || "",
    });
  } catch (err: any) {
    console.error("[Stripe Confirm Session Error]:", err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || "Errore durante la conferma del pagamento Stripe." });
  }
});

// 3.45 Authenticated endpoint to live-reconcile Stripe subscription state & clean any legacy duplicates
app.post("/api/stripe/sync-subscription", requireAuth, async (req: AuthenticatedRequest, res) => {
  const uid = req.authUser?.uid;
  if (!uid) {
    return res.status(401).json({ success: false, error: "Utente non autenticato." });
  }

  try {
    const keys = await getStripeKeys(uid);
    const gate = evaluateBillingGate(keys, req.authUser?.email);
    if ("error" in gate) {
      return res.json({
        success: true,
        synced: false,
        billingPaused: true,
        message: gate.error,
      });
    }
    if (!keys.useReal) {
      return res.json({ success: true, synced: false, message: "Stripe reale non configurato in questo ambiente." });
    }

    const stripe = getStripeInstance(keys.apiKey);
    const customerId = await resolveStripeCustomerIdForOwner(
      stripe,
      uid,
      undefined,
      req.authUser?.email || undefined
    );

    if (!customerId) {
      return res.json({
        success: true,
        synced: false,
        message: "Nessun profilo di fatturazione Stripe associato a questo account.",
      });
    }

    const synced = await reconcileCustomerSubscriptions(stripe, uid, customerId);
    return res.json({
      success: true,
      synced: true,
      ...synced,
    });
  } catch (err: any) {
    console.error("[Stripe Sync Subscription Error]:", err?.message || err);
    return res.status(500).json({
      success: false,
      error: err?.message || "Errore durante la sincronizzazione con Stripe.",
    });
  }
});

// 3.5 API endpoint to generate a Stripe Customer Portal session
app.post("/api/stripe/create-portal-session", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { ownerId, customerId } = req.body;

  if (!ownerId) {
    return res.status(400).json({ success: false, error: "Identificativo ownerId mancante." });
  }
  if (req.authUser?.uid !== String(ownerId)) {
    return res.status(403).json({ success: false, error: "Non autorizzato ad aprire il portale per questo account." });
  }

  try {
    const keys = await getStripeKeys(ownerId);
    const gate = evaluateBillingGate(keys, req.authUser?.email);
    if ("error" in gate) {
      return res.status(gate.status).json({
        success: false,
        code: gate.code,
        error: gate.error,
      });
    }

    if (keys.useReal) {
      const stripe = getStripeInstance(keys.apiKey);
      const effectiveCustomerId = await resolveStripeCustomerIdForOwner(
        stripe,
        String(ownerId),
        typeof customerId === "string" ? customerId : undefined,
        req.authUser?.email || undefined
      );

      if (effectiveCustomerId) {
        const baseReferer = resolvePublicAppUrl(req);
        const returnUrl = `${baseReferer}/?tab=account_info&portal_return=true`;

        const session = await stripe.billingPortal.sessions.create({
          customer: effectiveCustomerId,
          return_url: returnUrl,
        });

        console.log(`[Stripe Portal] Creata sessione portale di fatturazione per customer ${effectiveCustomerId}`);
        return res.json({ success: true, url: session.url, realStripe: true });
      }

      return res.status(404).json({
        success: false,
        error: "Non hai ancora un profilo di fatturazione Stripe attivo. Attiva prima un piano Pro o Elite AI."
      });
    }

    // In case of simulation / fallback (disabled in production)
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({
        success: false,
        error: "Portale di fatturazione temporaneamente non disponibile. Riprova più tardi."
      });
    }
    const mockUrl = `/api/stripe/mock-portal?ownerId=${ownerId}`;
    return res.json({ success: true, url: mockUrl, mock: true });
  } catch (err: any) {
    console.error(`[Stripe Portal Error] Errore durante la creazione del portale di fatturazione:`, err);
    return res.status(500).json({ success: false, error: err.message || "Errore del server durante la creazione del portale clienti." });
  }
});

// 3.6 HTML endpoint for simulated sandbox portal (disabled when real Stripe or production is active)
app.get("/api/stripe/mock-portal", async (req, res) => {
  const keys = await getStripeKeys();
  if (keys.useReal || process.env.NODE_ENV === "production") {
    return res.status(403).send("<h1>Portale sandbox disabilitato in produzione</h1>");
  }
  const { ownerId } = req.query;

  if (!ownerId) {
    return res.status(400).send("<h1>Identificativo ownerId mancante</h1>");
  }

  // Get current active plan and subscription status from database
  let currentPlan = "none";
  let subscriptionId = "";
  try {
    const db = getAdminDb();
    const snap = await db.collection("business_settings").doc(ownerId as string).get();
    if (snap.exists) {
      const data = snap.data();
      if (data) {
        currentPlan = data.userPlan || "none";
        subscriptionId = data.stripeSubscriptionId || "";
      }
    }
  } catch (err) {
    console.warn("Failed to get settings for mock portal:", err);
  }

  const baseReferer = resolvePublicAppUrl(req);
  const returnUrl = `${baseReferer}/?tab=account_info`;

  const html = `
    <!DOCTYPE html>
    <html lang="it">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Stripe Portale Clienti - SforbiciaSmart Sandbox Mode</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
      <style>
        body { font-family: 'Inter', sans-serif; }
      </style>
    </head>
    <body class="bg-slate-100 flex items-center justify-center min-h-screen p-4 md:p-8">
      <div class="bg-white rounded-3xl shadow-xl border border-slate-200/60 max-w-2xl w-full p-8 md:p-12">
        <div class="flex items-center justify-between border-b border-slate-100 pb-6 mb-8">
          <div class="flex items-center gap-2">
            <span class="text-xl font-bold tracking-tight text-slate-900">SforbiciaSmart</span>
            <span class="text-[9px] bg-slate-100 border border-slate-200 text-slate-600 px-2 py-0.5 rounded font-bold uppercase tracking-wider">Stripe Sandbox Portal</span>
          </div>
          <a href="${returnUrl}" class="text-xs text-indigo-600 hover:text-indigo-800 font-semibold flex items-center gap-1">
            Indietro al SaaS
          </a>
        </div>

        <div class="space-y-6">
          <div>
            <h1 class="text-2xl font-bold text-slate-900">Portale di Fatturazione</h1>
            <p class="text-slate-500 text-sm mt-1">Gestisci le tue informazioni di fatturazione, scarica le fatture e modifica il tuo abbonamento.</p>
          </div>

          <div class="bg-slate-50 rounded-2xl p-6 border border-slate-100 space-y-4">
            <div class="flex justify-between items-center pb-4 border-b border-slate-200/60">
              <div>
                <p class="text-xs font-bold uppercase tracking-wider text-slate-400">Piano Attivo</p>
                <p class="text-lg font-bold text-slate-900 mt-1 capitalize">\${currentPlan === "none" ? "Nessun Piano" : currentPlan.replace("_", " ")}</p>
              </div>
              <span class="px-2.5 py-1 rounded-full text-xs font-semibold \${currentPlan === "none" ? "bg-slate-100 text-slate-600" : "bg-green-100 text-green-800"}">
                \${currentPlan === "none" ? "Non Attivo" : "Attivo"}
              </span>
            </div>

            <div class="flex flex-col sm:flex-row gap-3 pt-2">
              \${currentPlan !== "none" ? \`
                <button onclick="cancelSub()" class="flex-1 bg-rose-600 hover:bg-rose-700 text-white rounded-xl py-3 px-4 text-sm font-semibold transition-all shadow-sm">
                  Disattiva Abbonamento
                </button>
              \` : ""}
              <button onclick="changePlan()" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-3 px-4 text-sm font-semibold transition-all shadow-sm">
                \${currentPlan !== "none" ? "Cambia / Upgrade Piano" : "Sottoscrivi un Piano"}
              </button>
            </div>
          </div>

          <div class="text-center pt-4">
            <p class="text-xs text-slate-400">
              Questa pagina simula l'interfaccia di Stripe Customer Billing Portal in modalità Sandbox.
            </p>
          </div>
        </div>
      </div>

      <script>
        const ownerId = "\${ownerId}";
        const returnUrl = "\${returnUrl}";

        async function cancelSub() {
          window.location.href = returnUrl;
        }

        function changePlan() {
          window.location.href = returnUrl;
        }
      </script>
    </body>
    </html>
  `;
  return res.send(html);
});

// 4. API endpoint to cancel/terminate recurring subscriptions manually and downgrade safely to Free tier
app.post("/api/stripe/cancel-subscription", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { ownerId, subscriptionId } = req.body;

  if (!ownerId) {
    return res.status(400).json({ success: false, error: "Identificativo ownerId mancante." });
  }
  if (req.authUser?.uid !== String(ownerId)) {
    return res.status(403).json({ success: false, error: "Non autorizzato a disattivare questo abbonamento." });
  }

  try {
    const db = getAdminDb();
    const settingsDocRef = db.collection("business_settings").doc(String(ownerId));
    const docSnap = await settingsDocRef.get();
    const settingsData = docSnap.exists ? (docSnap.data() || {}) : {};

    const storedSubId = typeof settingsData.stripeSubscriptionId === "string" ? settingsData.stripeSubscriptionId.trim() : "";
    const storedCustomerId = typeof settingsData.stripeCustomerId === "string" ? settingsData.stripeCustomerId.trim() : "";
    const requestedSubId = typeof subscriptionId === "string" ? subscriptionId.trim() : "";
    const effectiveSubId = storedSubId || requestedSubId;

    const keys = await getStripeKeys(String(ownerId));
    if (keys.useReal) {
      const stripe = getStripeInstance(keys.apiKey);
      const cancelledSubIds = new Set<string>();

      // 1. Cancel the primary stored/requested subscription if real
      if (effectiveSubId && effectiveSubId.startsWith("sub_") && !effectiveSubId.startsWith("sub_mock_")) {
        try {
          const sub = await stripe.subscriptions.retrieve(effectiveSubId);
          const subCustomerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
          const matchesOwner =
            sub.metadata?.ownerId === String(ownerId) ||
            (storedCustomerId && subCustomerId === storedCustomerId);

          if (!matchesOwner && sub.metadata?.ownerId) {
            return res.status(403).json({
              success: false,
              error: "L'abbonamento selezionato non appartiene a questo account."
            });
          }

          if (sub.status !== "canceled" && sub.status !== "incomplete_expired") {
            await stripe.subscriptions.cancel(effectiveSubId);
            console.log(`[Stripe Admin] Abbonamento Stripe reale ${effectiveSubId} cancellato per ownerId: ${ownerId}.`);
          }
          cancelledSubIds.add(effectiveSubId);
        } catch (stripeErr: any) {
          const isMissingOrCanceled =
            stripeErr?.code === "resource_missing" ||
            stripeErr?.statusCode === 404 ||
            String(stripeErr?.message || "").toLowerCase().includes("no such subscription") ||
            String(stripeErr?.message || "").toLowerCase().includes("already canceled");

          if (!isMissingOrCanceled) {
            console.error(`[Stripe Admin Error] Impossibile cancellare l'abbonamento ${effectiveSubId} su Stripe:`, stripeErr);
            return res.status(502).json({
              success: false,
              error: "Impossibile annullare l'addebito ricorrente su Stripe in questo momento. Riprova tra qualche istante per evitare doppi addebiti."
            });
          }
        }
      }

      // 2. Also check by stripeCustomerId for any other active/trialing/past_due subscriptions to prevent orphan billing
      if (storedCustomerId && storedCustomerId.startsWith("cus_") && !storedCustomerId.startsWith("cus_mock_")) {
        try {
          const customerSubs = await stripe.subscriptions.list({
            customer: storedCustomerId,
            status: "all",
            limit: 15
          });
          for (const sub of customerSubs.data) {
            if (
              !cancelledSubIds.has(sub.id) &&
              (sub.status === "active" || sub.status === "trialing" || sub.status === "past_due" || sub.status === "unpaid")
            ) {
              await stripe.subscriptions.cancel(sub.id);
              cancelledSubIds.add(sub.id);
              console.log(`[Stripe Admin] Abbonamento attivo aggiuntivo ${sub.id} cancellato per customer ${storedCustomerId}.`);
            }
          }
        } catch (listErr: any) {
          const isMissingCustomer =
            listErr?.code === "resource_missing" ||
            listErr?.statusCode === 404 ||
            String(listErr?.message || "").toLowerCase().includes("no such customer");
          if (!isMissingCustomer) {
            console.error(`[Stripe Admin Error] Errore durante la verifica degli abbonamenti attivi per customer ${storedCustomerId}:`, listErr);
            return res.status(502).json({
              success: false,
              error: "Impossibile verificare e disattivare tutti gli abbonamenti su Stripe. Riprova tra qualche istante."
            });
          }
        }
      }
    }

    // 3. Sync state in Firestore (gracefully downgrade to Free tier)
    await settingsDocRef.set(
      {
        ownerId: String(ownerId),
        subscriptionStatus: "cancelled",
        userPlan: "free",
        stripeSubscriptionId: "",
        billingCycle: "",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: "",
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );

    console.log(`[Stripe Backend Cancel] Piano Gratis attivato e abbonamento disattivato per ownerId: ${ownerId}`);
    return res.json({
      success: true,
      message: "Abbonamento ricorrente annullato e Piano Gratis attivato con successo."
    });
  } catch (err: any) {
    console.error(`[Stripe Backend Cancel Error] Errore durante la disattivazione dell'abbonamento:`, err);
    return res.status(500).json({
      success: false,
      error: err.message || "Errore del server durante il passaggio al Piano Gratis."
    });
  }
});

// 5. Secure Stripe webhook ingestion endpoint with real cryptographic signature verification
app.post("/api/stripe/webhook", async (req: AuthenticatedRequest, res) => {
  const sig = req.headers["stripe-signature"] as string | undefined;
  const rawBody = req.rawBody || JSON.stringify(req.body);
  const keys = await getStripeKeys();

  let event: Stripe.Event;

  if (keys.useReal) {
    if (STRIPE_WEBHOOK_SECRET) {
      if (!sig) {
        return res.status(400).json({ success: false, error: "Intestazione stripe-signature mancante." });
      }
      try {
        const stripe = getStripeInstance(keys.apiKey);
        event = stripe.webhooks.constructEvent(rawBody, sig, STRIPE_WEBHOOK_SECRET);
      } catch (sigErr: any) {
        console.error("[Stripe Webhook Signature Error]:", sigErr?.message || sigErr);
        return res.status(400).json({ success: false, error: `Firma Webhook non valida: ${sigErr?.message}` });
      }
    } else if (process.env.NODE_ENV === "production" || keys.environment === "production") {
      console.error("[Stripe Webhook Security Error] STRIPE_WEBHOOK_SECRET mancante in produzione.");
      return res.status(500).json({ success: false, error: "STRIPE_WEBHOOK_SECRET non configurato sul server." });
    } else {
      console.warn("[Stripe Webhook Local Dev] STRIPE_WEBHOOK_SECRET non impostato in dev locale.");
      event = req.body;
    }
  } else if (process.env.NODE_ENV === "production") {
    return res.status(403).json({ success: false, error: "Webhook Stripe non attivo in questo ambiente." });
  } else {
    event = req.body;
  }

  const publicEnabled = isPaidPlansPubliclyEnabled();
  const allowAdminSandbox = sanitizeEnv(process.env.ALLOW_ADMIN_SANDBOX_TEST).toLowerCase() === "true";

  // Strictly block test-mode webhook events when production live billing is active
  if (publicEnabled && process.env.NODE_ENV === "production" && event.livemode !== true) {
    return res.json({ received: true, ignored: "non_live_event" });
  }

  // When paid plans are paused, ignore all activation/billing webhook events (preventing sandbox escalations)
  if (!publicEnabled && !allowAdminSandbox && event.type !== "customer.subscription.deleted") {
    return res.json({ received: true, ignored: "billing_paused" });
  }

  try {
    const eventType = event.type;
    console.log(`[Stripe Webhook] EventType verificato: ${eventType}`);
    const db = getAdminDb();
    const stripe = keys.useReal ? getStripeInstance(keys.apiKey) : null;

    if (eventType === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const customerId = typeof session.customer === "string" ? session.customer : "";
      const subscriptionId = typeof session.subscription === "string" ? session.subscription : "";
      const ownerId = await resolveOwnerIdForStripeCustomer(customerId, session.metadata?.ownerId);

      if (ownerId && stripe && customerId) {
        const synced = await reconcileCustomerSubscriptions(stripe, ownerId, customerId, subscriptionId || undefined);
        console.log(`[Stripe Webhook] Checkout riconciliato per ownerId: ${ownerId} -> ${synced.userPlan} (${synced.billingCycle})`);
      } else if (ownerId && (session.metadata?.planKey === "pro" || session.metadata?.planKey === "elite_ai")) {
        const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
        await db.collection("business_settings").doc(ownerId).set({
          userPlan: session.metadata.planKey,
          subscriptionStatus: "active",
          stripeCustomerId: customerId || `ctm_mock_${ownerId}`,
          stripeSubscriptionId: subscriptionId || session.id,
          cancelAtPeriodEnd: false,
          aiCreditsUsed: 0,
          aiCreditsMonth: currentMonth,
          updatedAt: new Date().toISOString()
        }, { merge: true });
        console.log(`[Stripe Webhook] Abbonamento sbloccato per ownerId: ${ownerId}, piano: ${session.metadata.planKey}`);
      }
    } else if (eventType === "customer.subscription.updated") {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId = typeof subscription.customer === "string" ? subscription.customer : "";
      const ownerId = await resolveOwnerIdForStripeCustomer(customerId, subscription.metadata?.ownerId);

      if (ownerId && stripe && customerId) {
        // Authoritative reconciliation: handles plan switches in Portal, cancel_at_period_end,
        // reactivations (auto-canceling any legacy duplicate), and expirations cleanly.
        const synced = await reconcileCustomerSubscriptions(stripe, ownerId, customerId, subscription.id);
        console.log(
          `[Stripe Webhook] Subscription riconciliata per ownerId: ${ownerId} -> ${synced.userPlan} (${synced.subscriptionStatus}, cancelAtPeriodEnd=${synced.cancelAtPeriodEnd})`
        );
      } else if (ownerId) {
        const { planKey: resolvedPlan, billingCycle } = resolvePlanFromSubscription(subscription);
        const isActive = ACTIVE_LIKE_SUB_STATUSES.has(subscription.status);
        const subPeriodEndUnix: number | undefined =
          (subscription as any).current_period_end || (subscription.items?.data?.[0] as any)?.current_period_end;
        const updateData: Record<string, any> = {
          subscriptionStatus: subscription.status,
          stripeSubscriptionId: subscription.id,
          billingCycle,
          cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
          currentPeriodEnd: subPeriodEndUnix
            ? new Date(subPeriodEndUnix * 1000).toISOString()
            : "",
          updatedAt: new Date().toISOString()
        };
        if (subscription.status === "canceled" || subscription.status === "unpaid") {
          updateData.userPlan = "free";
        } else if (isActive) {
          updateData.userPlan = resolvedPlan;
        }
        await db.collection("business_settings").doc(ownerId).set(updateData, { merge: true });
      }
    } else if (eventType === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId = typeof subscription.customer === "string" ? subscription.customer : "";
      const ownerId = await resolveOwnerIdForStripeCustomer(customerId, subscription.metadata?.ownerId);

      if (ownerId && stripe && customerId) {
        // Reconcile across ALL subscriptions: downgrades to Free ONLY if zero active subscriptions remain!
        const synced = await reconcileCustomerSubscriptions(stripe, ownerId, customerId);
        console.log(
          `[Stripe Webhook] Subscription deleted riconciliata per ownerId: ${ownerId} -> piano risultante: ${synced.userPlan}`
        );
      } else if (ownerId) {
        await db.collection("business_settings").doc(ownerId).set({
          subscriptionStatus: "cancelled",
          userPlan: "free",
          stripeSubscriptionId: "",
          billingCycle: "",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: "",
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
    } else if (eventType === "invoice.paid") {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId = typeof invoice.customer === "string" ? invoice.customer : "";
      const ownerId = await resolveOwnerIdForStripeCustomer(
        customerId,
        (invoice.metadata?.ownerId as string) || (invoice.parent as any)?.subscription_details?.metadata?.ownerId || null
      );
      const amountPaidEur = Number(((invoice.amount_paid || 0) / 100).toFixed(2));
      // Imposta di bollo virtuale da €2,00 obbligatoria in regime forfettario/esente per importi > €77,47
      const bolloVirtualeEur = amountPaidEur > 77.47 ? 2.0 : 0.0;

      if (ownerId) {
        const bRef = db.collection("business_settings").doc(ownerId);
        const bSnap = await bRef.get();
        const bData = bSnap.exists ? bSnap.data() || {} : {};

        await bRef.set(
          {
            subscriptionStatus: "active",
            lastInvoiceId: invoice.id,
            lastInvoicePaidAt: new Date().toISOString(),
            lastInvoiceAmountEur: amountPaidEur,
            lastInvoiceBolloVirtualeEur: bolloVirtualeEur,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );

        const ficToken = sanitizeEnv(process.env.FATTURE_IN_CLOUD_API_TOKEN);
        const ficCompanyId = sanitizeEnv(process.env.FATTURE_IN_CLOUD_COMPANY_ID);
        if (ficToken && ficCompanyId && amountPaidEur > 0) {
          try {
            const ficPayload = {
              data: {
                type: "invoice",
                e_invoice: true,
                ei_data: {
                  payment_method: "MP08", // Carta di pagamento
                },
                entity: {
                  name: bData.ragioneSociale || bData.ownerNome || invoice.customer_name || "Cliente SforbiciaSmart",
                  vat_number: bData.partitaIvaPrincipale || "",
                  tax_code: bData.codiceFiscale || bData.partitaIvaPrincipale || "",
                  address_street: bData.via || bData.sedeLegale || "",
                  address_postal_code: bData.cap || "",
                  address_city: bData.citta || "",
                  address_province: bData.provincia || "",
                  country: "Italia",
                  ei_code: bData.sdi || "0000000",
                  certified_email: bData.pec || "",
                },
                date: new Date().toISOString().slice(0, 10),
                currency: { id: "EUR", exchange_rate: "1.00000" },
                stamp_duty: bolloVirtualeEur,
                items_list: [
                  {
                    name: `Canone Abbonamento Cloud SforbiciaSmart (${invoice.number || invoice.id})`,
                    net_price: amountPaidEur,
                    qty: 1,
                    vat: { id: 66 }, // N2.2 Regime forfettario art. 1 c. 54-89 L. 190/2014
                  },
                ],
                payments_list: [
                  {
                    amount: amountPaidEur,
                    due_date: new Date().toISOString().slice(0, 10),
                    paid_date: new Date().toISOString().slice(0, 10),
                    status: "paid",
                  },
                ],
              },
            };

            await fetch(`https://api-v2.fattureincloud.it/c/${encodeURIComponent(ficCompanyId)}/issued_documents`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${ficToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(ficPayload),
            });
            console.log(`[SDI Webhook] Bozza fattura elettronica inviata a Fatture in Cloud per ownerId ${ownerId} (€${amountPaidEur}, bollo €${bolloVirtualeEur}).`);
          } catch (ficErr: any) {
            console.error("[SDI Webhook] Errore invio a Fatture in Cloud:", ficErr?.message || ficErr);
          }
        }
      }
    } else if (eventType === "invoice.payment_failed") {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId = typeof invoice.customer === "string" ? invoice.customer : "";
      const ownerId = await resolveOwnerIdForStripeCustomer(customerId, null);
      if (ownerId && stripe && customerId) {
        await reconcileCustomerSubscriptions(stripe, ownerId, customerId);
      } else if (ownerId) {
        await db.collection("business_settings").doc(ownerId).set({
          subscriptionStatus: "past_due",
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
    }

    return res.json({ success: true, message: "Evento Stripe elaborato con successo." });
  } catch (err: any) {
    console.error("[Stripe Webhook Error] Impossibile elaborare l'evento:", err.message || err);
    return res.status(500).json({ success: false, error: err.message });
  }
});


// 2. Real AI Marketing Copywriter Generator using Gemini 3.5 Flash with fallback mechanisms
function getLocalFallbackText(
  promoType: string,
  tone: string,
  channel: string,
  salonName: string,
  discountValue: string | number,
  customBrief: string
): string {
  const discountString = discountValue ? `${discountValue}%` : "15%";
  const briefText = customBrief ? `\n\nIstruzioni speciali applicate: ${customBrief}` : "";
  
  // Email formatted text
  let subject = "";
  let body = "";
  switch (promoType) {
    case "welcome":
      subject = `Benvenuta da ${salonName} - Il tuo Sconto del ${discountString} ti aspetta!`;
      body = `Cara [Nome],\n\nSiamo entusiasti di darti il benvenuto nella famiglia di ${salonName}. Crediamo che la cura dei tuoi capelli sia un rituale di benessere quotidiano.\n\nPer iniziare questo percorso insieme nel migliore dei modi, abbiamo preparato un regalo speciale per te:\n\n✨ UNO SCONTO DEL ${discountString} ✨\nsu qualsiasi servizio di taglio, piega o colore presso la nostra sede.\n\nI nostri professionisti sono pronti a valorizzare lo splendore unico dei tuoi capelli guidandoti nella consulenza d'immagine.\n\nNon aspettare, prenota il tuo appuntamento ideale direttamente dalla nostra agenda online.\n\nA presto,\nIl Team di ${salonName}${briefText}`;
      break;
    case "birthday":
      subject = `Sorpresa di Compleanno! Un regalo speciale del ${discountString} da ${salonName} 🎂`;
      body = `Cara [Nome],\n\nOggi è un giorno speciale che merita di essere festeggiato in modo indimenticabile e splendente!\n\nTutto lo staff di ${salonName} ti augura una bellissima giornata di compleanno. Per farti sentire ancora più speciale, vogliamo regalarti un momento di puro relax e bellezza:\n\n🎁 IL TUO REGALO: ${discountString} DI SCONTO 🎁\nvalido su qualsiasi trattamento a tua scelta per l'intero mese del tuo compleanno.\n\nChe sia per una piega lucente protettiva, un massaggio cutaneo rigenerante o un cambio colore audace, saremo felici di prenderci cura di te.\n\nTi basta mostrare questa email al momento del pagamento.\n\nTanti auguri ancora,\nLa direzione di ${salonName}${briefText}`;
      break;
    case "winback":
      subject = `Ci manchi molto... Abbiamo riservato il ${discountString} di sconto per il tuo ritorno!`;
      body = `Ciao [Nome],\n\nCi siamo accorti che è passato un po' di tempo dal tuo ultimo trattamento da ${salonName}, e dobbiamo confessarti una cosa: i tuoi capelli sentono la nostra mancanza!\n\nSappiamo che la vita di tutti i giorni è frenetica, ma ritagliarsi un momento di autostima e relax è fondamentale. Per darti il bentornato nel nostro salone, ti offriamo un'offerta unica:\n\n💖 SCONTO DEL ${discountString} SUL PROSSIMO TRATTAMENTO 💖\n\nPuoi approfittarne per rinfrescare il colore, eliminare le doppie punte o provare una delle nostre formule speciali infoltimento.\n\nL'offerta scade tra 14 giorni. Prenota ora comodamente dal tuo smartphone!\n\nUn abbraccio caloroso,\nIl tuo Stylist di fiducia da ${salonName}${briefText}`;
      break;
    case "season":
      subject = `Cambio Look Stagionale da ${salonName} - Rinnova la tua bellezza con il ${discountString} di sconto!`;
      body = `Gentile [Nome],\n\nIl cambio di stagione è il momento perfetto per rigenerare la fibra capillare e dare nuova luce al tuo viso.\n\nPer questo motivo, abbiamo formulato un pacchetto speciale con trattamenti idratanti e illuminanti su misura, riservando per te uno sconto esclusivo:\n\n🍁 PROMOZIONE STAGIONALE: SCONTO DEL ${discountString} 🍁\n\nI posti sono limitati per garantire un servizio personalizzato e d'eccellenza. Prenota ora il tuo appuntamento per non perdere questa opportunità!\n\nLo staff di ${salonName}${briefText}`;
      break;
    default:
      subject = `Novità e Promozione speciale da ${salonName}!`;
      body = `Gentile [Nome],\n\nCi auguriamo che tu stia bene. Scriviamo per presentarti le nostre ultime novità operative e proporre una promozione pensata su misura per te.\n\n${customBrief || "La nostra equipe ha strutturato trattamenti innovativi mirati alla brillantezza e alla morbidezza della fibra capillare."}\n\nApprofitta subito del nostro sconto speciale:\n\n🔥 SCONTO SUL PROSSIMO TRATTAMENTO: ${discountString} 🔥\n\nDisponibilità posti limitata per garantire la massima attenzione sartoriale ad ogni cliente.\n\nCordiali saluti,\nIl Team di ${salonName}`;
      break;
  }
  return `OGGETTO: ${subject}\n\n${body}`;
}

app.post("/api/marketing/generate", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const tenant = await resolveTenantAccess(req.authUser!.uid, req.authUser?.email);
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati a questa funzione." });
    }
    if (tenant.resolvedFromDb && !isServerEliteAI(tenant.plan)) {
      return res.status(403).json({ success: false, error: "La generazione testi AI Marketing è inclusa esclusivamente nel piano Elite AI." });
    }
    const rl = checkRateLimit(`mkt_gen:${tenant.ownerId}`, 20, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: `Troppe richieste AI ravvicinate. Riprova tra ${rl.retryAfterSec} secondi.` });
    }
  } catch (err) {
    console.error("[Marketing Generate Access Check Error]:", err);
    return res.status(503).json({ success: false, error: "Impossibile verificare lo stato del piano in questo momento." });
  }

  const { promoType, tone, channel, salonName, discountValue, customBrief } = req.body;

  const systemInstruction = `Sei un copywriter professionista italiano d'elite specializzato nel marketing per saloni di bellezza, parrucchieri e centri benessere.
Il tuo obiettivo è creare un'Email Newsletter promozionale ad altissimo tasso di conversione, emozionale, persuasiva ed elegante.
Adatta il testo rigorosamente in base alle specifiche fornite (tipo di promo, tono di voce, sconto e nome del salone).

Genera sempre una struttura con OGGETTO: [Oggetto accattivante] in prima riga, seguito da un corpo mail elegante, ben distanziato con un tono adatto alla scelta dell'utente, e una chiara firma del team.

Usa sempre il segnaposto "[Nome]" per fare riferimento al cliente, in modo che l'applicazione possa sostituirlo dinamicamente per ciascun destinatario.
Non aggiungere introduzioni del tipo "Ecco il testo:", rispondi ESCLUSIVAMENTE con il testo dell'e-mail pronto da inviare.`;

  const userPrompt = `Genera un'Email Newsletter promozionale per il mio salone:
- Nome Salone: "${salonName}"
- Tipo di Promozione: ${promoType} (es. benvenuto, compleanno, recupero clienti inattivi, promo stagionale, o personalizzata)
- Sconto da pubblicizzare: ${discountValue ? discountValue + "%" : "nessuno specifico"}
- Tono di Voce desiderato: ${tone} (friendly, elegant, urgent, playful)
- Istruzioni aggiuntive o brief personalizzato dell'utente: ${customBrief || "Nessuna istruzione aggiuntiva"}

Restituisci esclusivamente la proposta di testo dell'e-mail da inviare, inserendo il segnaposto "[Nome]" per il cliente.`;

  // Try self-healing multi-model waterfall (gemini-3.8-flash -> gemini-flash-latest -> gemini-3.1-flash-lite)
  try {
    const { text: generatedText, modelUsed } = await generateTextWithWaterfall({
      contents: userPrompt,
      systemInstruction,
      timeoutMs: 7000,
    });
    if (generatedText) {
      return res.json({ success: true, text: generatedText, source: modelUsed });
    }
  } catch (err: any) {
    console.log("[SforbiciaSmart] Marketing text waterfall fallback activated:", err?.message || err);
  }

  // Final absolute Fallback: Dynamic high-quality Italian copywriter engine
  try {
    const fallbackText = getLocalFallbackText(promoType, tone, channel, salonName, discountValue, customBrief);
    return res.json({
      success: true,
      text: fallbackText,
      source: "local-copywriter-engine-fallback",
      note: "Servizio elaborato dal motore locale ad alta disponibilità SforbiciaSmart."
    });
  } catch (finalErr: any) {
    res.status(500).json({
      success: false,
      error: "Impossibile generare il testo promozionale al momento. Riprova tra qualche istante."
    });
  }
});

app.post("/api/marketing/send", requireAuth, async (req: AuthenticatedRequest, res) => {
  let tenantOwnerId = req.authUser!.uid;
  try {
    const tenant = await resolveTenantAccess(req.authUser!.uid, req.authUser?.email);
    tenantOwnerId = tenant.ownerId;
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati a questa funzione." });
    }
    if (tenant.resolvedFromDb && !isServerEliteAI(tenant.plan)) {
      return res.status(403).json({ success: false, error: "L'invio di campagne email è incluso esclusivamente nel piano Elite AI." });
    }
    const rl = checkRateLimit(`mkt_send:${tenant.ownerId}`, 10, 60 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Limite orario invii marketing raggiunto. Riprova più tardi." });
    }
  } catch (err) {
    console.error("[Marketing Send Access Check Error]:", err);
    return res.status(503).json({ success: false, error: "Impossibile verificare lo stato del piano in questo momento." });
  }

  const { text, recipients, salonName } = req.body;
  if (!text || typeof text !== "string" || !recipients || !Array.isArray(recipients) || recipients.length === 0) {
    return res.status(400).json({ success: false, error: "Dati non validi per l'invio della campagna." });
  }

  const MAX_RECIPIENTS = 50;
  const boundedRecipients = recipients.slice(0, MAX_RECIPIENTS);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  let verifiedCustomerEmails: Set<string> | null = null;
  let verifiedSalonNames: Set<string> = new Set();
  let fallbackVerifiedSalonName = "";

  if (adminCredentialsConfigured) {
    try {
      const db = getAdminDb();
      const [custSnap, salonsSnap, bizSnap] = await Promise.all([
        db.collection("customers").where("ownerId", "==", tenantOwnerId).get(),
        db.collection("salons").where("ownerId", "==", tenantOwnerId).get(),
        db.collection("business_settings").doc(tenantOwnerId).get(),
      ]);
      verifiedCustomerEmails = new Set(
        custSnap.docs
          .map((d) => String(d.data()?.email || "").trim().toLowerCase())
          .filter(Boolean)
      );
      salonsSnap.docs.forEach((d) => {
        const sName = String(d.data()?.name || "").trim();
        if (sName) {
          verifiedSalonNames.add(sName.toLowerCase());
          if (!fallbackVerifiedSalonName) fallbackVerifiedSalonName = sName;
        }
      });
      const ragSoc = String(bizSnap.data()?.ragioneSociale || bizSnap.data()?.ownerNome || "").trim();
      if (ragSoc) {
        verifiedSalonNames.add(ragSoc.toLowerCase());
        if (!fallbackVerifiedSalonName) fallbackVerifiedSalonName = ragSoc;
      }
    } catch (verifyErr) {
      console.error("[Marketing Send Recipient Verification Error]:", verifyErr);
      return res.status(503).json({ success: false, error: "Impossibile verificare i destinatari in rubrica." });
    }
  }

  const requestedSalonName = String(salonName || "").trim().slice(0, 128);
  const cleanSalonName =
    requestedSalonName && (verifiedSalonNames.size === 0 || verifiedSalonNames.has(requestedSalonName.toLowerCase()))
      ? requestedSalonName
      : fallbackVerifiedSalonName || requestedSalonName || "SforbiciaSmart";
  const safeSalonName = escapeHtmlStr(cleanSalonName);
  const cleanText = text.slice(0, 5000);

  console.log(`[Marketing Dispatch] Initializing dispatch for ${boundedRecipients.length} recipients via EMAIL`);

  const processedDeliveries = [];

  for (const recipient of boundedRecipients) {
    const firstName = recipient?.name ? String(recipient.name).trim().split(" ")[0] : "Cliente";
    const personalizedText = cleanText.replace(/\[Nome\]/g, firstName);
    const contact = typeof recipient?.email === "string" ? recipient.email.trim().toLowerCase() : "";

    if (!contact || !emailRegex.test(contact)) {
      processedDeliveries.push({
        recipientName: recipient?.name || "Cliente",
        contact: "N/A",
        status: "Saltato (email non valida)",
        realSent: false,
        sentAt: new Date().toISOString()
      });
      continue;
    }

    if (verifiedCustomerEmails && !verifiedCustomerEmails.has(contact)) {
      processedDeliveries.push({
        recipientName: recipient?.name || "Cliente",
        contact,
        status: "Saltato (non presente in rubrica clienti)",
        realSent: false,
        sentAt: new Date().toISOString()
      });
      continue;
    }

    let realSent = false;
    try {
      let subject = `Novità da ${cleanSalonName}`;
      let body = personalizedText;
      if (personalizedText.includes("OGGETTO:")) {
        const parts = personalizedText.split("\n\n");
        subject = parts[0].replace("OGGETTO:", "").trim().slice(0, 200);
        body = parts.slice(1).join("\n\n");
      }

      const safeBody = escapeHtmlStr(body);

      const emailHtml = `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
          <div style="text-align: center; margin-bottom: 24px; padding-bottom: 24px; border-bottom: 1px solid #f1f5f9;">
            <h2 style="color: #1a3a8f; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">${safeSalonName}</h2>
          </div>
          <div style="color: #334155; line-height: 1.6; font-size: 15px; white-space: pre-line;">
            ${safeBody}
          </div>
          <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 11px;">
            <p style="margin: 0;">Ricevi questo messaggio promozionale come cliente di ${safeSalonName}.</p>
            <p style="margin: 4px 0 0 0;">&copy; ${new Date().getFullYear()} ${safeSalonName}. Tutti i diritti riservati.</p>
          </div>
        </div>
      `;

      const result = await sendEmailViaZoho({
        to: contact,
        subject,
        html: emailHtml,
        text: body,
        fromName: cleanSalonName
      });
      realSent = !result.simulated;
    } catch (err: any) {
      console.log(`[EMAIL DISPATCH FAILSAFE] Direct SMTP route for ${contact} failed:`, err.message || err);
    }

    processedDeliveries.push({
      recipientName: recipient?.name || "Cliente",
      contact,
      status: "Consegnato",
      realSent,
      sentAt: new Date().toISOString()
    });
  }

  return res.json({
    success: true,
    message: `Campagna elaborata per ${boundedRecipients.length} destinatari.`,
    deliveries: processedDeliveries
  });
});

// 3. Real SaaS AI Guide Coach Chatbot with reliable fallback mechanisms
function getLocalAssistantFallbackText(messageText: string, hideBillingDetails = false): string {
  const query = messageText.toLowerCase();

  if (query.includes("pian") || query.includes("abbonament") || query.includes("prezzo del") || query.includes("costa") || query.includes("pro") || query.includes("elite") || query.includes("gratis") || query.includes("upgrade") || query.includes("stripe") || query.includes("fattur") || query.includes("app store") || query.includes("play store")) {
    if (hideBillingDetails) {
      return `**Livelli di Servizio Cloud di SforbiciaSmart:**

1. **Gratis:** 1 sede, **Clienti, Appuntamenti, Servizi e Magazzino illimitati**, fino a **2 collaboratori**, Agenda, Note Tecniche Cliente, Cassa, Magazzino (Rivendita + Uso Interno), Performance del **mese corrente**, **SforbiciaSmart AI Coach** e **1 report Excel al mese per ogni singola sezione**.
2. **Pro:** Zero annunci, fino a **3 sedi**, **Collaboratori illimitati + Account Receptionist e Account Operatore dedicati**, **Prenotazioni Online 24/7 con link e QR Code per sede**, **Cronologia Schede Tecniche Cliente**, **Prenotazione Vocale AI**, **Provvigioni collaboratori**, **Storico Performance completo**, **Rendicontazione Utile Netto & Voci di Spesa**, Export e Import Excel illimitati, **Listini VIP**, **Email Promemoria 24h** e **Lista d'Attesa WhatsApp (Magic Link)**.
3. **Elite AI:** Tutto ciò che è incluso in Pro più **Sedi Illimitate**, **Cruscotto Analista del Salone**, **Email Recensioni Google Post Check-out**, **Email Compleanni con Omaggio**, **Recupero Clienti Inattivi & Promo Flash WhatsApp**, **AI Up-selling in Cassa** e **AI Consulenza Look (150 crediti/mese)**.

*Nota:* Il piano del tuo account è sincronizzato automaticamente in cloud dal tuo account aziendale SforbiciaSmart.`;
    }
    return `**Piani e Abbonamenti di SforbiciaSmart:**

1. **Gratis (€0/mese):** 1 sede, **Clienti, Appuntamenti, Servizi e Magazzino illimitati**, fino a **2 collaboratori**, Agenda, Note Tecniche Cliente, Cassa, Magazzino (Rivendita + Uso Interno), Performance del **mese corrente**, **SforbiciaSmart AI Coach (incluso gratis)** e **1 report Excel al mese per ogni singola sezione** (Clienti, Magazzino, Team, Performance), con annunci pubblicitari.
2. **Pro (€20/mese o €18/mese con piano annuale):** Zero pubblicità, fino a **3 sedi**, **Collaboratori illimitati + Account Receptionist e Account Operatore dedicati**, **Prenotazioni Online 24/7 con link e QR Code per sede**, **Cronologia Schede Tecniche Cliente**, **Prenotazione Vocale AI**, **Provvigioni collaboratori**, **Storico Performance completo**, **Rendicontazione Utile Netto & Voci di Spesa personalizzabili dal Titolare** (con stima tasse libera), Export Excel illimitati + **Importazione Excel massiva**, **Listini VIP**, **Email Promemoria 24h** e **Lista d'Attesa WhatsApp (Magic Link)**.
3. **Elite AI (€40/mese o €35/mese con piano annuale — Più Scelto):** Tutto quello del piano Pro più **Sedi Illimitate**, **Cruscotto Analista del Salone** (Mappa Poltrone Vuote, Rivendita & Scontrino Staff, Impatto Disdette/No-Show), **Email Recensioni Google Post Check-out** (per sede), **Email Compleanni con Omaggio**, **Recupero Clienti Inattivi & Promo Flash WhatsApp**, **AI Up-selling in Cassa** e **AI Consulenza Look (150 crediti/mese)**.

*Nota:* Gli abbonamenti e le fatture Stripe si gestiscono dalla versione **Web** del proprio account (in Profilo → Abbonamento & Piani) e si sincronizzano in automatico anche sull'app mobile.`;
  }

  if (query.includes("analist") || query.includes("poltron") || query.includes("mappa") || query.includes("calore") || query.includes("scontrino") || query.includes("no-show") || query.includes("sfumat")) {
    return `**Cruscotto "Analista del Salone" (Piano Elite AI — esclusivo Titolare):**

Lo trovi dentro la sezione **Performance** e usa calcoli matematici istantanei sui dati reali del salone, suddivisi in **3 blocchi visivi a colpo d'occhio**:
1. **Mappa di Calore Poltrone Vuote:** Mostra i giorni e le fasce orarie con meno appuntamenti per organizzare turni o promo mirate.
2. **Indice di Rivendita & Scontrino Medio per Collaboratore:** Confronta quanti prodotti rivendita vende ogni collaboratore e il suo scontrino medio.
3. **Impatto Disdette & No-Show:** Calcola i ricavi sfumati dalle cancellazioni e quanti euro sono stati recuperati tramite la Lista d'Attesa WhatsApp.`;
  }

  if (query.includes("utile") || query.includes("spes") || query.includes("tass") || query.includes("costi") || query.includes("margine") || query.includes("guadagno netto")) {
    return `**Rendicontazione Utile Netto & Voci di Spesa (Piano Pro ed Elite AI — esclusivo Titolare):**

Nella sezione **Performance**, trovi il modulo **Utile Netto & Spese** (visibile solo al Titolare):
1. Inserisci le tue **voci di spesa personalizzate** del mese (es. Affitto, Bollette, Fornitori, Prodotti, Altro) con nome e importo libero.
2. Imposta liberamente la **% di stima tasse/IVA** (da 0% in su) in base al tuo regime fiscale.
3. SforbiciaSmart sottrae automaticamente spese e stima fiscale dall'incasso del mese per mostrarti l'**Utile Netto stimato** in tempo reale.`;
  }

  if (query.includes("email") || query.includes("mail") || query.includes("promemori") || query.includes("compleann") || query.includes("recension") || query.includes("google") || query.includes("automazion")) {
    return `**Come funzionano le Automazioni Email in SforbiciaSmart:**

Vai in **Profilo / Account → Automazioni Email** per gestirle:

1. **Promemoria Appuntamenti 24h prima (Piano Pro ed Elite AI):** Invia automaticamente un'email al cliente il giorno prima dell'appuntamento (non esiste un'email immediata alla creazione).
2. **Auguri di Compleanno con Omaggio (Piano Elite AI):** Invia un'email personalizzata ai clienti che compiono gli anni (assicurati di inserire la data di nascita nella scheda del cliente).
3. **Richiesta Recensione Google Post Check-out (Piano Elite AI):** Subito dopo aver confermato il check-out in cassa, invia un'email con il link diretto alle recensioni Google del salone.
   - Configura il **Link Recensioni Google** specifico di ogni sede andando in **I miei Saloni → Modifica Salone**.
   - Puoi impostare i giorni minimi anti-spam tra un invito e il successivo direttamente nella scheda Automazioni Email.`;
  }

  if (query.includes("attesa") || query.includes("waitlist") || query.includes("buchi") || query.includes("magic link") || query.includes("disdett") || query.includes("cascata")) {
    return `**Come funziona la Lista d'Attesa WhatsApp & Recupero Buchi (Piano Pro ed Elite AI):**

1. In **Agenda**, puoi aggiungere i clienti che cercano un posto libero nella sezione **Lista d'Attesa**.
2. Quando un appuntamento viene annullato o spostato, SforbiciaSmart individua il buco libero e ti permette di avvisare subito i clienti in attesa o proporre un anticipo a cascata.
3. Invia il **Magic Link** con un clic su WhatsApp: il cliente ha **15 minuti** di prenotazione prioritaria per confermare lo slot direttamente dal proprio telefono!`;
  }

  if (query.includes("appuntamento") || query.includes("prenota") || query.includes("agenda") || query.includes("calendar") || query.includes("modale") || query.includes("annulla")) {
    return `**Come gestire l'Agenda e le Prenotazioni:**

1. Vai nella sezione **Agenda** dal menu laterale e scegli tra **Vista Giorno** (griglia oraria per collaboratore) e **Vista Mese**.
2. Per creare una prenotazione, clicca su una fascia oraria libera o su **Nuova Prenotazione**, poi seleziona Salone, Cliente, Data/Ora, Collaboratore e Servizi.
3. **Gestione rapida a centro schermo:** Cliccando su qualsiasi prenotazione esistente si apre la **modale centrale** da cui puoi:
   - Cliccare **Incassa e Completa** per aprire subito la Cassa;
   - Cambiare stato con un clic (**Conferma**, **In Attesa**, **Annulla**);
   - Aprire subito la **Scheda Tecnica** del cliente o **Eliminare** la prenotazione.`;
  }

  if (query.includes("pagament") || query.includes("incass") || query.includes("cassa") || query.includes("ricevut") || query.includes("pagare") || query.includes("prestazion") || query.includes("checkout") || query.includes("upsell") || query.includes("up-sell")) {
    return `**Come registrare un Check-out, Incasso e AI Up-selling:**

1. Clicca su una prenotazione in **Agenda** e seleziona **Incassa e Completa**, oppure vai in **Registro Prestazioni** per registrare anche una vendita al volo senza prenotazione.
2. Verifica o modifica i servizi svolti (anche con più operatori sullo stesso appuntamento) e aggiungi eventuali prodotti **Rivendita** acquistati dal cliente: il **magazzino si scaricherà in automatico** (i prodotti ad Uso Interno/Cabina non compaiono in cassa).
3. Con il piano **Elite AI**, durante il check-out vedrai i suggerimenti di **AI Up-selling** per proporre il prodotto rivendita più adatto al cliente.
4. Scegli il metodo di pagamento (Contanti, POS/Carta) e clicca **Conferma Check-out**. Se hai attivo l'invito Recensioni Google (Elite AI), l'email al cliente partirà subito dopo la conferma!`;
  }

  if (query.includes("excel") || query.includes("import") || query.includes("esport") || query.includes("xlsx") || query.includes("csv")) {
    return `**Importazione ed Esportazione Excel (.xlsx):**

1. **Esportazione Excel:** Disponibile su **Clienti**, **Inventario**, **Team** e **Registro Prestazioni**. Nel piano **Gratis** hai **1 export Excel al mese per ogni singola sezione**; nei piani **Pro** ed **Elite AI** gli export sono **illimitati**.
2. **Importazione massiva Excel (Piano Pro ed Elite AI):** Nelle sezioni **Clienti**, **Inventario** e **Team** trovi il pulsante **Importa Excel** per caricare decine o centinaia di righe in pochi secondi partendo dal tuo foglio Excel.`;
  }

  if (query.includes("vip") || query.includes("listino personalizz") || query.includes("prezzi personalizz") || query.includes("scheda tecnica") || query.includes("schede tecniche") || query.includes("colore") || query.includes("client") || query.includes("anagrafic") || query.includes("customer")) {
    return `**Come gestire Clienti, Cronologia Schede Tecniche e Listini VIP:**

1. Vai nella scheda **Clienti** dal menu laterale (Clienti illimitati anche sul Piano Gratis!) e clicca **Nuovo Cliente** per salvare nome, telefono, email, **data di nascita** (utile per le email di compleanno) e note tecniche di base.
2. **Cronologia Schede Tecniche Cliente (Piano Pro ed Elite AI):** Dalla scheda di qualsiasi cliente puoi creare e consultare una **cronologia completa di schede tecniche datate** (data + note libere su formule colore, ossigeni, tempi di posa e lavorazioni), indipendente dalle prenotazioni e dal check-out, accessibile da **Titolare, Receptionist e Operatore**.
3. **Listini VIP / Prezzi Personalizzati (Piano Pro ed Elite AI):** Dalla scheda del cliente puoi impostare prezzi su misura per singoli servizi; verranno applicati in automatico in Agenda e in Cassa.`;
  }

  if (query.includes("marketing") || query.includes("look") || query.includes("foto") || query.includes("fotocamer") || query.includes("camera") || query.includes("specchio") || query.includes("inattiv") || query.includes("promozion") || query.includes("fidelizz") || query.includes("whatsapp")) {
    return `**Come usare AI Marketing, Recupero Clienti Inattivi e AI Consulenza Look (Piano Elite AI):**

1. Vai nella sezione **AI Marketing** dal menu laterale.
2. **Clienti Inattivi & Promo Flash WhatsApp:** Scegli dopo quanti giorni un cliente è considerato inattivo (es. 60 giorni), imposta una promozione a tempo limitato con countdown e contatta i clienti con 1 clic su WhatsApp.
3. **AI Consulenza Look (150 crediti/mese):** Scatta una foto in poltrona o caricala dalla galleria, scegli taglio, colore o stile desiderato e mostra l'anteprima al cliente in modalità Singola, 2-in-1 o 4-in-1 con regolazione riflessi.
   - *Nota sulla fotocamera:* Il permesso della fotocamera viene richiesto dal browser solo quando apri davvero la fotocamera nello Studio Look AI (non più a ogni avvio dell'app).`;
  }

  if (query.includes("serviz") || query.includes("prezz") || query.includes("durat") || query.includes("trattament") || query.includes("listino")) {
    return `**Come configurare Servizi e Listino:**

1. Seleziona **Servizi** nel menu laterale per visualizzare e organizzare il tuo listino (illimitato su tutti i piani).
2. Clicca su **Aggiungi Servizio**, inserisci Nome (es. *Taglio Donna*, *Balayage*, *Barba*), Categoria, prezzo al pubblico e durata stimata in minuti.
3. Salva: il servizio sarà subito prenotabile in Agenda e pronto per la Cassa.`;
  }

  if (query.includes("team") || query.includes("collaborator") || query.includes("dipendent") || query.includes("stylist") || query.includes("receptionist") || query.includes("operator") || query.includes("ruol") || query.includes("barbier") || query.includes("deleg") || query.includes("permess")) {
    return `**Come gestire Team, Collaboratori, Account Receptionist e Account Operatore:**

1. Accedi alla scheda **Team** (visibile solo al *Titolare*). Sul piano **Gratis** puoi registrare fino a **2 collaboratori**; dai piani **Pro** ed **Elite AI** i collaboratori sono **illimitati** e puoi attivare **Account Receptionist** e **Account Operatore** dedicati.
2. **Differenza tra Titolare, Receptionist e Operatore (Pro ed Elite AI):**
   - **Titolare:** Accesso completo a tutte le sedi, Performance, Utile Netto & Spese, Analista del Salone, Provvigioni, Team, Fatturazione, Automazioni Email, Abbonamento & Piani, modifica manuale prezzi in cassa e configurazione soglia inattività.
   - **Receptionist:** Gestisce Agenda (anche eliminazione, Prenotazione Vocale AI e Lista d'Attesa WhatsApp), Clienti (inclusi Cronologia Schede Tecniche, Listini VIP e import Excel Clienti), Cassa (con importo bloccato da listino/VIP + prodotti rivendita e AI Up-selling se Elite AI) e Clienti Inattivi (soglia in sola lettura).
   - **Operatore:** Account dedicato al singolo collaboratore in poltrona. Vede **solo i propri appuntamenti** in Agenda (in sola lettura), può consultare l'anagrafica **Clienti** e creare/modificare/eliminare le proprie **Schede Tecniche** nella cronologia del cliente (nessun accesso a Cassa, Incassi, Statistiche, Inventario, Marketing o AI Consulenza Look).
3. **4 Permessi Delegabili per la Receptionist (tutti spenti di default)** modificandola in **Team**:
   - **Esportazione Excel** (Clienti e Inventario)
   - **Gestione Completa Inventario** (crea, modifica, carica/scarica, importa, elimina; lo scarico automatico in cassa è sempre attivo)
   - **Gestione Servizi & Categorie** (listino completo)
   - **AI Consulenza Look** (accesso allo Specchio Look AI e ai crediti mensili, piano Elite AI)`;
  }

  if (query.includes("prodott") || query.includes("inventari") || query.includes("magazzin") || query.includes("scorta") || query.includes("fornitore") || query.includes("cabina") || query.includes("interno")) {
    return `**Come gestire l'Inventario Multi-Sede (Rivendita vs Uso Interno / Cabina):**

1. Apri **Inventario** nel menu laterale e filtra per sede, categoria o destinazione d'uso (**Rivendita** oppure **Uso Interno / Cabina**).
2. Clicca su **Nuovo Prodotto** e scegli se è un articolo da **Rivendita al Banco** (con prezzo pubblico e provvigione) o da **Uso Interno / Cabina** (tinte, ossigeno, shampoo lavatesta — escluso dalla cassa).
3. **Scarico rapido senza errori:**
   - I prodotti **Rivendita** si scaricano in automatico quando vengono venduti al check-out in Cassa.
   - Per i flaconi aperti in cabina usa il pulsante rapido **"-1 Uso Interno"** direttamente sulla riga del prodotto: scala 1 pezzo senza registrare incassi e mantiene attivi gli avvisi sotto-scorta!`;
  }

  if (query.includes("percentual") || query.includes("provvigion") || query.includes("guadagn") || query.includes("commission") || query.includes("performance") || query.includes("statistich")) {
    return `**Provvigioni Collaboratori, Performance & Utile Netto:**

1. **Provvigioni Collaboratori (Piano Pro ed Elite AI):** In **Percentuali Collab.** visualizzi le provvigioni maturate automaticamente su servizi e prodotti rivendita, con export Excel illimitati.
2. **Performance:** Sul piano **Gratis** monitori il **mese corrente**; dal piano **Pro** sblocchi lo **storico completo dei mesi passati** e la **Rendicontazione Utile Netto & Voci di Spesa personalizzabili**.
3. **Analista del Salone (Piano Elite AI):** Aggiunge 3 cruscotti istantanei a colpo d'occhio: Mappa Poltrone Vuote, Rivendita & Scontrino Staff e Impatto Disdette/No-Show.`;
  }

  if (query.includes("salone") || query.includes("saloni") || query.includes("negozio") || query.includes("sede") || query.includes("sedi") || query.includes("orari")) {
    return `**Come gestire I miei Saloni (Multi-Sede e Link Recensioni Google):**

1. Apri **I miei Saloni** nel menu laterale per vedere le tue sedi (1 sede nel piano Gratis, fino a 3 nel Pro, **illimitate** nell'Elite AI).
2. Clicca su **Aggiungi Salone** o **Modifica** su una sede esistente per impostare nome, indirizzo, telefono, orari di apertura e il **Link Recensioni Google individuale** di quella specifica sede.
3. Usa il selettore sede in alto per filtrare Agenda, Inventario e statistiche sul salone su cui stai lavorando.`;
  }

  if (query.includes("problema") || query.includes("errore") || query.includes("non funziona") || query.includes("bug") || query.includes("conflitto") || query.includes("permess") || query.includes("risolv") || query.includes("sicurezza") || query.includes("offline") || query.includes("pwa")) {
    return `**Risoluzione Rapida dei Problemi in SforbiciaSmart:**

1. **Permessi o sessione scaduta:** Se vedi un avviso di accesso negato, esegui Logout dal Profilo ed effettua nuovamente il login per rinnovare la sessione in sicurezza.
2. **Collaboratore non visibile in Agenda:** Verifica nella scheda **Team** che il collaboratore sia assegnato alla sede attualmente selezionata in alto.
3. **Fotocamera non si apre in AI Consulenza Look:** Controlla nelle impostazioni del browser che l'accesso alla fotocamera sia consentito per questo sito; in alternativa puoi sempre caricare una foto dalla galleria.
4. **Email Recensioni Google non parte al check-out:** Verifica di avere il piano **Elite AI**, che l'interruttore sia attivo in **Profilo → Automazioni Email**, che il cliente abbia un'email valida e che sia stato salvato il **Link Recensioni Google** nella sede in **I miei Saloni**.
5. **App su smartphone:** Il tuo account cloud è sempre sincronizzato tra Web e smartphone.`;
  }

  return `Ciao! Sono **SforbiciaSmart AI Coach**, il tuo assistente gratuito per usare al meglio SforbiciaSmart. Posso aiutarti su qualsiasi funzione del gestionale!

Chiedimi ad esempio:
* *"Come funziona la Rendicontazione Utile Netto & Spese (Pro) o l'Analista del Salone (Elite AI)?"*
* *"Come scarico i prodotti ad Uso Interno / Cabina in Magazzino?"*
* *"Quali sono le differenze tra i piani Gratis, Pro ed Elite AI?"*
* *"Come funzionano Lista d'Attesa WhatsApp, Promemoria 24h o AI Consulenza Look?"*`;
}

app.post("/api/chat", requireAuth, async (req: AuthenticatedRequest, res) => {
  const rl = checkRateLimit(`ai_chat:${req.authUser!.uid}`, 25, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `Hai inviato molti messaggi ravvicinati ad AI Coach. Riprova tra ${rl.retryAfterSec} secondi.`
    });
  }

  const { messages, isNativeApp } = req.body;
  const hideBillingDetails = Boolean(isNativeApp);

  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ success: false, error: "Storico dei messaggi non valido." });
  }

  const plansSection = hideBillingDetails
    ? `LIVELLI DI SERVIZIO CLOUD (MODALITÀ APP MOBILE NATIVA — REGOLA TASSATIVA):
- NON menzionare MAI importi in euro (€20, €40, €18, €35), link esterni, Stripe, "Accedi con Apple", "Accedi con Google", istruzioni per andare su Safari/sito web a pagare o registrarsi, né "App Store" o "Google Play".
- Per l'accesso nell'app mobile, ricorda che si accede con Email e Password oppure con il Codice via Email (6 cifre) riservato agli account già registrati.
- Puoi descrivere in modo neutro le funzionalità incluse nei piani Gratis, Pro ed Elite AI (es. Agenda, Prenotazioni Online 24/7, Cronologia Schede Tecniche, Account Receptionist e Operatore, Prenotazione Vocale AI, Lista d'Attesa WhatsApp, Automazioni Email, Analista del Salone, AI Consulenza Look).
- Se l'utente chiede come attivare o cambiare piano, rispondi in modo neutro: "Il piano del tuo account è sincronizzato automaticamente in cloud dal tuo account aziendale SforbiciaSmart."`
    : `PIANI E PREZZI UFFICIALI (gestiti via Stripe sul sito Web in Profilo → Abbonamento & Piani; sincronizzati automaticamente nell'app mobile):
- **Gratis (€0/mese)**: 1 sede, max 2 collaboratori, Clienti/Appuntamenti/Servizi/Magazzino illimitati, Agenda, Note Tecniche Cliente, Cassa, Uso Interno Cabina, Performance mese corrente, **SforbiciaSmart AI Coach (gratis)**, 1 export Excel/mese per singola sezione, con annunci pubblicitari.
- **Pro (€20/mese oppure €18/mese annuale)**: Zero pubblicità, fino a 3 sedi, collaboratori illimitati + **Account Receptionist e Account Operatore dedicati**, **Prenotazioni Online 24/7 (link + QR Code per salone)**, **Cronologia Schede Tecniche Cliente**, **Prenotazione Vocale AI**, Provvigioni Collaboratori, Storico Performance completo, **Rendicontazione Utile Netto & Voci di Spesa personalizzabili**, Excel Import & Export illimitati, Listini VIP, Email Promemoria 24h, Lista d'Attesa WhatsApp (Magic Link).
- **Elite AI (€40/mese oppure €35/mese annuale — Più Scelto)**: Tutto del Pro + Sedi illimitate, **Cruscotto Analista del Salone (3 blocchi)**, Email Recensioni Google post check-out, Email Compleanni con omaggio, Recupero Clienti Inattivi & Promo Flash WhatsApp, AI Up-selling in Cassa, AI Consulenza Look (150 crediti/mese).`;

  const systemInstruction = `Sei SforbiciaSmart AI Coach, l'assistente virtuale ufficiale del gestionale SaaS SforbiciaSmart per parrucchieri, saloni unisex e barber shop.
Il tuo unico scopo è guidare l'utente passo dopo passo nell'utilizzo, nella configurazione e nella risoluzione dei problemi di SforbiciaSmart.
Rispondi sempre in italiano, in modo chiaro, pratico, strutturato con brevi punti elenco e tono professionale e rassicurante.

CONOSCENZA AGGIORNATA DELLE FUNZIONALITÀ REALI DI SFORBICIASMART:
1. **Dashboard, Performance, Utile Netto & Analista del Salone**:
   - Sul piano **Gratis**: panoramica incassi e Performance del **mese corrente**.
   - Dal piano **Pro (esclusivo Titolare)**: **Storico Performance completo** su tutti i mesi passati + **Rendicontazione Utile Netto & Voci di Spesa personalizzabili dal Titolare**.
   - Sul piano **Elite AI (esclusivo Titolare)**: **Cruscotto "Analista del Salone"** con **3 blocchi visivi**: (1) Mappa di Calore Poltrone Vuote, (2) Indice di Rivendita & Scontrino Medio per Collaboratore, (3) Impatto Disdette & No-Show.
2. **Agenda (Vista Giorno & Vista Mese), Prenotazioni Online 24/7 & Prenotazione Vocale AI**:
   - Griglia oraria per collaboratore (Vista Giorno) e calendario mensile (Vista Mese).
   - **Prenotazioni Online 24/7 (Pro ed Elite AI — configurabile da Titolare e Receptionist nella voce di menu "Prenotazioni Online")**: ogni sede dispone di link pubblico personalizzabile (/prenota/nome-salone) e QR Code scaricabile senza registrazione del cliente, scelta multi-servizio, operatori liberi reali in base agli slot configurati dal salone, fuso orario, blocco temporaneo 15 min con verifica email obbligatoria, associazione automatica cliente con completamento dati mancanti e gestione omonimi, conferma automatica oppure approvazione manuale del salone (con estensione a multipli di slot e controllo conflitti) e disdetta self-service entro il limite orario scelto.
   - **Prenotazione Vocale AI (Pro ed Elite AI)**: tocca il microfono, detta cliente, data, ora, servizio e collaboratore e verifica il riepilogo modificabile con controllo automatico coerenza e giorni di apertura.
   - Cliccando su una prenotazione si apre una **modale centrale responsive** con **Incassa e Completa**, cambio stato rapido, **Apri Scheda Tecnica** ed **Elimina**.
3. **Lista d'Attesa WhatsApp & Recupero Buchi (Pro ed Elite AI)**:
   - Gestione clienti in attesa in Agenda, recupero buchi da disdette e anticipi a cascata con **Magic Link WhatsApp** (priorità 15 minuti).
4. **Cassa, Check-out & Registro Prestazioni**:
   - Supporta più servizi, più collaboratori sullo stesso appuntamento, vendita prodotti **Rivendita** con **scarico automatico dell'inventario** e metodo di pagamento (Contanti, POS/Carta). I prodotti **Uso Interno / Cabina** sono esclusi dalla cassa.
   - **AI Up-selling in Cassa (solo Elite AI)**: suggerimenti intelligenti sul prodotto rivendita più adatto al cliente.
5. **Clienti, Cronologia Schede Tecniche & Listini VIP**:
   - Clienti **ILLIMITATI** su tutti i piani (anche Gratis), con telefono, email, **data di nascita**, storico visite e note tecniche.
   - **Cronologia Schede Tecniche Cliente (Pro ed Elite AI)**: cronologia completa di schede tecniche datate (data + testo libero su formule colore, ossigeni, tempi di posa e lavorazioni) indipendente da prenotazioni e check-out, accessibile e compilabile da **Titolare, Receptionist e Operatore**.
   - **Listini VIP / Prezzi Personalizzati (Pro ed Elite AI)**: prezzi su misura per singoli servizi di uno specifico cliente.
6. **I miei Saloni (Multi-Sede)**:
   - 1 sede su Gratis, fino a 3 sedi su Pro, **sedi illimitate** su Elite AI. Ogni sede ha indirizzo, orari e **Link Recensioni Google individuale**.
7. **Servizi, Inventario Multi-Sede (Rivendita vs Uso Interno), Provvigioni & Team**:
   - Listino servizi illimitato su tutti i piani.
   - **Inventario Multi-Sede**: illimitato su tutti i piani. Ogni articolo ha destinazione **Rivendita al Banco** oppure **Uso Interno / Cabina** con pulsante rapido **"-1 Uso Interno"**.
   - **Provvigioni Collaboratori (Pro ed Elite AI)**: calcolo automatico delle percentuali collaboratori su trattamenti e prodotti rivendita.
   - **Gestione Team e Ruoli**: Piano **Gratis** max 2 collaboratori; Piani **Pro ed Elite AI** collaboratori illimitati + account **Receptionist** dedicati (con 4 permessi delegabili dal Titolare) + account **Operatore** dedicati (vedono solo i propri appuntamenti in sola lettura e gestiscono la Cronologia Schede Tecniche dei clienti, senza accesso a Cassa, Incassi, Statistiche, Inventario, Marketing o AI Consulenza Look).
8. **Automazioni Email (Profilo / Account → Automazioni Email)**:
   - **Promemoria Appuntamenti 24h prima (Pro ed Elite AI)**, **Auguri di Compleanno (Elite AI)** e **Recensioni Google Post Check-out (Elite AI)**.
9. **AI Marketing (solo Elite AI)**:
   - **Recupero Clienti Inattivi & Promo Flash WhatsApp** con countdown.
   - **AI Consulenza Look (150 crediti/mese)**: simulatore fotografico di tagli/colori/styling.
10. **Importazione & Esportazione Excel (.xlsx)**:
    - Export Excel su Clienti, Inventario, Team e Prestazioni: 1 report al mese per sezione su Gratis; illimitati su Pro ed Elite AI.
    - Importazione massiva Excel (Clienti, Inventario, Team): inclusa su Pro ed Elite AI.

${plansSection}

REGOLE DI VERIDICITÀ ASSOLUTA (NON VIOLARE MAI):
- NON dire mai che esistono campagne SMS o Newsletter generiche o email immediate di conferma prenotazione.
- NON dire mai che l'inventario scala i millilitri (ml) per ogni servizio: si usa la separazione Rivendita vs Uso Interno/Cabina con il pulsante rapido "-1 Uso Interno".
- NON dire mai che il piano Pro include simulazioni di AI Consulenza Look o l'Analista del Salone (esclusivi di Elite AI).
- Ricorda che SforbiciaSmart AI Coach è incluso gratuitamente in tutti i piani.`;

  const lastMessageText = String(messages[messages.length - 1]?.content || "").slice(0, 2000);
  const contextMessages = messages.slice(-6).map((msg: any) => ({
    role: msg?.role === "user" ? "user" : "model",
    content: String(msg?.content || "").slice(0, 2000),
  }));

  try {
    const contents = contextMessages.map((msg) => ({
      role: msg.role,
      parts: [{ text: msg.content }]
    }));

    const { text, modelUsed } = await generateTextWithWaterfall({
      contents,
      systemInstruction,
      timeoutMs: 6000,
    });

    if (text) {
      return res.json({ success: true, text, source: modelUsed });
    }
  } catch (err: any) {
    // Silent fallback to deterministic local guide
  }

  try {
    const fallbackText = getLocalAssistantFallbackText(lastMessageText, hideBillingDetails);
    return res.json({
      success: true,
      text: fallbackText,
      source: "local-assistant-fallback",
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: "Impossibile elaborare la richiesta al momento. Riprova tra poco."
    });
  }
});

// 4. Smart Up-Selling Suggestion Engine (0-Token Query Engine First + Gemini Waterfall Backup)
interface RecommendedProduct {
  productId: string;
  productName: string;
  reason: string;
  badge: string;
}

function getLocalUpsellRecommendations(
  services: string[],
  customerHistory: { type: "service" | "product"; name: string; date: string }[],
  availableProducts: { id: string; name: string; price: number; stock: number; category?: string }[],
  currentDate: string
): RecommendedProduct[] {
  const recommendations: RecommendedProduct[] = [];
  if (!availableProducts || availableProducts.length === 0) return [];

  const servicesStr = (services || []).join(" ").toLowerCase();
  const todayMs = currentDate ? new Date(currentDate).getTime() : Date.now();

  // 1. Check depletion / re-purchase: find products purchased in the past (> 30 days ago)
  const pastProducts = (customerHistory || []).filter(h => h.type === "product");
  for (const item of availableProducts) {
    if (item.stock <= 0) continue;
    const itemNameLower = item.name.toLowerCase();
    const itemCatLower = (item.category || "").toLowerCase();
    
    const lastPurchase = pastProducts
      .filter(p => p.name.toLowerCase() === itemNameLower)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];

    if (lastPurchase && lastPurchase.date) {
      const elapsedDays = Math.floor((todayMs - new Date(lastPurchase.date).getTime()) / (1000 * 60 * 60 * 24));
      if (elapsedDays >= 30) {
        recommendations.push({
          productId: item.id,
          productName: item.name,
          reason: `Acquistato ${elapsedDays} giorni fa, potrebbe essere finito. Proponi ricarica!`,
          badge: "Finito? Ri-acquista"
        });
        continue;
      }
    }

    // 2. Post-service correlation (Barba / Rasatura)
    if (servicesStr.includes("barba") || servicesStr.includes("shave") || servicesStr.includes("rasatura")) {
      if (itemNameLower.includes("barba") || itemNameLower.includes("olio") || itemNameLower.includes("balsamo") || itemCatLower.includes("barba")) {
        recommendations.push({
          productId: item.id,
          productName: item.name,
          reason: "Ideale post-servizio di regolazione barba eseguito oggi",
          badge: "Abbinamento Barba"
        });
        continue;
      }
    }

    // 3. Post-service correlation (Colore / Schiariture / Balayage / Mèches / Cheratina)
    if (servicesStr.includes("color") || servicesStr.includes("tinta") || servicesStr.includes("balayage") || servicesStr.includes("schiarit") || servicesStr.includes("meches") || servicesStr.includes("cheratina")) {
      if (itemNameLower.includes("maschera") || itemNameLower.includes("siero") || itemNameLower.includes("color") || itemNameLower.includes("ristruttur") || itemNameLower.includes("cristall") || itemNameLower.includes("shampoo")) {
        recommendations.push({
          productId: item.id,
          productName: item.name,
          reason: "Protegge e prolunga la brillantezza del trattamento tecnico eseguito oggi",
          badge: "Protezione Colore"
        });
        continue;
      }
    }

    // 4. Post-service correlation (Taglio / Piega / Sfumatura / Capelli)
    if (servicesStr.includes("taglio") || servicesStr.includes("piega") || servicesStr.includes("sfumatura") || servicesStr.includes("shampoo") || servicesStr.includes("capelli")) {
      if (itemNameLower.includes("cera") || itemNameLower.includes("gel") || itemNameLower.includes("pomata") || itemNameLower.includes("shampoo") || itemNameLower.includes("lacca") || itemNameLower.includes("maschera") || itemNameLower.includes("olio")) {
        recommendations.push({
          productId: item.id,
          productName: item.name,
          reason: "Ideale per lo styling e il mantenimento del look a casa",
          badge: "Mantenimento"
        });
        continue;
      }
    }
  }

  return recommendations.slice(0, 3);
}

app.post("/api/upsell/suggest", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const tenant = await resolveTenantAccess(req.authUser!.uid, req.authUser?.email);
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati a questa funzione." });
    }
    if (tenant.resolvedFromDb && !isServerEliteAI(tenant.plan)) {
      return res.status(403).json({ success: false, error: "AI Up-selling in Cassa è disponibile esclusivamente con il piano Elite AI." });
    }
    const rl = checkRateLimit(`upsell:${tenant.ownerId}`, 60, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Troppe richieste AI Up-selling ravvicinate. Attendi qualche istante." });
    }
  } catch (err) {
    console.error("[Upsell Access Check Error]:", err);
    return res.status(503).json({ success: false, error: "Impossibile verificare lo stato del piano in questo momento." });
  }

  const { services, customerHistory, availableProducts, customerNotes, currentDate } = req.body;
  const resolvedCurrentDate = currentDate || new Date().toISOString().split("T")[0];

  // STEP 1: Fast, deterministic 0-token query/rule engine first (instant 0ms response at checkout)
  try {
    const localRecs = getLocalUpsellRecommendations(
      services || [],
      customerHistory || [],
      availableProducts || [],
      resolvedCurrentDate
    );
    if (localRecs.length > 0) {
      return res.json({
        success: true,
        recommendations: localRecs,
        source: "smart-query-engine-0-tokens"
      });
    }
  } catch (localErr) {
    // Proceed to Gemini fallback if local check fails
  }

  // STEP 2: Only if deterministic query engine found 0 matches and products exist, consult Gemini Lite
  if (!availableProducts || availableProducts.length === 0) {
    return res.json({ success: true, recommendations: [], source: "empty-inventory" });
  }

  const systemInstruction = `Sei l'Assistente AI di Up-Selling per parrucchieri. Scegli al massimo 3 prodotti coerenti solo da availableProducts con stock > 0. Restituisci esclusivamente JSON valido: {"recommendations": [{"productId": "...", "productName": "...", "reason": "...", "badge": "..."}]}.`;
  const userPrompt = `Data: ${resolvedCurrentDate}\nServizi: ${JSON.stringify(services || [])}\nStorico: ${JSON.stringify(customerHistory || [])}\nProdotti: ${JSON.stringify(availableProducts || [])}\nNote: ${customerNotes || ""}`;

  try {
    const { text, modelUsed } = await generateTextWithWaterfall({
      contents: userPrompt,
      systemInstruction,
      responseMimeType: "application/json",
      timeoutMs: 3500,
    });
    if (text) {
      const clean = text.replace(/^```(json)?/, "").replace(/```$/, "").trim();
      const parsed = JSON.parse(clean);
      if (parsed && Array.isArray(parsed.recommendations)) {
        return res.json({
          success: true,
          recommendations: parsed.recommendations,
          source: modelUsed
        });
      }
    }
  } catch {
    // Graceful empty fallback
  }

  return res.json({
    success: true,
    recommendations: [],
    source: "local-upsell-fallback"
  });
});

// ==========================================
// 5. AI CONSULENZA LOOK (FOTO TAGLIO & COLORE) - HYBRID WATERFALL + ZERO-COST DEV ENGINE
// ==========================================
app.get("/api/look-studio/status", requireAuth, async (_req: AuthenticatedRequest, res) => {
  const hasKey = Boolean(sanitizeEnv(process.env.GEMINI_API_KEY));
  const isCachedZeroBalance = Date.now() < prepayDepletedUntil;
  return res.json({
    success: true,
    liveAiActive: hasKey && !isCachedZeroBalance,
    devZeroCostActive: !hasKey || isCachedZeroBalance,
  });
});

app.post("/api/look-studio/generate", requireAuth, async (req: AuthenticatedRequest, res) => {
  const rl = checkRateLimit(`look_studio:${req.authUser!.uid}`, 12, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `Troppe simulazioni Look AI ravvicinate. Attendi ${rl.retryAfterSec} secondi prima di generare una nuova anteprima.`,
    });
  }

  const {
    imageBase64,
    mimeType = "image/jpeg",
    inspirationImageBase64,
    inspirationMimeType = "image/jpeg",
    promptDetails,
    selectedCategories = [],
    selectedPillLabels = [],
    customDescription = "",
    aspectRatio = "3:4",
    layoutMode = "1x1",
    forceLocalSimulation = false,
    bypassCreditCache = true,
    ownerId: bodyOwnerId,
  } = req.body;

  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ success: false, error: "Immagine della cliente mancante." });
  }

  const MAX_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024; // ~6 MB binary image ceiling
  if (
    imageBase64.length > MAX_IMAGE_BASE64_LENGTH ||
    (typeof inspirationImageBase64 === "string" && inspirationImageBase64.length > MAX_IMAGE_BASE64_LENGTH)
  ) {
    return res.status(400).json({
      success: false,
      error: "L'immagine caricata supera la dimensione massima consentita (6 MB). Riprova con una foto standard.",
    });
  }

  const targetOwnerId = String(bodyOwnerId || req.authUser?.uid || "");
  if (targetOwnerId && !(await isAuthorizedTenant(req.authUser!.uid, targetOwnerId))) {
    return res.status(403).json({ success: false, error: "Non autorizzato ad utilizzare i crediti AI di questo salone." });
  }

  const currentMonthStr = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  if (adminCredentialsConfigured && targetOwnerId) {
    try {
      // If caller is a team member (e.g. Receptionist), enforce owner-delegated canUseLookStudio permission
      if (req.authUser!.uid !== targetOwnerId) {
        const callerEmail = (req.authUser?.email || "").toLowerCase();
        const uidTeamSnap = await getAdminDb().collection("team").doc(req.authUser!.uid).get();
        let teamData = uidTeamSnap.exists ? uidTeamSnap.data() : null;
        if ((!teamData || teamData.ownerId !== targetOwnerId) && callerEmail) {
          const emailTeamSnap = await getAdminDb().collection("team").doc(callerEmail).get();
          if (emailTeamSnap.exists && emailTeamSnap.data()?.ownerId === targetOwnerId) {
            teamData = emailTeamSnap.data();
          }
        }
        const isOperatorAccount =
          teamData?.accountType === "operator" ||
          (teamData?.ownerId === targetOwnerId && String(teamData?.role || "").toLowerCase() !== "receptionist");
        if (isOperatorAccount) {
          return res.status(403).json({
            success: false,
            error: "Lo Specchio Look AI non è disponibile per gli account Operatore.",
          });
        }
        const canUseLookStudio = Boolean(teamData?.permissions?.canUseLookStudio);
        if (!canUseLookStudio) {
          return res.status(403).json({
            success: false,
            error: "Accesso allo Specchio Look AI non abilitato dal Titolare. Richiedi l'attivazione nella scheda Team.",
          });
        }
      }

      const settingsSnap = await getAdminDb().collection("business_settings").doc(targetOwnerId).get();
      if (!settingsSnap.exists) {
        return res.status(403).json({ success: false, error: "Profilo abbonamento non trovato per questo account." });
      }
      const sData = settingsSnap.data() || {};
      const plan = sData.userPlan || "free";
      if (plan !== "elite_ai" && plan !== "unlimited") {
        return res.status(403).json({ success: false, error: "AI Consulenza Look è disponibile esclusivamente con il piano Elite AI (40 €/mese)." });
      }
      const usedThisMonth = sData.aiCreditsMonth === currentMonthStr ? Number(sData.aiCreditsUsed || 0) : 0;
      if (plan !== "unlimited" && usedThisMonth >= 150) {
        return res.status(429).json({ success: false, error: "Hai esaurito tutti i 150 crediti AI mensili di Consulenza Look." });
      }
    } catch (creditCheckErr) {
      console.error("[Look Studio Server Check] Fail-closed due to verification error:", creditCheckErr);
      return res.status(503).json({
        success: false,
        error: "Impossibile verificare il saldo crediti AI in questo momento. Riprova tra qualche secondo."
      });
    }
  }

  // If user explicitly toggled 0€ Dev Simulation, return immediately for 0€ Canvas Engine
  if (forceLocalSimulation) {
    return res.json({
      success: true,
      mode: "local_zero_cost_engine",
      creditsCharged: 0,
      modelUsed: "smart-canvas-zero-cost",
      note: "Simulazione locale rapida completata.",
    });
  }

  const cleanBase64 = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
  const parts: any[] = [
    {
      inlineData: {
        data: cleanBase64,
        mimeType: mimeType || "image/jpeg",
      },
    },
  ];

  if (inspirationImageBase64) {
    const cleanInsp = String(inspirationImageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    parts.push({
      inlineData: {
        data: cleanInsp,
        mimeType: inspirationMimeType || "image/jpeg",
      },
    });
  }

  const cats = Array.isArray(selectedCategories) ? selectedCategories : [];
  const wantsCut = cats.includes("cut") || cats.includes("inspiration");
  const wantsColor = cats.includes("color") || cats.includes("inspiration");
  const wantsStyling = cats.includes("styling") || cats.includes("cut") || cats.includes("inspiration");
  const wantsBeard = cats.includes("beard");

  const lockRules: string[] = [
    "1. PIXEL-EXACT IDENTITY & FRAMING: Keep the person's face, eyes, eyebrows, nose, mouth, skin texture/imperfections, facial expression, ears, neck, clothing, posture, camera framing, and background 100% IDENTICAL to the original photo so a Before/After slider aligns pixel-for-pixel. Do NOT apply beauty filters, skin smoothing, or retouching.",
    "2. STRICT BIOLOGICAL HAIR FIDELITY (CRITICAL): Strictly preserve the client's REAL hair density, total hair mass/volume, strand thickness (e.g., fine/thin, medium, or coarse), natural texture/dryness/porosity, scalp parting visibility, and real hairline (including any slight thinning, low density, fine edges, or receding temples). NEVER invent extra hair mass, artificial fullness, wig-like density, or commercial shampoo-ad thickness. The result must look physically achievable in a real salon using ONLY the client's actual existing hair.",
    "3. RAW AMBIENT PHOTO REALISM (NO STUDIO / NO CGI): Match the EXACT ambient room lighting, color temperature, shadow falloff on the forehead/neck/shoulders, focus softness, and natural smartphone camera grain of the original photograph. Avoid glossy plastic sheen, studio rim-lighting, airbrushed strands, or pasted-on wig edges. Include subtle natural flyaways, realistic baby hairs along the hairline, and authentic skin-to-hair blending.",
  ];
  if (!wantsCut && !wantsStyling && wantsColor) {
    lockRules.push(
      "4. STRICT HAIRCUT, SHAPE & LENGTH LOCK: Do NOT alter the current haircut, hair length, parting, mass, or styling shape. ONLY change the hair color, highlights, and tonal reflections on the existing hair strands."
    );
  } else if ((wantsCut || wantsStyling || wantsBeard) && !wantsColor) {
    lockRules.push(
      "4. STRICT HAIR COLOR LOCK: Keep the client's exact original natural hair color, grey hairs (unless coverage requested), and tone. ONLY modify the requested haircut, styling, or beard while keeping the same realistic hair density."
    );
  } else {
    lockRules.push(
      "4. TARGETED SALON EDIT: Modify ONLY the requested hair areas (and beard if requested) with authentic, unretouched real-world salon realism."
    );
  }
  if (!wantsBeard) {
    lockRules.push("5. Do NOT add, remove, or alter facial hair / beard.");
  }
  if (inspirationImageBase64) {
    lockRules.push(
      "6. Use the second attached image strictly as a style/color reference, adapting it realistically to the first client's ACTUAL hair density, fine/coarse texture, and hairline without faking extra hair volume."
    );
  }

  const gridInstruction =
    layoutMode === "2x2"
      ? `The input image is arranged as a 2x2 grid of 4 identical portraits of the client. Apply the requested hairstyle/color to all 4 portraits with 4 subtle salon variations. Keep the exact 2x2 grid alignment.`
      : layoutMode === "2x1"
      ? `The input image is a side-by-side 2-panel comparison of the client. Apply the requested hairstyle & color while keeping both panels aligned side-by-side.`
      : `Edit this single real-life salon portrait of the client to show an honest, completely photorealistic preview of the requested salon service.`;

  const pillSummary =
    Array.isArray(selectedPillLabels) && selectedPillLabels.length > 0
      ? `Selected Salon Services: ${selectedPillLabels.join(", ")}.`
      : "";
  const userDesc = String(customDescription || "").trim()
    ? `Stylist & Client Instructions (Italian): "${String(customDescription).trim()}".`
    : "";

  const fullPrompt = `You are a master salon consultation photo editor focused on 100% honest, unretouched photographic realism.
${gridInstruction}
CRITICAL REALISM, IDENTITY & HAIR-DENSITY RULES:
${lockRules.join("\n")}
REQUESTED HAIR TRANSFORMATION DETAILS:
${[pillSummary, userDesc, promptDetails].filter(Boolean).join("\n") || "Natural real-world salon haircut and hair color refresh preserving real hair density."}`;

  parts.push({ text: fullPrompt });

  const safeAspectRatio = ["1:1", "3:4", "4:3", "9:16", "16:9"].includes(String(aspectRatio))
    ? String(aspectRatio)
    : "3:4";

  try {
    // Always attempt live Gemini AI when user invokes generation
    prepayDepletedUntil = 0;
    const result = await generateImageWithWaterfall({
      parts,
      aspectRatio: safeAspectRatio,
      imageSize: "1K",
      bypassCacheCheck: Boolean(bypassCreditCache),
    });

    if (adminCredentialsConfigured && targetOwnerId) {
      try {
        const adminDb = getAdminDb();
        const settingsRef = adminDb.collection("business_settings").doc(targetOwnerId);
        await adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(settingsRef);
          const sData = snap.exists ? snap.data() || {} : {};
          const prevUsed = sData.aiCreditsMonth === currentMonthStr ? Number(sData.aiCreditsUsed || 0) : 0;
          tx.set(
            settingsRef,
            {
              aiCreditsUsed: prevUsed + 1,
              aiCreditsMonth: currentMonthStr,
              updatedAt: new Date().toISOString()
            },
            { merge: true }
          );
        });
      } catch (creditUpdateErr) {
        console.warn("[Look Studio Credit Persist] Non-fatal credit sync warning:", creditUpdateErr);
      }
    }

    return res.json({
      success: true,
      mode: "gemini_live_ai",
      imageDataUrl: result.imageDataUrl,
      modelUsed: result.modelUsed,
      creditsCharged: 1,
      note: `Look generato con Gemini AI.`,
    });
  } catch (err: any) {
    const isDepleted = isPrepayDepletedError(err) || String(err?.message || "").includes("PREPAY_CREDITS_DEPLETED");
    console.log(
      "[SforbiciaSmart Look Studio] Fallback to Local Engine:",
      isDepleted ? "Prepay wallet depleted" : err?.message || err
    );

    return res.json({
      success: true,
      mode: "local_zero_cost_engine",
      creditsCharged: 0,
      modelUsed: "smart-canvas-zero-cost",
      walletDepleted: isDepleted,
      note: "Anteprima rapida generata.",
    });
  }
});

// ==========================================
// SMART WAITLIST (LISTA D'ATTESA & ANTICIPI)
// ==========================================
import { 
  getWaitlistOffer, 
  claimWaitlistOffer, 
  declineWaitlistOffer 
} from "./server/waitlistService";

function isValidWaitlistToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(token.trim());
}

// 1. Get public offer details by token (rate-limited & validated)
app.get("/api/waitlist/offer/:token", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`waitlist_offer:${clientIp}`, 40, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Troppe richieste ravvicinate. Riprova tra qualche minuto." });
  }
  const token = String(req.params.token || "").trim();
  if (!isValidWaitlistToken(token)) {
    return res.status(400).json({ success: false, reason: "NOT_FOUND", error: "Link non valido." });
  }
  try {
    const db = getAdminDb();
    const result = await getWaitlistOffer(db, token);
    return res.json(result);
  } catch (err: any) {
    console.error("[Waitlist Get Offer Error]:", err);
    return res.status(500).json({ success: false, error: "Impossibile caricare i dettagli dell'offerta." });
  }
});

// 2. Atomic Claim slot (rate-limited & validated)
app.post("/api/waitlist/claim/:token", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`waitlist_claim:${clientIp}`, 15, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Troppe richieste ravvicinate. Riprova tra qualche minuto." });
  }
  const token = String(req.params.token || "").trim();
  if (!isValidWaitlistToken(token)) {
    return res.status(400).json({ success: false, reason: "NOT_FOUND", error: "Link non valido." });
  }
  try {
    const db = getAdminDb();
    const result = await claimWaitlistOffer(db, token);
    return res.json(result);
  } catch (err: any) {
    console.error("[Waitlist Claim Error]:", err);
    return res.status(500).json({ success: false, error: "Errore durante la conferma del posto." });
  }
});

// 3. Decline slot (rate-limited & validated)
app.post("/api/waitlist/decline/:token", async (req, res) => {
  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`waitlist_decline:${clientIp}`, 15, 10 * 60 * 1000);
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: "Troppe richieste ravvicinate. Riprova tra qualche minuto." });
  }
  const token = String(req.params.token || "").trim();
  if (!isValidWaitlistToken(token)) {
    return res.status(400).json({ success: false, error: "Link non valido." });
  }
  try {
    const db = getAdminDb();
    const result = await declineWaitlistOffer(db, token);
    return res.json(result);
  } catch (err: any) {
    console.error("[Waitlist Decline Error]:", err);
    return res.status(500).json({ success: false, error: "Errore durante il rifiuto dell'offerta." });
  }
});

// ==========================================
// AUTOMATIC EMAIL REMINDERS (24H APPOINTMENTS & BIRTHDAYS)
// ==========================================
function formatItalianDateLabel(dateISO: string): string {
  const match = String(dateISO || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateISO;
  const [, y, m, d] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  if (isNaN(dt.getTime())) return dateISO;
  return dt.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

app.post("/api/reminders/dispatch", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const tenant = await resolveTenantAccess(req.authUser!.uid, req.authUser?.email);
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati a questa funzione." });
    }
    const rl = checkRateLimit(`reminders:${tenant.ownerId}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Limite invii promemoria temporaneo raggiunto. Riprova tra qualche minuto." });
    }

    const body = req.body || {};
    const rawAppointments = Array.isArray(body.appointments) ? body.appointments.slice(0, 50) : [];
    const rawBirthdays = Array.isArray(body.birthdays) ? body.birthdays.slice(0, 50) : [];

    if (tenant.resolvedFromDb) {
      if (rawAppointments.length > 0 && !isServerProOrHigher(tenant.plan)) {
        return res.status(403).json({ success: false, error: "I promemoria email 24h sono disponibili nei piani Pro ed Elite AI." });
      }
      if (rawBirthdays.length > 0 && !isServerEliteAI(tenant.plan)) {
        return res.status(403).json({ success: false, error: "Gli auguri di compleanno automatici sono disponibili nel piano Elite AI." });
      }
    }

    const adminDb = adminCredentialsConfigured ? getAdminDb() : null;
    const currentYear = new Date().getFullYear();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const sentAppointmentIds: string[] = [];
    const sentBirthdayCustomerIds: string[] = [];
    let skippedCount = 0;
    let failedCount = 0;
    let anySimulated = false;

    for (const item of rawAppointments) {
      const id = String(item?.id || "").trim();
      const toEmail = String(item?.customerEmail || "").trim();
      if (!id || !emailRegex.test(toEmail)) {
        skippedCount++;
        continue;
      }

      // Atomic server-side deduplication + ownership lock prevents multi-tab duplicates and cross-tenant spoofing
      const lockIso = new Date().toISOString();
      if (adminDb) {
        const apptRef = adminDb.collection("appointments").doc(id);
        const claimed = await adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(apptRef);
          if (!snap.exists) return false;
          const d = snap.data() || {};
          if (d.ownerId !== tenant.ownerId) return false;
          if (d.status === "cancelled" || d.reminder24hSentAt) return false;
          tx.update(apptRef, {
            reminder24hSentAt: lockIso,
            reminder24hChannel: "email",
            updatedAt: lockIso,
          });
          return true;
        });
        if (!claimed) {
          skippedCount++;
          continue;
        }
      }

      const customerName = String(item?.customerName || "Cliente").trim();
      const firstName = customerName.split(" ")[0] || "Cliente";
      const salonName = String(item?.salonName || body.brandName || "Il Tuo Salone").trim();
      const salonAddress = String(item?.salonAddress || "").trim();
      const salonPhone = String(item?.salonPhone || "").trim();
      const serviceName = String(item?.serviceName || "Trattamento in salone").trim();
      const staffName = String(item?.staffName || "Il nostro team").trim();
      const dateISO = String(item?.date || "").trim();
      const timeStr = String(item?.time || "").trim();
      const dateLabel = formatItalianDateLabel(dateISO);

      const html = `
        <div style="font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
          <div style="text-align: center; margin-bottom: 24px; padding-bottom: 20px; border-bottom: 1px solid #f1f5f9;">
            <h2 style="color: #1a3a8f; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.4px;">${escapeHtmlStr(salonName)}</h2>
            <p style="color: #64748b; font-size: 12px; margin: 6px 0 0 0; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px;">Promemoria Appuntamento</p>
          </div>

          <div style="color: #334155; line-height: 1.6; font-size: 15px;">
            <p style="font-weight: 700; font-size: 18px; color: #1a2035; margin-top: 0;">Ciao ${escapeHtmlStr(firstName)}, ti aspettiamo domani!</p>
            <p>Ti ricordiamo con piacere il tuo appuntamento fissato presso <strong>${escapeHtmlStr(salonName)}</strong>:</p>

            <div style="background-color: #eef2ff; border: 1px solid #c7d2fe; padding: 18px 20px; border-radius: 14px; margin: 22px 0;">
              <p style="margin: 0 0 8px 0; font-size: 14px; color: #1a2035;"><strong>Data:</strong> ${escapeHtmlStr(dateLabel)}</p>
              <p style="margin: 0 0 8px 0; font-size: 14px; color: #1a2035;"><strong>Orario:</strong> ${escapeHtmlStr(timeStr)}</p>
              <p style="margin: 0 0 8px 0; font-size: 14px; color: #1a2035;"><strong>Trattamento:</strong> ${escapeHtmlStr(serviceName)}</p>
              <p style="margin: 0; font-size: 14px; color: #1a2035;"><strong>Collaboratore:</strong> ${escapeHtmlStr(staffName)}</p>
            </div>

            ${salonAddress || salonPhone ? `
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 14px 16px; border-radius: 12px; font-size: 13px; color: #475569;">
                ${salonAddress ? `<p style="margin: 0 0 4px 0;"><strong>Sede:</strong> ${escapeHtmlStr(salonAddress)}</p>` : ""}
                ${salonPhone ? `<p style="margin: 0;"><strong>Telefono per spostamenti o info:</strong> ${escapeHtmlStr(salonPhone)}</p>` : ""}
              </div>
            ` : ""}

            <p style="font-size: 13px; color: #64748b; margin-top: 20px;">
              Se avessi bisogno di modificare l'orario, ti preghiamo di contattarci appena possibile${salonPhone ? ` al numero ${escapeHtmlStr(salonPhone)}` : ""}.
            </p>
          </div>

          <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 11px;">
            <p style="margin: 0;">Inviato da ${escapeHtmlStr(salonName)} tramite SforbiciaSmart.</p>
          </div>
        </div>
      `;

      const text = `Ciao ${firstName}, ti ricordiamo il tuo appuntamento presso ${salonName} domani ${dateLabel} alle ${timeStr} (${serviceName} con ${staffName}).${salonPhone ? ` Info/spostamenti: ${salonPhone}` : ""}`;

      try {
        const result = await sendEmailViaZoho({
          to: toEmail,
          subject: `Promemoria appuntamento di domani alle ${timeStr} - ${salonName}`,
          html,
          text,
        });
        if (!result?.success) {
          throw new Error(result?.warning || "Consegna SMTP fallita per promemoria 24h");
        }
        if (result?.simulated) anySimulated = true;
        sentAppointmentIds.push(id);
      } catch (err) {
        console.error(`[AutoReminders] Failed sending appointment reminder ${id}:`, err);
        failedCount++;
        if (adminDb) {
          await adminDb.collection("appointments").doc(id).update({
            reminder24hSentAt: null,
            reminder24hChannel: null,
          }).catch(() => {});
        }
      }
    }

    for (const item of rawBirthdays) {
      const id = String(item?.id || "").trim();
      const toEmail = String(item?.customerEmail || "").trim();
      if (!id || !emailRegex.test(toEmail)) {
        skippedCount++;
        continue;
      }

      // Atomic server-side deduplication + ownership lock for birthday email
      const lockIso = new Date().toISOString();
      if (adminDb) {
        const custRef = adminDb.collection("customers").doc(id);
        const claimed = await adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(custRef);
          if (!snap.exists) return false;
          const d = snap.data() || {};
          if (d.ownerId !== tenant.ownerId) return false;
          if (d.lastBirthdayEmailYear === currentYear) return false;
          tx.update(custRef, {
            lastBirthdayEmailYear: currentYear,
            lastBirthdayEmailSentAt: lockIso,
            updatedAt: lockIso,
          });
          return true;
        });
        if (!claimed) {
          skippedCount++;
          continue;
        }
      }

      const customerName = String(item?.customerName || "Cliente").trim();
      const firstName = customerName.split(" ")[0] || "Cliente";
      const salonName = String(item?.salonName || body.brandName || "Il Tuo Salone").trim();
      const salonAddress = String(item?.salonAddress || "").trim();
      const salonPhone = String(item?.salonPhone || "").trim();
      const giftMessage = String(item?.giftMessage || "").trim();

      const html = `
        <div style="font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
          <div style="text-align: center; margin-bottom: 24px; padding-bottom: 20px; border-bottom: 1px solid #f1f5f9;">
            <h2 style="color: #1a3a8f; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.4px;">${escapeHtmlStr(salonName)}</h2>
            <p style="color: #d97706; font-size: 12px; margin: 6px 0 0 0; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px;">Buon Compleanno!</p>
          </div>

          <div style="color: #334155; line-height: 1.65; font-size: 15px;">
            <p style="font-weight: 700; font-size: 20px; color: #1a2035; margin-top: 0;">Tanti Auguri ${escapeHtmlStr(firstName)}! 🎂</p>
            <p>Tutto il team di <strong>${escapeHtmlStr(salonName)}</strong> desidera farti i migliori auguri di cuore per il tuo compleanno.</p>

            ${giftMessage ? `
              <div style="background-color: #fffbeb; border: 1px solid #fde68a; padding: 18px 20px; border-radius: 14px; margin: 22px 0;">
                <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.6px; color: #b45309;">Un pensiero speciale per te</p>
                <p style="margin: 0; font-size: 15px; font-weight: 600; color: #78350f;">${escapeHtmlStr(giftMessage)}</p>
              </div>
            ` : ""}

            <p>Quando vuoi concederti un momento di cura e stile, saremo felici di accoglierti in salone.</p>

            ${salonAddress || salonPhone ? `
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 14px 16px; border-radius: 12px; font-size: 13px; color: #475569; margin-top: 18px;">
                ${salonAddress ? `<p style="margin: 0 0 4px 0;"><strong>Dove siamo:</strong> ${escapeHtmlStr(salonAddress)}</p>` : ""}
                ${salonPhone ? `<p style="margin: 0;"><strong>Contattaci per prenotare:</strong> ${escapeHtmlStr(salonPhone)}</p>` : ""}
              </div>
            ` : ""}
          </div>

          <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 11px;">
            <p style="margin: 0;">Con affetto da ${escapeHtmlStr(salonName)} — tramite SforbiciaSmart.</p>
          </div>
        </div>
      `;

      const text = `Tanti Auguri di Buon Compleanno ${firstName} da tutto il team di ${salonName}!${giftMessage ? ` ${giftMessage}` : ""}${salonPhone ? ` Prenota al: ${salonPhone}` : ""}`;

      try {
        const result = await sendEmailViaZoho({
          to: toEmail,
          subject: `Buon Compleanno ${firstName}! Un augurio speciale da ${salonName}`,
          html,
          text,
        });
        if (!result?.success) {
          throw new Error(result?.warning || "Consegna SMTP fallita per auguri compleanno");
        }
        if (result?.simulated) anySimulated = true;
        sentBirthdayCustomerIds.push(id);
      } catch (err) {
        console.error(`[AutoReminders] Failed sending birthday greeting ${id}:`, err);
        failedCount++;
        if (adminDb) {
          await adminDb.collection("customers").doc(id).update({
            lastBirthdayEmailYear: null,
            lastBirthdayEmailSentAt: null,
          }).catch(() => {});
        }
      }
    }

    return res.json({
      success: true,
      sentAppointmentIds,
      sentBirthdayCustomerIds,
      skippedCount,
      failedCount,
      simulated: anySimulated,
    });
  } catch (err: any) {
    console.error("[AutoReminders Dispatch Error]:", err);
    return res.status(500).json({ success: false, error: err.message || "Errore durante l'invio dei promemoria." });
  }
});

app.post("/api/reviews/send-invite", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const tenant = await resolveTenantAccess(req.authUser!.uid, req.authUser?.email);
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati a questa funzione." });
    }
    if (tenant.resolvedFromDb && !isServerEliteAI(tenant.plan)) {
      return res.status(403).json({ success: false, error: "L'invio di inviti recensione Google è disponibile esclusivamente nel piano Elite AI." });
    }
    const rl = checkRateLimit(`reviews:${tenant.ownerId}`, 30, 60 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Limite orario inviti recensione raggiunto. Riprova più tardi." });
    }

    const body = req.body || {};
    const appointmentId = typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";
    const customerEmail = String(body.customerEmail || "").trim();
    const customerName = String(body.customerName || "Cliente").trim();
    const salonName = String(body.salonName || "Il Tuo Salone").trim();
    const salonAddress = String(body.salonAddress || "").trim();
    const salonPhone = String(body.salonPhone || "").trim();
    const serviceName = String(body.serviceName || "").trim();
    const rawReviewUrl = String(body.googleReviewUrl || "").trim();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRegex.test(customerEmail)) {
      return res.status(400).json({ success: false, error: "Indirizzo email cliente non valido." });
    }

    let parsedReviewUrl: URL;
    try {
      parsedReviewUrl = new URL(rawReviewUrl);
      if (parsedReviewUrl.protocol !== "https:" && parsedReviewUrl.protocol !== "http:") {
        throw new Error("Protocollo non valido");
      }
    } catch {
      return res.status(400).json({ success: false, error: "Link recensioni Google non valido." });
    }

    if (rawReviewUrl.length > 512) {
      return res.status(400).json({ success: false, error: "Link recensioni Google troppo lungo." });
    }

    const adminDb = adminCredentialsConfigured ? getAdminDb() : null;
    if (adminDb && appointmentId) {
      const apptRef = adminDb.collection("appointments").doc(appointmentId);
      const claimed = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(apptRef);
        if (!snap.exists) return "not_found";
        const d = snap.data() || {};
        if (d.ownerId !== tenant.ownerId) return "forbidden";
        if (d.reviewEmailSentAt) return "already_sent";
        tx.update(apptRef, {
          reviewEmailSentAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return "claimed";
      });
      if (claimed === "forbidden") {
        return res.status(403).json({ success: false, error: "Appuntamento non appartenente a questo salone." });
      }
      if (claimed === "already_sent") {
        return res.status(409).json({ success: false, error: "Invito recensione già inviato per questo appuntamento." });
      }
    }

    const safeReviewUrl = parsedReviewUrl.toString();
    const firstName = customerName.split(" ")[0] || "Cliente";

    const html = `
      <div style="font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eef2f6; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.02);">
        <div style="text-align: center; margin-bottom: 24px; padding-bottom: 20px; border-bottom: 1px solid #f1f5f9;">
          <h2 style="color: #1a3a8f; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.4px;">${escapeHtmlStr(salonName)}</h2>
          <p style="color: #d97706; font-size: 12px; margin: 6px 0 0 0; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px;">Grazie per la tua visita ⭐</p>
        </div>

        <div style="color: #334155; line-height: 1.65; font-size: 15px;">
          <p style="font-weight: 700; font-size: 18px; color: #1a2035; margin-top: 0;">Ciao ${escapeHtmlStr(firstName)},</p>
          <p>grazie di cuore per aver scelto <strong>${escapeHtmlStr(salonName)}</strong>${serviceName ? ` (${escapeHtmlStr(serviceName)})` : ""}!</p>
          <p>La tua opinione per noi è preziosa: ci vogliono solo <strong>30 secondi</strong> per raccontare come ti sei trovato e aiutare altri clienti a scoprirci.</p>

          <div style="text-align: center; margin: 30px 0;">
            <a href="${escapeHtmlStr(safeReviewUrl)}" target="_blank" rel="noopener noreferrer" style="background-color: #1a3a8f; color: #ffffff; padding: 15px 32px; text-decoration: none; font-size: 15px; font-weight: 700; border-radius: 12px; display: inline-block; box-shadow: 0 4px 12px rgba(26, 58, 143, 0.22);">
              ⭐ Lascia una recensione su Google
            </a>
          </div>

          ${salonAddress || salonPhone ? `
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 14px 16px; border-radius: 12px; font-size: 13px; color: #475569; margin-top: 18px;">
              ${salonAddress ? `<p style="margin: 0 0 4px 0;"><strong>Sede:</strong> ${escapeHtmlStr(salonAddress)}</p>` : ""}
              ${salonPhone ? `<p style="margin: 0;"><strong>Telefono:</strong> ${escapeHtmlStr(salonPhone)}</p>` : ""}
            </div>
          ` : ""}

          <p style="font-size: 12px; color: #64748b; word-break: break-all; margin-top: 22px;">
            Se il pulsante non funziona, puoi aprire questo link:<br>
            <a href="${escapeHtmlStr(safeReviewUrl)}" style="color: #1a3a8f; text-decoration: underline;">${escapeHtmlStr(safeReviewUrl)}</a>
          </p>
        </div>

        <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #f1f5f9; text-align: center; color: #94a3b8; font-size: 11px;">
          <p style="margin: 0;">Inviato da ${escapeHtmlStr(salonName)} tramite SforbiciaSmart.</p>
        </div>
      </div>
    `;

    const text = `Ciao ${firstName}, grazie per aver scelto ${salonName}! Se ti fa piacere, lasciaci una recensione su Google in 30 secondi: ${safeReviewUrl}`;

    let mailResult;
    try {
      mailResult = await sendEmailViaZoho({
        to: customerEmail,
        subject: `Come ti sei trovato da ${salonName}? Lascia una recensione ⭐`,
        html,
        text,
        fromName: salonName,
      });
    } catch (mailErr) {
      if (adminDb && appointmentId) {
        await adminDb.collection("appointments").doc(appointmentId).update({ reviewEmailSentAt: null }).catch(() => {});
      }
      throw mailErr;
    }

    return res.json({
      success: true,
      simulated: Boolean(mailResult?.simulated),
    });
  } catch (err: any) {
    console.error("[ReviewInvite Error]:", err);
    return res.status(500).json({ success: false, error: err.message || "Errore durante l'invio dell'invito recensione." });
  }
});

// ==========================================
// VOICE BOOKING AI PARSER (Audio / Transcript -> Structured Salon Appointment)
// ==========================================
app.post("/api/booking/parse-voice", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUid = req.authUser?.uid || "";
    const rl = checkRateLimit(`voice-booking:${authUid}`, 35, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: `Troppe richieste vocali ravvicinate. Riprova tra ${rl.retryAfterSec} secondi.`,
      });
    }

    const tenant = await resolveTenantAccess(authUid, req.authUser?.email);
    if (!tenant) {
      return res.status(403).json({ success: false, error: "Impossibile verificare l'account salone." });
    }
    if (tenant.role === "operator") {
      return res.status(403).json({ success: false, error: "Gli account Operatore non sono abilitati alla Prenotazione Vocale AI." });
    }
    if (tenant.resolvedFromDb && !isServerProOrHigher(tenant.plan)) {
      return res.status(403).json({
        success: false,
        error: "La Prenotazione Vocale AI è disponibile dai piani Pro ed Elite AI.",
      });
    }

    const body = req.body || {};
    const rawAudioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
    const rawAudioMime = typeof body.audioMimeType === "string" ? body.audioMimeType.trim().toLowerCase() : "audio/webm";
    const rawTranscriptInput = typeof body.transcript === "string" ? body.transcript.trim().slice(0, 1000) : "";
    const lockToSalon = Boolean(body.lockToSalon);

    if (!rawAudioBase64 && !rawTranscriptInput) {
      return res.status(400).json({
        success: false,
        error: "Registra un comando vocale oppure scrivi il testo della prenotazione.",
      });
    }

    if (rawAudioBase64.length > 8 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: "Registrazione audio troppo lunga (massimo 30 secondi).",
      });
    }

    // Normalize MIME type (strip codec parameters like ";codecs=opus")
    const baseMime = rawAudioMime.split(";")[0].trim();
    const ALLOWED_AUDIO_MIMES = new Set([
      "audio/webm",
      "audio/mp4",
      "audio/m4a",
      "audio/x-m4a",
      "audio/mpeg",
      "audio/mp3",
      "audio/ogg",
      "audio/wav",
      "audio/aac",
    ]);
    const safeMime = ALLOWED_AUDIO_MIMES.has(baseMime) ? baseMime : "audio/webm";
    const cleanAudioBase64 = rawAudioBase64.includes(",")
      ? rawAudioBase64.split(",").pop() || ""
      : rawAudioBase64;

    const todayIso =
      typeof body.todayIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.todayIso)
        ? body.todayIso
        : new Date().toISOString().slice(0, 10);
    const todayWeekday = typeof body.todayWeekday === "string" ? body.todayWeekday.slice(0, 32) : "";
    const currentTime =
      typeof body.currentTime === "string" && /^\d{2}:\d{2}$/.test(body.currentTime)
        ? body.currentTime
        : "09:00";

    const salonsList = Array.isArray(body.salons)
      ? body.salons.slice(0, 50).map((s: any) => ({
          id: String(s?.id || "").slice(0, 128),
          name: String(s?.name || "").slice(0, 100),
          hours: String(s?.hours || "").slice(0, 100),
        })).filter((s: any) => s.id && s.name)
      : [];

    const defaultSalonId =
      typeof body.defaultSalonId === "string" && salonsList.some((s: any) => s.id === body.defaultSalonId)
        ? body.defaultSalonId
        : salonsList[0]?.id || "";

    const customersList = Array.isArray(body.customers)
      ? body.customers.slice(0, 600).map((c: any) => ({
          id: String(c?.id || "").slice(0, 128),
          name: String(c?.name || "").slice(0, 100),
          phone: String(c?.phone || "").slice(0, 32),
          salonId: String(c?.salonId || "").slice(0, 128),
        })).filter((c: any) => c.id && c.name)
      : [];

    const servicesList = Array.isArray(body.services)
      ? body.services.slice(0, 250).map((s: any) => ({
          id: String(s?.id || "").slice(0, 128),
          name: String(s?.name || "").slice(0, 100),
          price: Number(s?.price || 0),
          duration: Number(s?.duration || 30),
          salonIds: Array.isArray(s?.salonIds) ? s.salonIds.map((x: any) => String(x)) : [],
        })).filter((s: any) => s.id && s.name)
      : [];

    const teamList = Array.isArray(body.team)
      ? body.team.slice(0, 120).map((t: any) => ({
          id: String(t?.id || "").slice(0, 128),
          name: String(t?.name || "").slice(0, 100),
          role: String(t?.role || "").slice(0, 64),
          salonIds: Array.isArray(t?.salonIds) ? t.salonIds.map((x: any) => String(x)) : [],
        })).filter((t: any) => t.name)
      : [];

    // Single-pass multimodal or text extraction (fast 10s budget to avoid proxy gateway timeouts)
    let resolvedTranscript = rawTranscriptInput;
    let usedDirectMultimodal = false;

    const activeSalonObj = salonsList.find((s: any) => s.id === defaultSalonId) || salonsList[0] || null;

    const systemInstruction = `Sei l'assistente vocale intelligente di SforbiciaSmart (gestionale italiano per parrucchieri, saloni donna/uomo e barber shop).
Il tuo compito è estrarre i dati strutturati di un appuntamento da un comando vocale in italiano e abbinarli con intelligenza semantica alle entità reali della sede selezionata.

REGOLE RIGIDE DI ESTRAZIONE E CORRISPONDENZA INTELLIGENTE:
1. Data odierna di riferimento: ${todayIso}${todayWeekday ? ` (${todayWeekday})` : ""}, ora attuale: ${currentTime}.
   - Calcola date relative in formato YYYY-MM-DD ("oggi" = ${todayIso}, "domani" = +1 giorno, "dopodomani" = +2 giorni, "lunedì/martedì/mercoledì/giovedì/venerdì/sabato/domenica" = la prossima data futura di quel giorno della settimana).
   - Se la data non viene detta, usa "${todayIso}".
2. Orario in formato HH:MM (24 ore, es. "16:30", "09:00"):
   - Interpreta orari parlati italiani ("alle 4" o "alle 4 del pomeriggio" -> "16:00", "alle 3 e mezza" -> "15:30", "alle 9 e mezza" -> "09:30", "alle 10 e un quarto" -> "10:15", "mezzogiorno" -> "12:00", "alle 11 meno un quarto" -> "10:45").
   - Se l'orario non viene detto, restituisci "" in "time".
3. Sede ("salonId"):
   - La sede operativa pre-selezionata dall'utente è "${defaultSalonId}" (${activeSalonObj?.name || "Sede principale"}).
   - ${lockToSalon ? `L'utente è bloccato sulla sede "${defaultSalonId}": imposta SEMPRE "salonId": "${defaultSalonId}".` : `Usa "${defaultSalonId}" a meno che l'utente non nomini esplicitamente a voce il nome di un'altra sede presente in "salons".`}
4. Cliente ("customerId", "customerCandidateIds", "spokenCustomerName", "spokenCustomerPhone"):
   - Cerca nella lista "customers" della sede scelta (anche per solo nome, solo cognome, soprannome o somiglianza fonetica da trascrizione vocale, es. "Gianluca" vs "Gian Luca", "De Santis" vs "Desantis").
   - Se trovi UN SOLO cliente corrispondente chiaramente, imposta "customerId" al suo "id" e metti il suo id anche in "customerCandidateIds".
   - Se ci sono PIÙ clienti omonimi o compatibili (es. l'utente dice solo "Marco" e ci sono "Marco Rossi" e "Marco Bianchi"), metti tutti i loro ID in "customerCandidateIds" (massimo 5) e imposta "customerId" al primo.
   - Se NON esiste nessun cliente compatibile, imposta "customerId": null, "customerCandidateIds": [], metti in "spokenCustomerName" il nome pronunciato (con iniziali maiuscole, es. "Marco Rossi") e in "spokenCustomerPhone" l'eventuale telefono pronunciato.
5. Servizi ("serviceIds", "serviceCandidateIds", "spokenServices", "unmatchedSpokenServices") — MATCH SEMANTICO INTELLIGENTE:
   - Chi parla spesso NON dice il nome esatto del listino ma usa termini colloquiali o sinonimi da salone. DEVI intercettare il servizio giusto in "services" per SIGNIFICATO, categoria e sinonimi:
     * "taglio", "capelli", "forbici", "sfumatura", "rasatura capelli", "spuntatina" -> abbina il servizio di Taglio (es. "Taglio Uomo", "Taglio Donna", "Haircut", "Taglio & Piega", "Taglio Stilizzato"; se il cliente ha un nome maschile preferisci il taglio uomo/barber, se femminile preferisci taglio donna).
     * "barba", "rasatura", "panno caldo", "regolazione barba", "baffi" -> abbina il servizio Barba (es. "Barba Tradizionale", "Modellatura Barba", "Shave").
     * "colore", "tinta", "ritocco", "ricrescita", "copertura bianchi", "riflessante" -> abbina il servizio Colore / Tinta.
     * "schiariture", "colpi di sole", "meches", "balayage", "shatush", "decolorazione" -> abbina il servizio di Schiariture / Balayage / Meches.
     * "piega", "messa in piega", "phon", "piastra", "onde", "brushing" -> abbina il servizio Piega / Styling.
     * "shampoo", "lavaggio", "trattamento", "maschera", "ricostruzione", "cheratina" -> abbina il servizio Trattamento / Lavaggio corrispondente.
   - Se l'utente chiede una combinazione (es. "taglio e barba") e in listino esiste sia il pacchetto combinato ("Taglio + Barba") sia i singoli, seleziona il pacchetto combinato (o i due singoli se non esiste il pacchetto), e metti eventuali varianti simili in "serviceCandidateIds" così l'utente può cambiarle con 1 tocco.
   - Metti in "unmatchedSpokenServices" SOLO i servizi richiesti a voce che non hanno NESSUNA attinenza con alcun servizio del listino.
6. Collaboratore ("staffNames", "spokenStaffNames"):
   - In "spokenStaffNames" inserisci i nomi dei collaboratori nominati a voce (es. ["Giulia"]).
   - In "staffNames" abbina il campo "name" ESATTO dalla lista "team" anche se l'utente ha detto solo il nome di battesimo o una variante fonetica (es. "con Luca" -> ["Luca Verdi"]).
   - Se non viene nominato nessun collaboratore, restituisci [] sia in "staffNames" sia in "spokenStaffNames".
7. Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura:
{
  "transcript": "string",
  "salonId": "string",
  "customerId": "string | null",
  "customerCandidateIds": ["string"],
  "spokenCustomerName": "string",
  "spokenCustomerPhone": "string",
  "serviceIds": ["string"],
  "serviceCandidateIds": ["string"],
  "spokenServices": ["string"],
  "unmatchedSpokenServices": ["string"],
  "staffNames": ["string"],
  "spokenStaffNames": ["string"],
  "date": "YYYY-MM-DD",
  "time": "HH:MM o stringa vuota",
  "notes": "string",
  "warnings": ["string"]
}`;

    const contextPayload = JSON.stringify({
      defaultSalonId,
      salons: salonsList,
      customers: customersList.slice(0, 300),
      services: servicesList,
      team: teamList,
    });

    let contents: any;
    if (resolvedTranscript) {
      contents = `Comando vocale trascritto: "${resolvedTranscript}"\n\nDati reali del salone (JSON):\n${contextPayload}`;
    } else {
      usedDirectMultimodal = true;
      contents = [
        {
          inlineData: {
            mimeType: safeMime,
            data: cleanAudioBase64,
          },
        },
        {
          text: `Ascolta attentamente questo audio in italiano, trascrivilo fedelmente nel campo "transcript" ed estrai tutti i campi della prenotazione abbinandoli ai dati reali del salone qui sotto (JSON):\n${contextPayload}`,
        },
      ];
    }

    const { text: rawJsonText, modelUsed } = await generateTextWithWaterfall({
      contents,
      systemInstruction,
      responseMimeType: "application/json",
      timeoutMs: 18000,
    });

    const cleanedJson = rawJsonText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsedRaw: any;
    try {
      parsedRaw = JSON.parse(cleanedJson);
    } catch {
      const startIdx = cleanedJson.indexOf("{");
      const endIdx = cleanedJson.lastIndexOf("}");
      if (startIdx !== -1 && endIdx > startIdx) {
        parsedRaw = JSON.parse(cleanedJson.slice(startIdx, endIdx + 1));
      } else {
        throw new Error("L'AI non è riuscita a interpretare il comando vocale. Riprova parlando chiaramente.");
      }
    }

    // Strict server-side sanitization against real tenant IDs
    const validSalonIds = new Set(salonsList.map((s: any) => s.id));
    const validCustomerIds = new Set(customersList.map((c: any) => c.id));
    const validServiceIds = new Set(servicesList.map((s: any) => s.id));
    const validTeamNames = new Set(teamList.map((t: any) => t.name));

    const safeSalonId = lockToSalon
      ? defaultSalonId
      : typeof parsedRaw?.salonId === "string" && validSalonIds.has(parsedRaw.salonId)
      ? parsedRaw.salonId
      : defaultSalonId;

    const safeCustomerCandidateIds: string[] = Array.isArray(parsedRaw?.customerCandidateIds)
      ? Array.from(
          new Set<string>(
            parsedRaw.customerCandidateIds
              .map((id: any) => String(id || ""))
              .filter((id: string) => validCustomerIds.has(id))
          )
        ).slice(0, 6)
      : [];

    const safeCustomerId =
      typeof parsedRaw?.customerId === "string" && validCustomerIds.has(parsedRaw.customerId)
        ? parsedRaw.customerId
        : safeCustomerCandidateIds[0] || null;

    const safeServiceIds: string[] = Array.isArray(parsedRaw?.serviceIds)
      ? Array.from(
          new Set<string>(
            parsedRaw.serviceIds
              .map((id: any) => String(id || ""))
              .filter((id: string) => validServiceIds.has(id))
          )
        )
      : [];

    const safeServiceCandidateIds: string[] = Array.isArray(parsedRaw?.serviceCandidateIds)
      ? Array.from(
          new Set<string>(
            parsedRaw.serviceCandidateIds
              .map((id: any) => String(id || ""))
              .filter((id: string) => validServiceIds.has(id))
          )
        ).slice(0, 8)
      : [];

    const safeStaffNames: string[] = Array.isArray(parsedRaw?.staffNames)
      ? Array.from(
          new Set<string>(
            parsedRaw.staffNames
              .map((n: any) => String(n || ""))
              .filter((n: string) => validTeamNames.has(n))
          )
        )
      : [];

    const safeDate =
      typeof parsedRaw?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsedRaw.date)
        ? parsedRaw.date
        : todayIso;

    const safeTime =
      typeof parsedRaw?.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsedRaw.time)
        ? parsedRaw.time
        : "";

    const finalTranscript =
      resolvedTranscript ||
      (typeof parsedRaw?.transcript === "string" ? parsedRaw.transcript.trim().slice(0, 1000) : "");

    const safeWarnings: string[] = Array.isArray(parsedRaw?.warnings)
      ? parsedRaw.warnings.map((w: any) => String(w || "").trim()).filter(Boolean).slice(0, 5)
      : [];

    if (!finalTranscript && usedDirectMultimodal) {
      return res.status(422).json({
        success: false,
        error: "Non ho sentito nessuna voce nella registrazione. Riprova avvicinandoti al microfono.",
      });
    }

    return res.json({
      success: true,
      modelUsed,
      parsed: {
        transcript: finalTranscript,
        salonId: safeSalonId,
        customerId: safeCustomerId,
        customerCandidateIds: safeCustomerCandidateIds,
        spokenCustomerName: typeof parsedRaw?.spokenCustomerName === "string" ? parsedRaw.spokenCustomerName.trim().slice(0, 120) : "",
        spokenCustomerPhone: typeof parsedRaw?.spokenCustomerPhone === "string" ? parsedRaw.spokenCustomerPhone.trim().slice(0, 32) : "",
        serviceIds: safeServiceIds,
        serviceCandidateIds: safeServiceCandidateIds,
        spokenServices: Array.isArray(parsedRaw?.spokenServices)
          ? parsedRaw.spokenServices.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 10)
          : [],
        unmatchedSpokenServices: Array.isArray(parsedRaw?.unmatchedSpokenServices)
          ? parsedRaw.unmatchedSpokenServices.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 10)
          : [],
        staffNames: safeStaffNames,
        spokenStaffNames: Array.isArray(parsedRaw?.spokenStaffNames)
          ? parsedRaw.spokenStaffNames.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 10)
          : [],
        date: safeDate,
        time: safeTime,
        notes: typeof parsedRaw?.notes === "string" ? parsedRaw.notes.trim().slice(0, 300) : "",
        warnings: safeWarnings,
      },
    });
  } catch (err: any) {
    console.error("[VoiceBooking Parse Error]:", err);
    if (isPrepayDepletedError(err) || String(err?.message || "").includes("PREPAY_CREDITS_DEPLETED")) {
      return res.status(429).json({
        success: false,
        error: "Servizio AI momentaneamente non disponibile per limite crediti API.",
      });
    }
    return res.status(500).json({
      success: false,
      error: "Errore durante l'analisi del comando vocale. Riprova parlando chiaramente.",
    });
  }
});

// Mount Online Booking public & staff management routes
app.use(
  createOnlineBookingRouter({
    getAdminDb,
    isAdminConfigured: () => adminCredentialsConfigured,
    requireFirebaseAuth: requireAuth,
    resolveTenantAccess,
    checkRateLimit,
    getClientIp,
    resolvePublicAppUrl,
    sendEmailViaZoho,
  })
);

// ==========================================
// CHURN MICRO-SURVEY, ONBOARDING EMAIL SEQUENCE & STORE REVIEWER DEMO SEED
// ==========================================
app.post("/api/feedback/churn", requireAuth, async (req: AuthenticatedRequest, res) => {
  const { actionType, reason, notes, previousPlan } = req.body || {};
  const cleanReason = String(reason || "").trim().slice(0, 160);
  const cleanNotes = String(notes || "").trim().slice(0, 600);
  const cleanAction = actionType === "account_delete" ? "account_delete" : "plan_downgrade";

  if (!cleanReason && !cleanNotes) {
    return res.json({ success: true, recorded: false });
  }

  if (adminCredentialsConfigured) {
    try {
      await getAdminDb().collection("churn_feedback").add({
        ownerId: req.authUser!.uid,
        email: req.authUser?.email || "",
        actionType: cleanAction,
        previousPlan: String(previousPlan || "unknown").slice(0, 40),
        reason: cleanReason,
        notes: cleanNotes,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn("[Churn Feedback] Non-blocking write warning:", err);
    }
  }
  return res.json({ success: true, recorded: true });
});

app.post("/api/onboarding/check-sequence", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!adminCredentialsConfigured) {
    return res.json({ success: true, stepSent: null });
  }
  const uid = req.authUser!.uid;
  const email = (req.authUser?.email || "").trim();
  if (!email) {
    return res.json({ success: true, stepSent: null });
  }

  try {
    const db = getAdminDb();
    const userSnap = await db.collection("users").doc(uid).get();
    if (userSnap.exists && userSnap.data()?.role && userSnap.data()?.role !== "owner") {
      return res.json({ success: true, stepSent: null });
    }

    const settingsRef = db.collection("business_settings").doc(uid);
    const settingsSnap = await settingsRef.get();
    const sData = settingsSnap.exists ? settingsSnap.data() || {} : {};

    let createdAtIso = String(sData.trialStartDate || sData.createdAt || "");
    if (!createdAtIso) {
      try {
        const authRecord = await getAuth().getUser(uid);
        createdAtIso = authRecord.metadata.creationTime
          ? new Date(authRecord.metadata.creationTime).toISOString()
          : new Date().toISOString();
      } catch {
        createdAtIso = new Date().toISOString();
      }
    }

    const elapsedDays = Math.floor((Date.now() - new Date(createdAtIso).getTime()) / (1000 * 60 * 60 * 24));
    const ownerName = String(sData.ownerNome || email.split("@")[0] || "Titolare");
    const appUrl = resolvePublicAppUrl(req);

    let stepToSend: "day1" | "day3" | "day6" | null = null;
    if (elapsedDays >= 6 && !sData.onboardingDay6SentAt) {
      stepToSend = "day6";
    } else if (elapsedDays >= 3 && elapsedDays < 6 && !sData.onboardingDay3SentAt) {
      stepToSend = "day3";
    } else if (elapsedDays >= 1 && elapsedDays < 3 && !sData.onboardingDay1SentAt) {
      stepToSend = "day1";
    }

    if (!stepToSend) {
      return res.json({ success: true, stepSent: null, elapsedDays });
    }

    const templates = {
      day1: {
        field: "onboardingDay1SentAt",
        subject: "Giorno 1 su SforbiciaSmart: configura Sede, Team e Listino in 3 minuti",
        title: "Primi passi nel tuo Salone Cloud",
        bodyHtml: `<p>Ciao <strong>${escapeHtmlStr(ownerName)}</strong>,</p>
          <p>per rendere operativa al 100% la tua agenda ti bastano tre passaggi veloci:</p>
          <ol>
            <li><strong>I miei Saloni:</strong> inserisci gli orari di apertura e il link recensioni Google della sede.</li>
            <li><strong>Team &amp; Collaboratori:</strong> aggiungi i tuoi operatori (e, se hai il piano Pro/Elite AI, attiva il loro login dedicato o l'Import Excel massivo).</li>
            <li><strong>Servizi &amp; Clienti:</strong> carica il tuo listino trattamenti e importa la tua rubrica clienti.</li>
          </ol>`,
      },
      day3: {
        field: "onboardingDay3SentAt",
        subject: "Giorno 3 su SforbiciaSmart: attiva Prenotazioni Online 24/7 (Link & QR) e Lista d'Attesa",
        title: "Riempi l'agenda anche quando il salone è chiuso",
        bodyHtml: `<p>Ciao <strong>${escapeHtmlStr(ownerName)}</strong>,</p>
          <p>sapevi che oltre il 40% delle prenotazioni in salone avviene fuori orario di apertura?</p>
          <ul>
            <li><strong>Prenotazioni Online 24/7:</strong> dalla voce <em>Prenotazioni Online</em> puoi attivare il link pubblico del tuo salone e scaricare il QR Code da esporre in vetrina o su Instagram.</li>
            <li><strong>Lista d'Attesa WhatsApp:</strong> quando un cliente disdice all'ultimo minuto, invia con 1 clic il Magic Link WhatsApp per riempire subito la poltrona vuota.</li>
          </ul>`,
      },
      day6: {
        field: "onboardingDay6SentAt",
        subject: "Giorno 6 su SforbiciaSmart: Cronologia Schede Tecniche, Utile Netto e Specchio Look AI",
        title: "Porta lo scontrino medio e la consulenza al livello superiore",
        bodyHtml: `<p>Ciao <strong>${escapeHtmlStr(ownerName)}</strong>,</p>
          <p>ecco tre strumenti avanzati di SforbiciaSmart che fanno la differenza ogni giorno in poltrona e alla cassa:</p>
          <ul>
            <li><strong>Cronologia Schede Tecniche:</strong> salva formule colore, ossigeni e tempi di posa datati per ogni cliente, consultabili anche dai tuoi operatori.</li>
            <li><strong>Cassa &amp; Rendicontazione Utile Netto:</strong> controlla incassi, provvigioni collaboratori e spese fisse/variabili del salone.</li>
            <li><strong>Specchio Virtuale Look AI &amp; Recensioni Google Automatiche:</strong> mostra l'anteprima Prima/Dopo del nuovo taglio o balayage e invia in automatico l'invito recensione Google dopo il check-out.</li>
          </ul>`,
      },
    };

    const chosen = templates[stepToSend];
    await settingsRef.set(
      {
        [chosen.field]: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    await sendEmailViaZoho({
      to: email,
      subject: chosen.subject,
      html: `<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;color:#1a2035;">
        <h2 style="color:#1a3a8f;margin-bottom:12px;">${chosen.title}</h2>
        ${chosen.bodyHtml}
        <p style="margin-top:24px;">
          <a href="${appUrl}" style="background:#1a3a8f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold;display:inline-block;">Apri SforbiciaSmart</a>
        </p>
      </div>`,
    });

    return res.json({ success: true, stepSent: stepToSend });
  } catch (err: any) {
    console.warn("[Onboarding Sequence] Check warning:", err?.message || err);
    return res.json({ success: true, stepSent: null });
  }
});

// Idempotent Reviewer Demo Provisioning & Seed endpoint (Strictly restricted to platform owner)
app.post("/api/admin/seed-reviewer-demo", requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!adminCredentialsConfigured) {
    return res.status(503).json({ success: false, error: "Firebase Admin non configurato." });
  }
  const callerEmail = String(req.authUser?.email || "").trim().toLowerCase();
  const isPlatformOwner = callerEmail === "emanuelegramegna27@gmail.com";
  const isReviewerSelf = callerEmail === "reviewer@sforbiciasmart.app";
  if (!isPlatformOwner && !isReviewerSelf) {
    return res.status(403).json({ success: false, error: "Operazione riservata al titolare della piattaforma." });
  }

  const demoEmail = "reviewer@sforbiciasmart.app";
  const requestedPassword = String(req.body?.password || process.env.REVIEWER_DEMO_PASSWORD || "").trim();
  const resetDemoData = Boolean(req.body?.resetDemoData);

  if (isPlatformOwner && requestedPassword.length > 0 && requestedPassword.length < 8) {
    return res.status(400).json({ success: false, error: "La password dell'account demo deve contenere almeno 8 caratteri." });
  }

  try {
    const adminAuth = getAuth();
    const db = getAdminDb();
    const nowIso = new Date().toISOString();

    let reviewerUid = req.authUser!.uid;
    let authStatus: "created" | "updated" | "existing" = "existing";

    if (isPlatformOwner) {
      try {
        const existingUser = await adminAuth.getUserByEmail(demoEmail);
        reviewerUid = existingUser.uid;
        if (requestedPassword) {
          await adminAuth.updateUser(reviewerUid, {
            password: requestedPassword,
            emailVerified: true,
            displayName: "Atelier Milano Demo",
            disabled: false,
          });
          authStatus = "updated";
        } else if (!existingUser.emailVerified || existingUser.disabled) {
          await adminAuth.updateUser(reviewerUid, {
            emailVerified: true,
            disabled: false,
          });
          authStatus = "updated";
        }
      } catch (lookupErr: any) {
        if (lookupErr?.code === "auth/user-not-found") {
          if (!requestedPassword || requestedPassword.length < 8) {
            return res.status(400).json({
              success: false,
              error: "Inserisci una password (minimo 8 caratteri) per creare l'account demo revisori.",
            });
          }
          const createdUser = await adminAuth.createUser({
            email: demoEmail,
            password: requestedPassword,
            emailVerified: true,
            displayName: "Atelier Milano Demo",
          });
          reviewerUid = createdUser.uid;
          authStatus = "created";
        } else {
          throw lookupErr;
        }
      }
    }

    // Ensure reviewer profile & active Elite AI plan (zero paywall / zero email verification blocker)
    await db.collection("users").doc(reviewerUid).set(
      {
        uid: reviewerUid,
        name: "Atelier Milano Demo",
        email: demoEmail,
        phone: "+39021234567",
        role: "admin",
        tenant_id: reviewerUid,
        emailVerified: true,
        emailVerifiedAt: nowIso,
        legalConsentAcceptedAt: nowIso,
        legalConsentVersion: "2026-04-06",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    await db.collection("business_settings").doc(reviewerUid).set(
      {
        ownerId: reviewerUid,
        ownerNome: "Atelier Milano Demo",
        ownerTelefono: "+39021234567",
        ragioneSociale: "Atelier Milano Demo",
        partitaIvaPrincipale: "",
        sedeLegale: "Via Torino 45, 20123 Milano (MI)",
        userPlan: "elite_ai",
        subscriptionStatus: "active",
        billingCycle: "yearly",
        emailRemindersEnabled: true,
        birthdayEmailsEnabled: true,
        reviewEmailsEnabled: true,
        estimatedTaxRate: 25,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    const existingSalons = await db.collection("salons").where("ownerId", "==", reviewerUid).limit(1).get();
    if (!existingSalons.empty && !resetDemoData) {
      return res.json({
        success: true,
        seeded: false,
        authStatus,
        demoEmail,
        reviewerUid,
        salonId: existingSalons.docs[0].id,
        message: "Account demo revisori verificato e pronto con piano Elite AI e dati salone già presenti.",
      });
    }

    const batch = db.batch();
    const today = new Date();
    const todayIso = today.toISOString().slice(0, 10);
    const tomorrowIso = new Date(today.getTime() + 86400000).toISOString().slice(0, 10);

    const salonRef = db.collection("salons").doc();
    const salonId = salonRef.id;

    batch.set(salonRef, {
      name: "Atelier Milano — Sede Demo",
      address: "Via Torino 45, 20123 Milano (MI)",
      phone: "+39021234567",
      hours: "Mar-Sab 09:00-19:00 (Lun e Dom Chiuso)",
      ownerId: reviewerUid,
      createdAt: nowIso,
    });

    batch.set(db.collection("team").doc(reviewerUid), {
      id: reviewerUid,
      name: "Atelier Milano Demo",
      role: "Amministratore",
      phone: "+39021234567",
      email: demoEmail,
      salonIds: [salonId],
      ownerId: reviewerUid,
    });

    const staffSeed = [
      { name: "Marco Ferri", role: "Senior Stylist", phone: "+393409001101", email: "marco.demo@sforbiciasmart.app" },
      { name: "Giulia Riva", role: "Colorist & Balayage", phone: "+393409001102", email: "giulia.demo@sforbiciasmart.app" },
      { name: "Davide Costa", role: "Master Barber", phone: "+393409001103", email: "davide.demo@sforbiciasmart.app" },
    ];
    for (const st of staffSeed) {
      batch.set(db.collection("team").doc(), {
        ...st,
        salonIds: [salonId],
        ownerId: reviewerUid,
        createdAt: nowIso,
      });
    }

    const catNames = ["Capelli", "Colore", "Barber", "Trattamenti"];
    const catMap: Record<string, string> = {};
    for (const cn of catNames) {
      const catRef = db.collection("categories").doc();
      catMap[cn] = catRef.id;
      batch.set(catRef, { name: cn, ownerId: reviewerUid, createdAt: nowIso });
    }

    const servicesSeed = [
      { name: "Taglio & Piega Stilizzata", price: 45, duration: 45, categoryName: "Capelli", commissionPercentage: 25 },
      { name: "Balayage Luminoso & Toner", price: 110, duration: 90, categoryName: "Colore", commissionPercentage: 30 },
      { name: "Colore Radice Senza Ammoniaca", price: 50, duration: 60, categoryName: "Colore", commissionPercentage: 25 },
      { name: "Taglio Uomo & Sfumatura Barber", price: 28, duration: 30, categoryName: "Barber", commissionPercentage: 25 },
      { name: "Rituale Barba Panno Caldo", price: 20, duration: 30, categoryName: "Barber", commissionPercentage: 20 },
      { name: "Trattamento Ricostruzione Cheratina", price: 65, duration: 45, categoryName: "Trattamenti", commissionPercentage: 25 },
    ];
    const serviceIds: string[] = [];
    for (const srv of servicesSeed) {
      const ref = db.collection("services").doc();
      serviceIds.push(ref.id);
      batch.set(ref, {
        ...srv,
        categoryId: catMap[srv.categoryName],
        salonIds: [salonId],
        ownerId: reviewerUid,
        createdAt: nowIso,
      });
    }

    const customersSeed = [
      { name: "Elena Sartori", phone: "+393401112233", email: "elena.demo@sforbiciasmart.app", birthDate: "1991-05-14", notes: "Formula base: 7.1 + 8.31 a 20 vol (posa 30 min)." },
      { name: "Sofia Villa", phone: "+393402223344", email: "sofia.demo@sforbiciasmart.app", birthDate: "1988-09-22", notes: "Balayage caramello morbido sulle lunghezze." },
      { name: "Lorenzo Galli", phone: "+393403334455", email: "lorenzo.demo@sforbiciasmart.app", birthDate: "1994-11-03", notes: "Sfumatura media a 0.5mm + barba definita." },
      { name: "Chiara Moretti", phone: "+393404445566", email: "chiara.demo@sforbiciasmart.app", birthDate: "1993-03-18", notes: "Piega onde morbide, sensibile a profumazioni forti." },
    ];
    const customerIds: string[] = [];
    for (const cust of customersSeed) {
      const cRef = db.collection("customers").doc();
      customerIds.push(cRef.id);
      batch.set(cRef, {
        ...cust,
        salonId,
        ownerId: reviewerUid,
        createdAt: nowIso,
      });
    }

    const appointmentsSeed = [
      { idx: 0, srvIdx: 0, staff: "Marco Ferri", date: todayIso, time: "09:30", status: "completed", paymentMethod: "bancomat" },
      { idx: 1, srvIdx: 1, staff: "Giulia Riva", date: todayIso, time: "11:00", status: "confirmed" },
      { idx: 2, srvIdx: 3, staff: "Davide Costa", date: todayIso, time: "15:00", status: "confirmed" },
      { idx: 3, srvIdx: 5, staff: "Marco Ferri", date: tomorrowIso, time: "10:30", status: "confirmed" },
    ];
    for (const ap of appointmentsSeed) {
      const aRef = db.collection("appointments").doc();
      const srv = servicesSeed[ap.srvIdx];
      const cust = customersSeed[ap.idx];
      batch.set(aRef, {
        customerId: customerIds[ap.idx],
        customerName: cust.name,
        customerPhone: cust.phone,
        serviceId: serviceIds[ap.srvIdx],
        serviceName: srv.name,
        salonId,
        staffName: ap.staff,
        date: ap.date,
        time: ap.time,
        duration: srv.duration,
        price: srv.price,
        status: ap.status,
        ...(ap.paymentMethod ? { paymentMethod: ap.paymentMethod } : {}),
        ownerId: reviewerUid,
        createdAt: nowIso,
      });
    }

    const inventorySeed = [
      { name: "Shampoo Idratante Argan 250ml", brand: "Atelier Pro", category: "Shampoo", price: 24, minQuantity: 5, retailQty: 12, internalQty: 4, commissionPercentage: 10 },
      { name: "Maschera Ristrutturante Cheratina", brand: "Atelier Pro", category: "Trattamenti", price: 32, minQuantity: 4, retailQty: 3, internalQty: 2, commissionPercentage: 12 },
      { name: "Olio Barba Legno di Cedro 50ml", brand: "Barber Lab", category: "Barber", price: 19, minQuantity: 5, retailQty: 9, internalQty: 2, commissionPercentage: 10 },
    ];
    for (const item of inventorySeed) {
      batch.set(db.collection("inventory").doc(), {
        name: item.name,
        brand: item.brand,
        category: item.category,
        usageType: "both",
        minQuantity: item.minQuantity,
        price: item.price,
        commissionPercentage: item.commissionPercentage,
        salonStocks: { [salonId]: item.retailQty },
        quantity: item.retailQty,
        internalSalonStocks: { [salonId]: item.internalQty },
        internalQuantity: item.internalQty,
        ownerId: reviewerUid,
        createdAt: nowIso,
      });
    }

    await batch.commit();
    return res.json({
      success: true,
      seeded: true,
      authStatus,
      demoEmail,
      reviewerUid,
      salonId,
      message: "Account demo revisori creato e popolato con piano Elite AI, salone, staff, listino, clienti, agenda e magazzino.",
    });
  } catch (err: any) {
    console.error("[Seed Reviewer Demo Error]:", err);
    return res.status(500).json({ success: false, error: err?.message || "Errore durante il seed demo." });
  }
});

// Explicit JSON headers for Apple Universal Links & Android App Links verification files
app.get("/.well-known/apple-app-site-association", (_req, res) => {
  const filePath = path.join(process.cwd(), "public", ".well-known", "apple-app-site-association");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  return res.status(404).json({ error: "Not found" });
});

app.get("/.well-known/assetlinks.json", (_req, res) => {
  const filePath = path.join(process.cwd(), "public", ".well-known", "assetlinks.json");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  return res.status(404).json({ error: "Not found" });
});

// Apple Web JS SDK popup callback placeholder (prevents 404 if requested directly)
app.all("/auth/apple/callback", (_req, res) => {
  res.redirect(302, "/");
});

// Explicit JSON 404 for unknown /api/* routes (never fall through to HTML index)
app.all("/api/*", (_req, res) => {
  res.status(404).json({
    success: false,
    error: "Endpoint API non trovato.",
  });
});

const VALID_FRONTEND_PATHS = new Set([
  "/",
  "/guide",
  "/privacy",
  "/termini",
  "/cookie",
  "/dpa",
  "/contatti",
  "/auth/apple/callback",
  "/prenota/conferma",
  "/prenota/annulla",
]);

function isValidFrontendPath(normalizedPath: string): boolean {
  if (VALID_FRONTEND_PATHS.has(normalizedPath)) return true;
  if (/^\/prenota\/[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/i.test(normalizedPath)) return true;
  return false;
}

async function bootstrap() {
  // Vite integration for dev vs prod environments
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        immutable: true,
        maxAge: "1y",
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: "30d",
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html") || filePath.endsWith("sw.js")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (req, res) => {
      const normalizedPath = req.path.replace(/\/+$/, "") || "/";
      res.setHeader("Cache-Control", "no-cache");
      if (!isValidFrontendPath(normalizedPath)) {
        res.status(404);
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[SforbiciaSmart Server] running in ${process.env.NODE_ENV || "development"} mode on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("Failed to bootstrap SforbiciaSmart server:", err);
});
