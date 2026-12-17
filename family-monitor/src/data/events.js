/**
 * The single reader for every pane: three full `get()`s, no `orderBy`, no `where`.
 *
 * §3.4 gives the panes a full read and reserves range-bounded reads for export (br-12) and purge
 * (br-13). Sorting is client-side, so no composite index is ever needed.
 */
import { collection, firebaseHandles, getDocs } from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { mapFirestoreError } from "./errors.js";

export async function getCallEvents(deviceId) {
  return readCollection(deviceId, "callEvents", parseCallEvent);
}

export async function getSystemEvents(deviceId) {
  return readCollection(deviceId, "systemEvents", parseSystemEvent);
}

export async function getSmsEvents(deviceId) {
  return readCollection(deviceId, "smsEvents", parseSmsEvent);
}

async function readCollection(deviceId, name, parse) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDocs(collection(handles.db, "devices", deviceId, name));
    return ok(snapshot.docs.map((document) => parse(document.id, document.data())));
  } catch (error) {
    return mapFirestoreError(error);
  }
}

function parseCallEvent(eventId, data) {
  return {
    eventId,
    number: stringOrEmpty(data.number),
    direction: stringOrEmpty(data.direction),
    callTime: numberOrNull(data.callTime),
    durationSec: numberOrNull(data.durationSec) ?? 0,
    contactName: typeof data.contactName === "string" ? data.contactName : null,
  };
}

function parseSystemEvent(eventId, data) {
  return {
    eventId,
    type: stringOrEmpty(data.type),
    timestamp: numberOrNull(data.timestamp) ?? 0,
    note: typeof data.note === "string" ? data.note : null,
    location: parseLocationFix(data.location),
  };
}

/**
 * The SMS doc's real field names — `address`/`smsTime`/`matchedRule`/`matchedListEntry`
 * (`FirestoreEventRepository.kt:320-325`). There is no body: the child captures metadata only.
 */
function parseSmsEvent(eventId, data) {
  return {
    eventId,
    address: stringOrEmpty(data.address),
    smsTime: numberOrNull(data.smsTime) ?? 0,
    matchedRule: stringOrEmpty(data.matchedRule),
    matchedListEntry: typeof data.matchedListEntry === "string" ? data.matchedListEntry : null,
  };
}

function parseLocationFix(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const lat = numberOrNull(raw.lat);
  const lng = numberOrNull(raw.lng);
  const accuracy = numberOrNull(raw.accuracy);
  const locationCapturedAt = numberOrNull(raw.locationCapturedAt);
  if (lat === null || lng === null || accuracy === null || locationCapturedAt === null) return null;
  return { lat, lng, accuracy, locationCapturedAt };
}

function numberOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrEmpty(value) {
  return typeof value === "string" ? value : "";
}
