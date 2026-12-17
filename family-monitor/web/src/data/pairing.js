/**
 * Client-direct pairing: mint a code, wait for the child to consume it, or check a rebind.
 *
 * All of it goes through `firestore.rules`; the web client mints the same document shape the
 * Android parent app does, and the child accepts the code either way.
 */
import {
  collection,
  doc,
  firebaseHandles,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  Timestamp,
  where,
} from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { isCodeExpired, generatePairingCode, PAIRING_CODE_EXPIRY_MS } from "../domain/pairingCode.js";
import { mapFirestoreError } from "./errors.js";

const POLL_INTERVAL_MS = 3000;

export async function mintPairingCode({ rebindDeviceId } = {}) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = currentUid(handles);
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  const code = generatePairingCode();
  const expiresAtEpochMillis = Date.now() + PAIRING_CODE_EXPIRY_MS;

  const document = {
    parentUid: uid,
    expiresAt: Timestamp.fromMillis(expiresAtEpochMillis),
    consumed: false,
  };
  if (typeof rebindDeviceId === "string" && rebindDeviceId !== "") {
    document.rebindDeviceId = rebindDeviceId;
  }

  try {
    await setDoc(doc(handles.db, "pairingCodes", code), document);
    return ok({ code, expiresAtEpochMillis });
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * Poll on a 3 s beat until a device carries this pairing code, the code expires, or the caller
 * aborts. It never polls a code it already knows is dead.
 */
export async function awaitPairing(code, { expiresAtEpochMillis, signal } = {}) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = currentUid(handles);
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  while (true) {
    if (signal !== undefined && signal.aborted) return rejected("aborted", "Pairing was cancelled.");

    if (expiresAtEpochMillis !== undefined && isCodeExpired(expiresAtEpochMillis, Date.now())) {
      return rejected("expired", "This pairing code has expired.");
    }

    try {
      const snapshot = await getDocs(
        query(
          collection(handles.db, "devices"),
          where("pairingCode", "==", code),
          where("parentUid", "==", uid),
          limit(1),
        ),
      );

      if (snapshot.docs.length > 0) {
        return ok({ deviceId: snapshot.docs[0].id });
      }
    } catch (error) {
      const outcome = mapFirestoreError(error);
      // A transport blip keeps waiting, matching the Android parent's poll loop.
      if (!outcome.transient) return outcome;
    }

    await sleep(POLL_INTERVAL_MS);
  }
}

/** `true` iff this device now carries [code] as its `rebindCode` — the only parent-side success signal. */
export async function getRebindResult(deviceId, code) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = currentUid(handles);
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  try {
    const snapshot = await getDoc(doc(handles.db, "devices", deviceId));
    if (!snapshot.exists()) return ok(false);
    const data = snapshot.data();
    return ok(data.parentUid === uid && data.rebindCode === code);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

function currentUid(handles) {
  const user = handles.auth.currentUser;
  return user === null || user === undefined ? null : user.uid;
}

function sleep(millis) {
  return new Promise((resolve) => setTimeout(resolve, millis));
}
