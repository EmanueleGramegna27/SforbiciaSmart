import React, { createContext, useContext, useEffect, useState } from "react";
import { collection, query, where, onSnapshot, doc, getDoc, setDoc } from "firebase/firestore";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import { auth, db, handleFirestoreError, OperationType } from "../lib/firebase";
import { authFetch } from "../lib/api";
import { getPlanLimits } from "../lib/plans";
import { detectIsMobileApp } from "../lib/platform";
import {
  isSocialLoginVerificationPending,
  subscribeSocialLoginVerification,
} from "../lib/socialAuth";
import { Salon, Service, Category, Customer, BusinessSettings, UserProfile, ReceptionistPermissions } from "../types";

export interface ResolvedReceptionistPermissions {
  canExportExcel: boolean;
  canManageInventory: boolean;
  canManageServices: boolean;
  canUseLookStudio: boolean;
}

const ALL_PERMISSIONS_GRANTED: ResolvedReceptionistPermissions = {
  canExportExcel: true,
  canManageInventory: true,
  canManageServices: true,
  canUseLookStudio: true,
};

const DEFAULT_RECEPTIONIST_PERMISSIONS: ResolvedReceptionistPermissions = {
  canExportExcel: false,
  canManageInventory: false,
  canManageServices: false,
  canUseLookStudio: false,
};

function resolvePermissions(raw?: ReceptionistPermissions | null): ResolvedReceptionistPermissions {
  return {
    canExportExcel: Boolean(raw?.canExportExcel),
    canManageInventory: Boolean(raw?.canManageInventory),
    canManageServices: Boolean(raw?.canManageServices),
    canUseLookStudio: Boolean(raw?.canUseLookStudio),
  };
}

interface BusinessContextType {
  user: User | null;
  userProfile: UserProfile | null;
  ownerId: string | null;
  userRole: "owner" | "receptionist" | "operator";
  currentTeamMemberName: string | null;
  receptionistPermissions: ResolvedReceptionistPermissions;
  loading: boolean;
  salons: Salon[];
  allSalons: Salon[];
  pausedSalonsCount: number;
  services: Service[];
  categories: Category[];
  customers: Customer[];
  permissionError: string | null;
  resetPermissionError: () => void;
  userSalonIds: string[] | null;
  businessSettings: BusinessSettings | null;
  isEmailVerified: boolean;
  verificationDaysRemaining: number;
  isVerificationGracePeriodExpired: boolean;
  sendVerificationEmail: () => Promise<{ success: boolean; message: string; simulated?: boolean }>;
}

const BusinessContext = createContext<BusinessContextType>({
  user: null,
  userProfile: null,
  ownerId: null,
  userRole: "owner",
  currentTeamMemberName: null,
  receptionistPermissions: ALL_PERMISSIONS_GRANTED,
  loading: true,
  salons: [],
  allSalons: [],
  pausedSalonsCount: 0,
  services: [],
  categories: [],
  customers: [],
  permissionError: null,
  resetPermissionError: () => {},
  userSalonIds: null,
  businessSettings: null,
  isEmailVerified: true,
  verificationDaysRemaining: 3,
  isVerificationGracePeriodExpired: false,
  sendVerificationEmail: async () => ({ success: false, message: "" }),
});

export function BusinessProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<"owner" | "receptionist" | "operator">("owner");
  const [currentTeamMemberName, setCurrentTeamMemberName] = useState<string | null>(null);
  const [receptionistPermissions, setReceptionistPermissions] = useState<ResolvedReceptionistPermissions>(ALL_PERMISSIONS_GRANTED);
  const [userSalonIds, setUserSalonIds] = useState<string[] | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [roleReady, setRoleReady] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [socialCheckPending, setSocialCheckPending] = useState(() =>
    isSocialLoginVerificationPending()
  );
  const [allSalons, setAllSalons] = useState<Salon[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);
  const isNativeApp = detectIsMobileApp();

  useEffect(() => {
    return subscribeSocialLoginVerification((pending) => {
      setSocialCheckPending(pending);
    });
  }, []);

  const resetPermissionError = React.useCallback(() => setPermissionError(null), []);

  const setStableSalonIds = React.useCallback((next: string[] | null) => {
    setUserSalonIds((prev) => {
      if (prev === next) return prev;
      if (prev === null || next === null) return next;
      if (prev.length === next.length && prev.every((id, idx) => id === next[idx])) {
        return prev;
      }
      return next;
    });
  }, []);

  const setStablePermissions = React.useCallback((next: ResolvedReceptionistPermissions) => {
    setReceptionistPermissions((prev) => {
      const keys = Object.keys(next) as Array<keyof ResolvedReceptionistPermissions>;
      if (keys.every((k) => prev[k] === next[k])) return prev;
      return next;
    });
  }, []);

  // Listen to Firestore /users/{uid} document for profile and email verification status
  useEffect(() => {
    if (!user || socialCheckPending) {
      setUserProfile(null);
      setProfileReady(true);
      return;
    }

    setProfileReady(false);
    const unsubUser = onSnapshot(doc(db, "users", user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data() as UserProfile;
        setUserProfile(data);
      } else {
        setUserProfile(null);
      }
      setProfileReady(true);
    }, (err) => {
      console.warn("Could not read users doc:", err);
      setProfileReady(true);
    });

    return () => unsubUser();
  }, [user, socialCheckPending]);

  // Email verification status: verified via Firestore flag OR trusted Auth provider (e.g. Google Sign-In)
  const isEmailVerified = Boolean(userProfile?.emailVerified || user?.emailVerified);

  // Calculate 3-day (72 hours) grace period from account creation
  const { verificationDaysRemaining, isVerificationGracePeriodExpired } = React.useMemo(() => {
    if (!user || isEmailVerified) {
      return { verificationDaysRemaining: 3, isVerificationGracePeriodExpired: false };
    }

    const rawCreatedAt = userProfile?.createdAt || user.metadata?.creationTime;
    if (!rawCreatedAt) {
      return { verificationDaysRemaining: 3, isVerificationGracePeriodExpired: false };
    }

    const createdMs = new Date(rawCreatedAt).getTime();
    if (isNaN(createdMs)) {
      return { verificationDaysRemaining: 3, isVerificationGracePeriodExpired: false };
    }

    const gracePeriodMs = 3 * 24 * 60 * 60 * 1000; // 72 hours
    const expiresMs = createdMs + gracePeriodMs;
    const nowMs = Date.now();
    const diffMs = expiresMs - nowMs;

    if (diffMs <= 0) {
      return { verificationDaysRemaining: 0, isVerificationGracePeriodExpired: true };
    }

    const daysRemaining = Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
    return { verificationDaysRemaining: daysRemaining, isVerificationGracePeriodExpired: false };
  }, [user, userProfile?.createdAt, isEmailVerified]);

  // Send verification email via backend
  const sendVerificationEmail = React.useCallback(async () => {
    if (!user || !user.email) {
      return { success: false, message: "Utente non autenticato." };
    }

    try {
      const response = await authFetch("/api/auth/send-verification-email", {
        method: "POST",
        body: JSON.stringify({
          email: user.email,
          uid: user.uid,
          name: userProfile?.name || user.displayName || "Professionista",
          appUrl: window.location.origin
        })
      });

      const data = await response.json();
      if (data.success) {
        try {
          await setDoc(
            doc(db, "users", user.uid),
            {
              verificationSentAt: data.sentAt || new Date().toISOString()
            },
            { merge: true }
          );
        } catch (fsErr) {
          console.warn("Could not save verificationSentAt on client:", fsErr);
        }
      }

      return {
        success: Boolean(data.success),
        message: data.message || (data.success ? "Email di verifica inviata con successo!" : "Errore durante l'invio dell'email."),
        simulated: Boolean(data.simulated)
      };
    } catch (err: any) {
      console.error("Error calling send-verification-email API:", err);
      return {
        success: false,
        message: "Errore di connessione col server. Riprova tra poco."
      };
    }
  }, [user, userProfile?.name]);

  useEffect(() => {
    const safetyTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, 2000);

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      window.clearTimeout(safetyTimer);
      setUser(firebaseUser);
      setAuthReady(true);
      try {
        if (firebaseUser) {
          localStorage.setItem("sm_has_session", "1");
        } else {
          localStorage.removeItem("sm_has_session");
        }
      } catch {
        // Ignore storage errors in private browsing modes
      }
      if (!firebaseUser) {
        setOwnerId(null);
        setUserRole("owner");
        setCurrentTeamMemberName(null);
        setReceptionistPermissions(ALL_PERMISSIONS_GRANTED);
        setUserSalonIds(null);
        setAllSalons([]);
        setServices([]);
        setCategories([]);
        setCustomers([]);
        setPermissionError(null);
        setBusinessSettings(null);
        setProfileReady(true);
        setRoleReady(true);
        setSettingsReady(true);
      } else {
        setProfileReady(false);
        setRoleReady(false);
        setSettingsReady(false);
      }
    });
    return () => {
      window.clearTimeout(safetyTimer);
      unsubscribeAuth();
    };
  }, []);

  // Ensure post-login Firestore listeners never block the UI for more than 3.5 seconds on mobile networks
  useEffect(() => {
    if (!user || socialCheckPending) return;
    const readyFallbackTimer = window.setTimeout(() => {
      setProfileReady(true);
      setRoleReady(true);
      setSettingsReady(true);
    }, 3500);
    return () => window.clearTimeout(readyFallbackTimer);
  }, [user, socialCheckPending]);

  // Reactive role and owner ID detection
  useEffect(() => {
    if (!user || socialCheckPending) return;

    // Default values
    setOwnerId(user.uid);
    setUserRole("owner");
    setCurrentTeamMemberName(null);
    setStablePermissions(ALL_PERMISSIONS_GRANTED);
    setStableSalonIds(null);
    setRoleReady(false);

    const emailKey = user.email ? user.email.toLowerCase() : "";
    const altEmailKey = emailKey.endsWith("@gmail.com") 
      ? emailKey.replace("@gmail.com", "@gmal.com")
      : emailKey.endsWith("@gmal.com")
        ? emailKey.replace("@gmal.com", "@gmail.com")
        : "";

    let docByUid: any = null;
    let docByEmail: any = null;
    let docByAltEmail: any = null;
    let docByEmailQuery: any = null;
    let docByAltEmailQuery: any = null;
    let wasActiveReceptionist = false;
    let loadedUid = false;
    let loadedEmail = !emailKey;
    let loadedEmailQuery = !emailKey;

    const updateState = () => {
      // Email-based is the source of truth (written by the owner)
      const sourceOfTruth = docByEmail || docByAltEmail || docByEmailQuery || docByAltEmailQuery;
      const activeDoc = sourceOfTruth || docByUid;

      const isTeamMemberDoc = Boolean(
        activeDoc &&
        activeDoc.ownerId &&
        activeDoc.ownerId !== user.uid
      );

      if (activeDoc && (
        isTeamMemberDoc ||
        activeDoc.role === "Receptionist" ||
        activeDoc.role === "receptionist" ||
        activeDoc.accountType === "operator" ||
        activeDoc.accountType === "receptionist"
      )) {
        wasActiveReceptionist = true;
        const isOperatorRole =
          activeDoc.accountType === "operator" ||
          String(activeDoc.role || "").trim().toLowerCase() !== "receptionist";
        const resolvedRole: "receptionist" | "operator" = isOperatorRole ? "operator" : "receptionist";
        const resolvedPerms = isOperatorRole
          ? DEFAULT_RECEPTIONIST_PERMISSIONS
          : resolvePermissions(activeDoc.permissions);

        setUserRole(resolvedRole);
        setCurrentTeamMemberName(typeof activeDoc.name === "string" && activeDoc.name.trim() ? activeDoc.name.trim() : null);
        setStablePermissions(resolvedPerms);
        setOwnerId(activeDoc.ownerId || user.uid);
        setStableSalonIds(activeDoc.salonIds || null);

        // Self-heal / Sync: Clone/Sync this team member document into /team/{user.uid}
        // so that Firestore security rules can run instantly and flawlessly using exists(/team/uid)
        if (sourceOfTruth) {
          const sourcePerms = isOperatorRole
            ? DEFAULT_RECEPTIONIST_PERMISSIONS
            : resolvePermissions(sourceOfTruth.permissions);
          const uidPerms = resolvePermissions(docByUid?.permissions);
          const needsSync = !docByUid ||
            docByUid.name !== sourceOfTruth.name ||
            docByUid.role !== sourceOfTruth.role ||
            docByUid.ownerId !== sourceOfTruth.ownerId ||
            (docByUid.accountType || "") !== (sourceOfTruth.accountType || "") ||
            Boolean(docByUid.portalAccess) !== Boolean(sourceOfTruth.portalAccess) ||
            JSON.stringify(docByUid.salonIds) !== JSON.stringify(sourceOfTruth.salonIds) ||
            JSON.stringify(uidPerms) !== JSON.stringify(sourcePerms);

          if (needsSync) {
            const uidDocRef = doc(db, "team", user.uid);
            const syncPayload: Record<string, any> = {
              name: sourceOfTruth.name || "",
              role: sourceOfTruth.role || (isOperatorRole ? "Operatore" : "Receptionist"),
              phone: sourceOfTruth.phone || "",
              email: sourceOfTruth.email || "",
              salonIds: sourceOfTruth.salonIds || [],
              ownerId: sourceOfTruth.ownerId || "",
              uid: user.uid,
              permissions: sourcePerms,
              updatedAt: new Date().toISOString()
            };
            if (sourceOfTruth.accountType === "receptionist" || sourceOfTruth.accountType === "operator") {
              syncPayload.accountType = sourceOfTruth.accountType;
            }
            if (typeof sourceOfTruth.portalAccess === "boolean") {
              syncPayload.portalAccess = sourceOfTruth.portalAccess;
            }

            // To avoid infinite loops or state lag, we optimistically update our local variable
            docByUid = { ...syncPayload, id: user.uid };

            setDoc(uidDocRef, syncPayload).then(() => {
              console.log("Self-healing: Synchronized team document to UID:", user.uid);
            }).catch((err) => {
              console.error("Self-healing: Error synchronizing team document to UID:", err);
            });
          }
        }
      } else {
        // If this session was an active staff member and all team docs were just deleted/revoked, sign out immediately
        if (wasActiveReceptionist && loadedUid && loadedEmail && loadedEmailQuery) {
          wasActiveReceptionist = false;
          signOut(auth).catch(() => {});
          return;
        }
        setUserRole("owner");
        setCurrentTeamMemberName(null);
        setStablePermissions(ALL_PERMISSIONS_GRANTED);
        setOwnerId(user.uid);
        setStableSalonIds(null);
      }
      setRoleReady(true);
    };

    // 1. Listen to doc by UID
    const unsubUid = onSnapshot(doc(db, "team", user.uid), (snap) => {
      docByUid = snap.exists() ? snap.data() : null;
      loadedUid = true;
      updateState();
    }, (err) => {
      docByUid = null;
      loadedUid = true;
      updateState();
    });

    // 2. Listen to doc by exact Email (lowercase and standard)
    let unsubEmailDoc = () => {};
    if (emailKey) {
      unsubEmailDoc = onSnapshot(doc(db, "team", emailKey), (snap) => {
        docByEmail = snap.exists() ? snap.data() : null;
        loadedEmail = true;
        updateState();
      }, (err) => {
        docByEmail = null;
        loadedEmail = true;
        updateState();
      });
    }

    // 3. Listen to doc by Alt Email if applicable
    let unsubAltEmailDoc = () => {};
    if (altEmailKey && altEmailKey !== emailKey) {
      unsubAltEmailDoc = onSnapshot(doc(db, "team", altEmailKey), (snap) => {
        docByAltEmail = snap.exists() ? snap.data() : null;
        updateState();
      }, (err) => {
        docByAltEmail = null;
        updateState();
      });
    }

    // 4. Query fallback for exact Email (if the existing doc has a random auto-ID)
    let unsubEmailQuery = () => {};
    if (emailKey) {
      const q = query(collection(db, "team"), where("email", "==", emailKey));
      unsubEmailQuery = onSnapshot(q, (snap) => {
        docByEmailQuery = !snap.empty ? snap.docs[0].data() : null;
        loadedEmailQuery = true;
        updateState();
      }, (err) => {
        docByEmailQuery = null;
        loadedEmailQuery = true;
        updateState();
      });
    }

    // 5. Query fallback for Alt Email
    let unsubAltEmailQuery = () => {};
    if (altEmailKey && altEmailKey !== emailKey) {
      const q = query(collection(db, "team"), where("email", "==", altEmailKey));
      unsubAltEmailQuery = onSnapshot(q, (snap) => {
        docByAltEmailQuery = !snap.empty ? snap.docs[0].data() : null;
        updateState();
      }, (err) => {
        docByAltEmailQuery = null;
        updateState();
      });
    }

    return () => {
      unsubUid();
      unsubEmailDoc();
      unsubAltEmailDoc();
      unsubEmailQuery();
      unsubAltEmailQuery();
    };
  }, [user, socialCheckPending]);

  useEffect(() => {
    if (!user || !ownerId || socialCheckPending) return;

    const handleLocalError = (error: any, path: string) => {
      const isPermission = error?.message?.toLowerCase().includes("permission") || 
                           error?.code?.toLowerCase().includes("permission-denied") ||
                           String(error).toLowerCase().includes("permission");
      if (isPermission) {
        setPermissionError(path);
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        // Prevent throwing from crashing snap listener thread itself
        console.error("Intercepted snap error:", e);
      }
    };

    const unsubscribeSalons = onSnapshot(
      query(collection(db, "salons"), where("ownerId", "==", ownerId)),
      (snapshot) => {
        const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Salon[];
        let filtered = data.filter(s => s.name);
        if (userRole === "receptionist" || userRole === "operator") {
          const allowedIds = userSalonIds || [];
          filtered = filtered.filter(s => allowedIds.includes(s.id));
        }
        setAllSalons(filtered.sort((a, b) => a.name.localeCompare(b.name)));
      },
      (error) => {
        handleLocalError(error, "salons");
      }
    );

    let unsubscribeServices = () => {};
    let unsubscribeCategories = () => {};
    if (userRole !== "operator") {
      unsubscribeServices = onSnapshot(
        query(collection(db, "services"), where("ownerId", "==", ownerId)),
        (snapshot) => {
          const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Service[];
          let filtered = data.filter(s => s.name);
          if (userRole === "receptionist") {
            const allowedIds = userSalonIds || [];
            filtered = filtered.filter(s =>
              !s.salonIds || s.salonIds.length === 0 || s.salonIds.some(id => allowedIds.includes(id))
            );
          }
          setServices(filtered.sort((a, b) => a.name.localeCompare(b.name)));
        },
        (error) => {
          handleLocalError(error, "services");
        }
      );

      unsubscribeCategories = onSnapshot(
        query(collection(db, "categories"), where("ownerId", "==", ownerId)),
        (snapshot) => {
          const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Category[];
          setCategories(data.filter(c => c.name).sort((a, b) => a.name.localeCompare(b.name)));
        },
        (error) => {
          handleLocalError(error, "categories");
        }
      );
    } else {
      setServices([]);
      setCategories([]);
    }

    const unsubscribeCustomers = onSnapshot(
      query(collection(db, "customers"), where("ownerId", "==", ownerId)),
      (snapshot) => {
        const data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Customer[];
        let filtered = data.filter(c => c.name);
        if (userRole === "receptionist" || userRole === "operator") {
          const allowedIds = userSalonIds || [];
          filtered = filtered.filter(c => allowedIds.includes(c.salonId));
        }
        // Strict privacy for Operator accounts: strip customer phone, email & birthDate before entering client state
        if (userRole === "operator") {
          filtered = filtered.map((c) => ({
            ...c,
            phone: "",
            email: undefined,
            birthDate: undefined,
          }));
        }
        setCustomers(filtered.sort((a, b) => a.name.localeCompare(b.name)));
      },
      (error) => {
        handleLocalError(error, "customers");
      }
    );

    const unsubscribeSettings = onSnapshot(
      doc(db, "business_settings", ownerId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as BusinessSettings;
          setBusinessSettings(data);
        } else {
          // Never auto-create business_settings here: account/workspace provisioning happens
          // exclusively during explicit Web registration (Apple Guideline 3.1.1).
          setBusinessSettings(null);
        }
        setSettingsReady(true);
      },
      (error) => {
        handleLocalError(error, "business_settings");
        setSettingsReady(true);
      }
    );

    return () => {
      unsubscribeSalons();
      unsubscribeServices();
      unsubscribeCategories();
      unsubscribeCustomers();
      unsubscribeSettings();
    };
  }, [user, ownerId, userRole, userSalonIds, socialCheckPending]);

  // Defense-in-depth on native iOS/Android app: if an unregistered Auth user somehow exists
  // with no pre-existing Firestore profile, settings, salons, or staff role, sign out immediately
  // without ever exposing the Dashboard.
  const isUnregisteredNativeSession = Boolean(
    isNativeApp &&
      user &&
      !socialCheckPending &&
      profileReady &&
      roleReady &&
      settingsReady &&
      !userProfile &&
      !businessSettings &&
      allSalons.length === 0 &&
      userRole === "owner"
  );

  useEffect(() => {
    if (!isUnregisteredNativeSession) return;
    signOut(auth).catch(() => {});
  }, [isUnregisteredNativeSession]);

  const { salons, pausedSalonsCount } = React.useMemo(() => {
    const maxSalons = getPlanLimits(businessSettings?.userPlan).maxSalons;
    const activeSalons = Number.isFinite(maxSalons) ? allSalons.slice(0, maxSalons) : allSalons;
    return {
      salons: activeSalons,
      pausedSalonsCount: Math.max(0, allSalons.length - activeSalons.length),
    };
  }, [allSalons, businessSettings?.userPlan]);

  const effectiveUser = socialCheckPending || isUnregisteredNativeSession ? null : user;
  const loading =
    !authReady ||
    (Boolean(effectiveUser) && (!profileReady || !roleReady || !settingsReady));

  const resolvedReceptionistPerms = React.useMemo(
    () =>
      userRole === "owner"
        ? ALL_PERMISSIONS_GRANTED
        : userRole === "operator"
        ? DEFAULT_RECEPTIONIST_PERMISSIONS
        : receptionistPermissions || DEFAULT_RECEPTIONIST_PERMISSIONS,
    [userRole, receptionistPermissions]
  );

  const contextValue = React.useMemo(
    () => ({
      user: effectiveUser,
      userProfile,
      ownerId,
      userRole,
      currentTeamMemberName,
      receptionistPermissions: resolvedReceptionistPerms,
      loading,
      salons,
      allSalons,
      pausedSalonsCount,
      services,
      categories,
      customers,
      permissionError,
      resetPermissionError,
      userSalonIds,
      businessSettings,
      isEmailVerified,
      verificationDaysRemaining,
      isVerificationGracePeriodExpired,
      sendVerificationEmail,
    }),
    [
      effectiveUser,
      userProfile,
      ownerId,
      userRole,
      currentTeamMemberName,
      resolvedReceptionistPerms,
      loading,
      salons,
      allSalons,
      pausedSalonsCount,
      services,
      categories,
      customers,
      permissionError,
      resetPermissionError,
      userSalonIds,
      businessSettings,
      isEmailVerified,
      verificationDaysRemaining,
      isVerificationGracePeriodExpired,
      sendVerificationEmail,
    ]
  );

  return (
    <BusinessContext.Provider value={contextValue}>
      {children}
    </BusinessContext.Provider>
  );
}

export function useBusiness() {
  const context = useContext(BusinessContext);
  if (!context) throw new Error("useBusiness must be used within a BusinessProvider");
  return context;
}
