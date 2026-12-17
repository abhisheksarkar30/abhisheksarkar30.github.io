/**
 * Per-device config reads. `readAppConfig` only — br-GI-194-08 appends the SMS filter pair and
 * br-GI-194-11 appends the write path. Append; never restructure.
 */
import { doc, getDoc, firebaseHandles, serverTimestamp, setDoc } from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { appConfigFrom, normalizeAppConfig } from "../domain/appConfig.js";
import { mapFirestoreError } from "./errors.js";

/**
 * `ok(config)` when the doc exists, `ok(null)` when it does **not** (absence is not an error — the
 * child is simply on the defaults), a transient failure as `networkError`, anything else rejected.
 */
export async function readAppConfig(deviceId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDoc(doc(handles.db, "devices", deviceId, "appConfig", "config"));
    if (!snapshot.exists()) return ok(null);
    return ok(appConfigFrom(snapshot.data()));
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * The parent-managed SMS filter (GI-58). `get` is allowed for both roles; only `parentUid` may
 * write, so a compromised child cannot edit its own filter list.
 */
export async function readSmsFilterConfig(deviceId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDoc(doc(handles.db, "devices", deviceId, "smsFilterConfig", "config"));
    if (!snapshot.exists()) return ok(null);

    const data = snapshot.data();
    const list = Array.isArray(data.senderContainsList)
      ? data.senderContainsList.filter((entry) => typeof entry === "string")
      : [];

    return ok({
      matchAllBulkSenders: data.matchAllBulkSenders === true,
      senderContainsList: list,
    });
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * Writes exactly the three fields the child reads. `senderContainsList` is always an array —
 * `null` would fail the child's parse and is never written.
 */
export async function saveSmsFilterConfig(deviceId, config) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const list = Array.isArray(config.senderContainsList) ? config.senderContainsList : [];

  try {
    await setDoc(doc(handles.db, "devices", deviceId, "smsFilterConfig", "config"), {
      matchAllBulkSenders: config.matchAllBulkSenders === true,
      senderContainsList: list,
      updatedAt: serverTimestamp(),
    });
    return ok(undefined);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * Persist the per-device cadences. Values are normalised **before** the write so the client never
 * stores something the clamp would change on read.
 */
export async function saveAppConfig(deviceId, config) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const normalized = normalizeAppConfig(config);

  try {
    await setDoc(doc(handles.db, "devices", deviceId, "appConfig", "config"), {
      onDemandCheckMinutes: normalized.onDemandCheckMinutes,
      periodicLocationMinutes: normalized.periodicLocationMinutes,
      eventSyncMinutes: normalized.eventSyncMinutes,
      updatedAt: serverTimestamp(),
    });
    return ok(undefined);
  } catch (error) {
    return mapFirestoreError(error);
  }
}
