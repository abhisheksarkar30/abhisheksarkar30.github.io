/**
 * The device queries. Read-only here; the write operations live in br-GI-194-09.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  firebaseHandles,
} from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { batteryPercentOrNull } from "../domain/deviceStatus.js";
import { mapFirestoreError } from "./errors.js";

/**
 * The parent's non-revoked devices.
 *
 * This is **exactly** `FirestorePairingApi.listDevices`'s two equalities — nothing else. No
 * `orderBy`, no `!=`, no client-side filter replacing the second equality: a different query makes
 * the two clients disagree about which devices exist, and equality-only needs no composite index.
 */
export async function listDevices() {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = currentUid(handles);
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  try {
    const snapshot = await getDocs(
      query(
        collection(handles.db, "devices"),
        where("parentUid", "==", uid),
        where("revokedAt", "==", null),
      ),
    );

    const devices = snapshot.docs.map((document) => ({
      deviceId: document.id,
      deviceLabel: stringOrEmpty(document.data().deviceLabel),
    }));

    return ok(devices);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * One device's detail fields. `ok(null)` when the doc does not exist — absence is not an error.
 */
export async function getDevice(deviceId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = currentUid(handles);
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  try {
    const snapshot = await getDoc(doc(handles.db, "devices", deviceId));
    if (!snapshot.exists()) return ok(null);
    return ok(parseDevice(snapshot.id, snapshot.data()));
  } catch (error) {
    return mapFirestoreError(error);
  }
}

function currentUid(handles) {
  const user = handles.auth.currentUser;
  return user === null || user === undefined ? null : user.uid;
}

function parseDevice(deviceId, data) {
  return {
    deviceId,
    deviceLabel: stringOrEmpty(data.deviceLabel),
    revokedAt: millisOrNull(data.revokedAt),
    lastSeenAt: millisOrNull(data.lastSeenAt),
    lastKnownLocation: parseLocationFix(data.lastKnownLocation),
    locationRequestedAt: millisOrNull(data.locationRequestedAt),
    locationRequestFulfilledAt: millisOrNull(data.locationRequestFulfilledAt),
    monitoringServiceRunning:
      typeof data.monitoringServiceRunning === "boolean" ? data.monitoringServiceRunning : null,
    batteryPercent: batteryPercentOrNull(data.batteryLevel),
    batteryCharging: typeof data.batteryCharging === "boolean" ? data.batteryCharging : null,
    appVersionCode: positiveIntOrNull(data.appVersionCode),
    appVersionName: nonBlankStringOrNull(data.appVersionName),
    updateApprovedVersionCode: positiveIntOrNull(data.updateApprovedVersionCode),
    updateState: nonBlankStringOrNull(data.updateState),
    updateStateDetail: nonBlankStringOrNull(data.updateStateDetail),
    updateApprovedAt: millisOrNull(data.updateApprovedAt),
    updateStateAt: millisOrNull(data.updateStateAt),
  };
}

/**
 * `locationCapturedAt` inside the map is an epoch-millis **number**, not a Timestamp — the child
 * writes it that way (`FirestoreEventRepository.kt:180-185`), so do not run it through `toMillis`.
 */
function parseLocationFix(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const lat = typeof raw.lat === "number" ? raw.lat : null;
  const lng = typeof raw.lng === "number" ? raw.lng : null;
  const accuracy = typeof raw.accuracy === "number" ? raw.accuracy : null;
  const locationCapturedAt = typeof raw.locationCapturedAt === "number" ? raw.locationCapturedAt : null;
  if (lat === null || lng === null || accuracy === null || locationCapturedAt === null) return null;
  return { lat, lng, accuracy, locationCapturedAt };
}

function millisOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value;
  return null;
}

function stringOrEmpty(value) {
  return typeof value === "string" ? value : "";
}

function nonBlankStringOrNull(value) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function positiveIntOrNull(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/**
 * Ask the device to send a fix now. The rules require the write to be a timestamp and the device to
 * be non-revoked; a refusal here is a definite answer, never retried.
 */
export async function requestLocation(deviceId) {
  return updateDevice(deviceId, { locationRequestedAt: serverTimestamp() });
}

/** Cancel an outstanding request. The rules give the null shape its own arm. */
export async function cancelLocationRequest(deviceId) {
  return updateDevice(deviceId, { locationRequestedAt: null });
}

/**
 * Approve the feed's exact version + SHA-256 for one device. The three fields move together and
 * `serverTimestamp()` is a fresh approval identity on every call (including a retry).
 */
export async function approveUpdate(deviceId, versionCode, sha256) {
  return updateDevice(deviceId, {
    updateApprovedVersionCode: versionCode,
    updateApprovedSha256: sha256,
    updateApprovedAt: serverTimestamp(),
  });
}

/** Clear all three approval fields in one write so the document never holds half an approval. */
export async function cancelUpdate(deviceId) {
  return updateDevice(deviceId, {
    updateApprovedVersionCode: null,
    updateApprovedSha256: null,
    updateApprovedAt: null,
  });
}

/**
 * Revoke: null `parentUid` and stamp `revokedAt`, in one write — the only transition the rules
 * allow for a parent on that document.
 */
export async function revokeDevice(deviceId) {
  return updateDevice(deviceId, { parentUid: null, revokedAt: serverTimestamp() });
}

async function updateDevice(deviceId, fields) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    await updateDoc(doc(handles.db, "devices", deviceId), fields);
    return ok(undefined);
  } catch (error) {
    return mapFirestoreError(error);
  }
}
