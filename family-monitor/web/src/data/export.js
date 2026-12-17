/**
 * The Sheets-export data path: an OAuth token held in memory, one access probe, a per-device append
 * loop, and a per-spreadsheet watermark.
 */
import {
  collection,
  doc,
  firebaseHandles,
  getDoc,
  getDocs,
  GoogleAuthProvider,
  query,
  reauthenticateWithPopup,
  setDoc,
  where,
} from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { registerCacheClearer } from "../auth.js";
import {
  INVALID_ID_CODE,
  INVALID_SPREADSHEET_ID_MESSAGE,
  callEventToRow,
  isRunWideRejection,
  normalizeSpreadsheetId,
  parseSheetsErrorDetail,
  selectEventsToExport,
  sheetsErrorCode,
  sheetsErrorHint,
  watermarkFromFields,
  watermarkWrite,
} from "../domain/exportPlan.js";
import { mapFirestoreError } from "./errors.js";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

/** In memory only, for the duration of one run. Never stored anywhere. */
let accessToken = null;

// Sign-out must clear every in-memory cache (§3.11, §6 R4). This is the one the app holds, so it is
// the one registration the registry in `auth.js` needs; without it `signOutAndClear` clears nothing.
registerCacheClearer(() => {
  accessToken = null;
});

export async function requestSheetsToken() {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const user = handles.auth.currentUser;
  if (user === null || user === undefined) return rejected("unauthenticated", "Sign-in required.");

  try {
    const provider = new GoogleAuthProvider();
    provider.addScope(SHEETS_SCOPE);
    // `prompt: 'consent'` is load-bearing: without it Google may skip the consent screen on a
    // repeat export (the user already granted the scope) and return no access token, which made
    // every second export fail with "no-token". Forcing consent is what makes the token reliable.
    provider.setCustomParameters({ prompt: "consent" });
    const result = await reauthenticateWithPopup(user, provider);
    const credential = (result.credential !== null && result.credential !== undefined)
      ? result.credential
      : GoogleAuthProvider.credentialFromResult(result);
    const token = credential === null || credential === undefined ? null : credential.accessToken;

    if (token === null || token === undefined || token === "") {
      return rejected("no-token", "Google did not return an access token. Sign in again and retry.");
    }

    accessToken = token;
    return ok(token);
  } catch (error) {
    const code = error !== null && error !== undefined && typeof error.code === "string" ? error.code : "auth/unknown";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      return rejected("cancelled", "Sheets access was cancelled.");
    }
    if (code === "auth/network-request-failed") {
      return rejected("network", "Network error while asking for Sheets access.");
    }
    return rejected(code, error instanceof Error ? error.message : "Could not get Sheets access.");
  }
}

export async function readSpreadsheetLink() {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = handles.auth.currentUser === null ? null : handles.auth.currentUser.uid;
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  try {
    const snapshot = await getDoc(doc(handles.db, "parentSettings", uid));
    if (!snapshot.exists()) return ok(null);
    const value = snapshot.data().sheetsSpreadsheetId;
    return ok(typeof value === "string" && value !== "" ? value : null);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

export async function saveSpreadsheetLink(spreadsheetId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const uid = handles.auth.currentUser === null ? null : handles.auth.currentUser.uid;
  if (uid === null) return rejected("unauthenticated", "Sign-in required.");

  const normalized = normalizeSpreadsheetId(spreadsheetId);
  if (normalized === null) return rejected(INVALID_ID_CODE, INVALID_SPREADSHEET_ID_MESSAGE);

  try {
    await setDoc(doc(handles.db, "parentSettings", uid), { sheetsSpreadsheetId: normalized }, { merge: true });
    return ok(normalized);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/** One cheap metadata read: does this token have any access to this sheet at all? */
export async function probeSheetAccess(token, spreadsheetId) {
  const normalized = normalizeSpreadsheetId(spreadsheetId);
  if (normalized === null) return rejected(INVALID_ID_CODE, INVALID_SPREADSHEET_ID_MESSAGE);

  return callSheets(token, {
    method: "GET",
    url: `https://sheets.googleapis.com/v4/spreadsheets/${normalized}?fields=spreadsheetId`,
  });
}

export async function appendRows(token, spreadsheetId, rows) {
  const normalized = normalizeSpreadsheetId(spreadsheetId);
  if (normalized === null) return rejected(INVALID_ID_CODE, INVALID_SPREADSHEET_ID_MESSAGE);

  return callSheets(token, {
    method: "POST",
    url: `https://sheets.googleapis.com/v4/spreadsheets/${normalized}/values/A1:append?valueInputOption=RAW`,
    body: { values: rows },
  });
}

/** Range-bounded: strictly newer than the watermark, so an export never downloads the whole history. */
export async function readCallEventsSince(deviceId, sinceCallTime) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDocs(
      query(
        collection(handles.db, "devices", deviceId, "callEvents"),
        where("callTime", ">", sinceCallTime),
      ),
    );

    return ok(
      snapshot.docs.map((document) => {
        const data = document.data();
        return {
          eventId: document.id,
          number: typeof data.number === "string" ? data.number : "",
          direction: typeof data.direction === "string" ? data.direction : "",
          callTime: typeof data.callTime === "number" ? data.callTime : 0,
          durationSec: typeof data.durationSec === "number" ? data.durationSec : 0,
          contactName: typeof data.contactName === "string" ? data.contactName : null,
        };
      }),
    );
  } catch (error) {
    return mapFirestoreError(error);
  }
}

export async function readWatermarkFields(deviceId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDoc(doc(handles.db, "sheetsExportWatermark", deviceId));
    return ok(snapshot.exists() ? snapshot.data() : {});
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/** One dotted-key merge write — no read, no branch, other sheets untouched. */
export async function advanceWatermark(spreadsheetId, deviceId, timestamp) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  const { fields, merge } = watermarkWrite(spreadsheetId, timestamp);

  try {
    await setDoc(doc(handles.db, "sheetsExportWatermark", deviceId), fields, { merge });
    return ok(undefined);
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * The whole run. The probe happens once; a run-wide rejection stops it with one message, while a
 * per-device failure is reported for that device and the loop continues.
 */
export async function runExport({ devices, spreadsheetId }) {
  const normalized = normalizeSpreadsheetId(spreadsheetId);
  if (normalized === null) return rejected(INVALID_ID_CODE, INVALID_SPREADSHEET_ID_MESSAGE);

  const tokenOutcome = accessToken === null ? await requestSheetsToken() : ok(accessToken);
  if (!tokenOutcome.ok) {
    accessToken = null;
    return tokenOutcome;
  }

  const probe = await probeSheetAccess(tokenOutcome.value, normalized);
  if (!probe.ok && isRunWideRejection(probe)) {
    accessToken = null;
    return probe;
  }

  const results = [];
  for (const device of devices) {
    results.push(await exportDevice(tokenOutcome.value, normalized, device));
  }

  accessToken = null;
  return ok(results);
}

async function exportDevice(token, spreadsheetId, device) {
  const fieldsOutcome = await readWatermarkFields(device.deviceId);
  if (!fieldsOutcome.ok) {
    return { deviceId: device.deviceId, label: device.deviceLabel, status: "failed", message: fieldsOutcome.message };
  }

  const watermark = watermarkFromFields(fieldsOutcome.value, spreadsheetId);
  const eventsOutcome = await readCallEventsSince(device.deviceId, watermark);
  if (!eventsOutcome.ok) {
    return { deviceId: device.deviceId, label: device.deviceLabel, status: "failed", message: eventsOutcome.message };
  }

  const selection = selectEventsToExport(eventsOutcome.value, watermark, (event) => event.callTime);
  if (selection.toExport.length === 0) {
    return { deviceId: device.deviceId, label: device.deviceLabel, status: "up-to-date", rows: 0 };
  }

  const rows = selection.toExport.map((event) => callEventToRow(device.deviceLabel, event));
  const append = await appendRows(token, spreadsheetId, rows);
  if (!append.ok) {
    return { deviceId: device.deviceId, label: device.deviceLabel, status: "failed", message: append.message };
  }

  const advanced = await advanceWatermark(spreadsheetId, device.deviceId, selection.newWatermark);
  if (!advanced.ok) {
    return { deviceId: device.deviceId, label: device.deviceLabel, status: "failed", message: advanced.message };
  }

  return { deviceId: device.deviceId, label: device.deviceLabel, status: "exported", rows: rows.length };
}

async function callSheets(token, { method, url, body }) {
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (response.ok) return ok(undefined);

    const detail = response.status === 403 ? parseSheetsErrorDetail(await safeText(response)) : null;
    return rejected(sheetsErrorCode(response.status, detail), sheetsErrorHint(response.status, detail));
  } catch (error) {
    return rejected("network", error instanceof Error ? error.message : "Could not reach Google Sheets.");
  }
}

async function safeText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}
