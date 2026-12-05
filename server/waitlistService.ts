import { Firestore } from "firebase-admin/firestore";

export interface WaitlistOfferDetails {
  token: string;
  salonId: string;
  salonName: string;
  salonAddress: string;
  customerId: string;
  customerName: string;
  serviceId: string;
  serviceName: string;
  serviceDuration: number;
  price: number;
  staffName: string;
  date: string;
  time: string;
  offeredExpiresAt: string;
  remainingSeconds: number;
  linkedAppointmentDate?: string;
  linkedAppointmentTime?: string;
  status: string;
}

function normalizeStaffLabel(raw?: string | null): string {
  return String(raw || "").trim().toLowerCase();
}

function isWildcardStaff(staffName?: string | null): boolean {
  const norm = normalizeStaffLabel(staffName);
  return !norm || norm === "qualsiasi" || norm === "staff" || norm === "qualsiasi operatore";
}

/**
 * Checks whether an existing list of appointments at the same salon/date/time conflicts
 * with the offered staff member (supporting multi-chair / multi-staff salons).
 */
function hasStaffSlotConflict(
  existingDocs: FirebaseFirestore.QueryDocumentSnapshot[],
  offeredStaffName: string,
  entryCustomerId: string,
  salonStaffCapacity: number
): boolean {
  const activeOtherAppts = existingDocs.filter((d) => {
    const a = d.data();
    return a.status !== "cancelled" && a.customerId !== entryCustomerId;
  });

  if (activeOtherAppts.length === 0) return false;

  if (isWildcardStaff(offeredStaffName)) {
    // If no specific staff is locked, slot is taken only if all salon chairs are occupied
    const capacity = Math.max(1, salonStaffCapacity);
    return activeOtherAppts.length >= capacity;
  }

  const targetStaff = normalizeStaffLabel(offeredStaffName);
  return activeOtherAppts.some((d) => {
    const apptStaff = d.data().staffName;
    if (isWildcardStaff(apptStaff)) {
      // A wildcard booking only blocks if salon has a single chair
      return salonStaffCapacity <= 1;
    }
    return normalizeStaffLabel(apptStaff) === targetStaff;
  });
}

async function getSalonStaffCapacity(db: Firestore, ownerId: string, salonId: string): Promise<number> {
  if (!ownerId || !salonId) return 1;
  try {
    const teamSnap = await db.collection("team").where("ownerId", "==", ownerId).get();
    const activeChairs = teamSnap.docs.filter((d) => {
      const data = d.data();
      const roleLower = String(data.role || "").toLowerCase();
      if (roleLower === "receptionist") return false;
      const salonIds = Array.isArray(data.salonIds) ? data.salonIds : [];
      return salonIds.length === 0 || salonIds.includes(salonId);
    });
    return Math.max(1, activeChairs.length);
  } catch {
    return 1;
  }
}

/**
 * Retrieves public details for a waitlist token offer (never exposes customerPhone PII)
 */
export async function getWaitlistOffer(db: Firestore, token: string): Promise<{
  success: boolean;
  offer?: WaitlistOfferDetails;
  reason?: "NOT_FOUND" | "ALREADY_CLAIMED" | "DECLINED_OR_CANCELLED" | "SLOT_TAKEN" | "EXPIRED";
}> {
  if (!token) {
    return { success: false, reason: "NOT_FOUND" };
  }

  const snapshot = await db.collection("waitlist").where("token", "==", token).limit(1).get();
  if (snapshot.empty) {
    return { success: false, reason: "NOT_FOUND" };
  }

  const doc = snapshot.docs[0];
  const data = doc.data();

  if (data.status === "accepted") {
    return { success: false, reason: "ALREADY_CLAIMED" };
  }

  if (data.status === "declined" || data.status === "cancelled") {
    return { success: false, reason: "DECLINED_OR_CANCELLED" };
  }

  if (data.status !== "offered") {
    return { success: false, reason: "NOT_FOUND" };
  }

  const now = Date.now();
  const expiresAt = data.offeredExpiresAt ? new Date(data.offeredExpiresAt).getTime() : now + 15 * 60 * 1000;
  const remainingSeconds = Math.max(0, Math.floor((expiresAt - now) / 1000));

  if (data.offeredExpiresAt && remainingSeconds <= 0) {
    return { success: false, reason: "EXPIRED" };
  }

  const slotDate = data.offeredSlot?.date || data.preferredDate;
  const slotTime = data.offeredSlot?.time || data.preferredTime;
  const offeredStaffName = data.offeredSlot?.staffName || data.staffName || "Qualsiasi";

  // Check if slot was already taken by someone else FOR THE SAME STAFF MEMBER
  if (slotDate && slotTime && data.salonId) {
    const [existingApptSnap, staffCapacity] = await Promise.all([
      db
        .collection("appointments")
        .where("salonId", "==", data.salonId)
        .where("date", "==", slotDate)
        .where("time", "==", slotTime)
        .get(),
      getSalonStaffCapacity(db, data.ownerId, data.salonId),
    ]);

    if (hasStaffSlotConflict(existingApptSnap.docs, offeredStaffName, data.customerId, staffCapacity)) {
      return { success: false, reason: "SLOT_TAKEN" };
    }
  }

  // Retrieve actual Salon name and address for branding
  let salonName = data.offeredSlot?.salonName || data.salonName || "Salone Partner";
  let salonAddress = data.offeredSlot?.salonAddress || data.salonAddress || "";
  if (data.salonId) {
    try {
      const salonDoc = await db.collection("salons").doc(data.salonId).get();
      if (salonDoc.exists) {
        const salonData = salonDoc.data() || {};
        salonName = salonData.name || salonName;
        salonAddress = salonData.address || salonAddress;
      }
    } catch (e) {
      console.warn("Could not fetch salon details for waitlist offer:", e);
    }
  }

  return {
    success: true,
    offer: {
      token,
      salonId: data.salonId,
      salonName,
      salonAddress,
      customerId: data.customerId,
      customerName: data.customerName,
      serviceId: data.serviceId,
      serviceName: data.serviceName,
      serviceDuration: Number(data.offeredSlot?.duration || data.serviceDuration || 30),
      price: typeof data.price === "number" ? data.price : Number(data.price) || 0,
      staffName: offeredStaffName,
      date: slotDate,
      time: slotTime,
      offeredExpiresAt: data.offeredExpiresAt || new Date(expiresAt).toISOString(),
      remainingSeconds,
      linkedAppointmentDate: data.currentAppointmentDate,
      linkedAppointmentTime: data.currentAppointmentTime,
      status: data.status,
    },
  };
}

/**
 * Claims a waitlist slot atomically via Firestore transaction (with per-staff conflict lock)
 */
export async function claimWaitlistOffer(db: Firestore, token: string): Promise<{
  success: boolean;
  appointment?: any;
  freedFutureSlot?: {
    id: string;
    date: string;
    time: string;
    staffName: string;
    duration: number;
    salonId: string;
  } | null;
  salonName?: string;
  reason?: "NOT_FOUND" | "ALREADY_CLAIMED" | "SLOT_TAKEN" | "DECLINED_OR_CANCELLED" | "EXPIRED" | "ERROR";
  error?: string;
}> {
  if (!token) {
    return { success: false, reason: "NOT_FOUND" };
  }

  try {
    const querySnap = await db.collection("waitlist").where("token", "==", token).limit(1).get();
    if (querySnap.empty) {
      return { success: false, reason: "NOT_FOUND" };
    }

    const waitlistDocRef = querySnap.docs[0].ref;
    const preEntry = querySnap.docs[0].data() || {};
    const staffCapacity = await getSalonStaffCapacity(db, preEntry.ownerId, preEntry.salonId);

    return await db.runTransaction(async (transaction) => {
      const waitlistDoc = await transaction.get(waitlistDocRef);
      if (!waitlistDoc.exists) {
        return { success: false, reason: "NOT_FOUND" };
      }

      const entry = waitlistDoc.data() || {};

      if (entry.status === "accepted") {
        return { success: false, reason: "ALREADY_CLAIMED" };
      }

      if (entry.status === "declined" || entry.status === "cancelled") {
        return { success: false, reason: "DECLINED_OR_CANCELLED" };
      }

      if (entry.status !== "offered") {
        return { success: false, reason: "NOT_FOUND" };
      }

      if (entry.offeredExpiresAt && new Date(entry.offeredExpiresAt).getTime() <= Date.now()) {
        return { success: false, reason: "EXPIRED" };
      }

      const slotDate = entry.offeredSlot?.date || entry.preferredDate;
      const slotTime = entry.offeredSlot?.time || entry.preferredTime;
      const staffName = entry.offeredSlot?.staffName || entry.staffName || "Qualsiasi";
      const salonId = entry.salonId;

      // Read salon metadata & check slot availability INSIDE the Firestore transaction (atomic lock!)
      const apptQuery = db
        .collection("appointments")
        .where("salonId", "==", salonId)
        .where("date", "==", slotDate)
        .where("time", "==", slotTime);

      const [apptSnap, salonDoc] = await Promise.all([
        transaction.get(apptQuery),
        salonId ? transaction.get(db.collection("salons").doc(salonId)) : Promise.resolve(null),
      ]);

      if (hasStaffSlotConflict(apptSnap.docs, staffName, entry.customerId, staffCapacity)) {
        return { success: false, reason: "SLOT_TAKEN" };
      }

      const salonName =
        (salonDoc && salonDoc.exists ? salonDoc.data()?.name : null) ||
        entry.offeredSlot?.salonName ||
        entry.salonName ||
        "Salone";

      // Read all linked old appointments & cancelled slot BEFORE writing (Firestore transaction rule)
      const oldApptIdsToDelete = new Set<string>();
      if (entry.linkedAppointmentId && typeof entry.linkedAppointmentId === "string") {
        oldApptIdsToDelete.add(entry.linkedAppointmentId);
      }
      if (Array.isArray(entry.linkedAppointmentIds)) {
        entry.linkedAppointmentIds.forEach((id: any) => {
          if (typeof id === "string" && id) oldApptIdsToDelete.add(id);
        });
      }
      const cancelledId = entry.offeredSlot?.cancelledAppointmentId;
      if (cancelledId && typeof cancelledId === "string" && !cancelledId.startsWith("cascade_")) {
        oldApptIdsToDelete.add(cancelledId);
      }

      let freedFutureSlot: {
        id: string;
        date: string;
        time: string;
        staffName: string;
        duration: number;
        salonId: string;
      } | null = null;

      const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
      for (const oldId of oldApptIdsToDelete) {
        const oldApptRef = db.collection("appointments").doc(oldId);
        const oldApptDoc = await transaction.get(oldApptRef);
        if (oldApptDoc.exists) {
          const oldApptData = oldApptDoc.data() || {};
          if (!freedFutureSlot && oldApptData.status !== "cancelled" && oldId !== cancelledId) {
            freedFutureSlot = {
              id: oldApptDoc.id,
              date: oldApptData.date,
              time: oldApptData.time,
              staffName: oldApptData.staffName || "Qualsiasi",
              duration: oldApptData.duration || 30,
              salonId: oldApptData.salonId,
            };
          }
          refsToDelete.push(oldApptRef);
        }
      }
      if (!freedFutureSlot && entry.currentAppointmentDate && entry.currentAppointmentTime) {
        freedFutureSlot = {
          id: entry.linkedAppointmentId || "",
          date: entry.currentAppointmentDate,
          time: entry.currentAppointmentTime,
          staffName,
          duration: Number(entry.offeredSlot?.duration || entry.serviceDuration || 30),
          salonId,
        };
      }

      // 1. Create the new appointment
      const newApptRef = db.collection("appointments").doc();
      const newApptData = {
        id: newApptRef.id,
        ownerId: entry.ownerId,
        salonId: entry.salonId,
        customerId: entry.customerId,
        customerName: entry.customerName,
        customerPhone: entry.customerPhone || "",
        serviceId: entry.serviceId,
        serviceName: entry.serviceName,
        price: typeof entry.price === "number" ? entry.price : Number(entry.price) || 0,
        duration: Number(entry.offeredSlot?.duration || entry.serviceDuration || 30),
        staffName,
        date: slotDate,
        time: slotTime,
        status: "confirmed",
        source: "waitlist_magic_link",
        waitlistEntryId: waitlistDocRef.id,
        notes: "Confermato da Lista d'Attesa (Anticipo)",
        createdAt: new Date().toISOString(),
      };

      transaction.set(newApptRef, newApptData);

      // 2. Update waitlist entry status
      transaction.update(waitlistDocRef, {
        status: "accepted",
        claimedAppointmentId: newApptRef.id,
        claimedAt: new Date().toISOString(),
      });

      // 3. Delete old/freed appointments atomically
      refsToDelete.forEach((ref) => {
        if (ref.id !== newApptRef.id) {
          transaction.delete(ref);
        }
      });

      return {
        success: true,
        appointment: newApptData,
        freedFutureSlot,
        salonName,
      };
    });
  } catch (err: any) {
    console.error("[claimWaitlistOffer Transaction Error]:", err);
    return { success: false, reason: "ERROR", error: err.message || "Errore sconosciuto" };
  }
}

/**
 * Declines a waitlist offer safely (only while status is 'offered')
 */
export async function declineWaitlistOffer(db: Firestore, token: string): Promise<{ success: boolean; error?: string }> {
  if (!token) return { success: false, error: "Token mancante" };

  try {
    const querySnap = await db.collection("waitlist").where("token", "==", token).limit(1).get();
    if (querySnap.empty) {
      return { success: false, error: "Offerta non trovata" };
    }

    const docSnap = querySnap.docs[0];
    const data = docSnap.data() || {};
    if (data.status === "accepted") {
      return { success: false, error: "Offerta già confermata" };
    }

    await docSnap.ref.update({
      status: "declined",
      declinedAt: new Date().toISOString(),
    });

    return { success: true };
  } catch (err: any) {
    console.error("[declineWaitlistOffer Error]:", err);
    return { success: false, error: err.message };
  }
}
