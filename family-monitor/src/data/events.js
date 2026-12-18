/**
 * The cached event-read facade every pane imports.
 *
 * Full reads seed a per-tab sessionStorage cache keyed by `deviceId`; later reads use single-field
 * range queries `where(field, ">", floor)` with the 24 h overlap floor from the pure domain
 * repository. A transient failure falls back to cached rows only after a prior successful stream
 * sync (auth rejections propagate), `receivedAt` is stamped locally by the merge rule (never a
 * Firestore field), and sign-out clears the cache through the auth registry. No `orderBy`, no
 * composite index, no new SDK import.
 */
import { collection, firebaseHandles, getDocs, query, where } from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { createCachedEventsRepository } from "../domain/eventCache.js";
import { registerCacheClearer } from "../auth.js";
import { mapFirestoreError } from "./errors.js";
import { sessionEventCacheStore } from "./eventCacheStore.js";

async function fetchCallEvents(deviceId) {
  return readCollection(deviceId, "callEvents", parseCallEvent);
}

async function fetchSystemEvents(deviceId) {
  return readCollection(deviceId, "systemEvents", parseSystemEvent);
}

async function fetchSmsEvents(deviceId) {
  return readCollection(deviceId, "smsEvents", parseSmsEvent);
}

async function fetchCallEventsSince(deviceId, floor) {
  return readRemote(
    (db) =>
      query(
        collection(db, "devices", deviceId, "callEvents"),
        where("callTime", ">", floor),
      ),
    parseCallEvent,
  );
}

async function fetchSystemEventsSince(deviceId, floor) {
  return readRemote(
    (db) =>
      query(
        collection(db, "devices", deviceId, "systemEvents"),
        where("timestamp", ">", floor),
      ),
    parseSystemEvent,
  );
}

async function fetchSmsEventsSince(deviceId, floor) {
  return readRemote(
    (db) =>
      query(
        collection(db, "devices", deviceId, "smsEvents"),
        where("smsTime", ">", floor),
      ),
    parseSmsEvent,
  );
}

async function readCollection(deviceId, name, parse) {
  return readRemote((db) => collection(db, "devices", deviceId, name), parse);
}

async function readRemote(build, parse) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const snapshot = await getDocs(build(handles.db));
    return ok(snapshot.docs.map((document) => parse(document.id, document.data())));
  } catch (error) {
    return mapFirestoreError(error);
  }
}

const eventCacheRepository = createCachedEventsRepository({
  remote: {
    getCallEvents: fetchCallEvents,
    getCallEventsSince: fetchCallEventsSince,
    getSystemEvents: fetchSystemEvents,
    getSystemEventsSince: fetchSystemEventsSince,
    getSmsEvents: fetchSmsEvents,
    getSmsEventsSince: fetchSmsEventsSince,
  },
  store: sessionEventCacheStore,
});

registerCacheClearer(() => sessionEventCacheStore.clear());

export function getCallEvents(deviceId) {
  return eventCacheRepository.getCallEvents(deviceId);
}

export function getSystemEvents(deviceId) {
  return eventCacheRepository.getSystemEvents(deviceId);
}

export function getSmsEvents(deviceId) {
  return eventCacheRepository.getSmsEvents(deviceId);
}

export function refreshEventCache(deviceId) {
  return eventCacheRepository.refreshCache(deviceId);
}

export function cachedEventCounts(deviceId) {
  return eventCacheRepository.cachedCounts(deviceId);
}

export function clearEventCacheAndResync(deviceId) {
  return eventCacheRepository.clearCacheAndResync(deviceId);
}

export function purgeEventCacheThenRemote(deviceId, cutoffMillis, remotePurge) {
  return eventCacheRepository.purge(deviceId, cutoffMillis, remotePurge);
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
