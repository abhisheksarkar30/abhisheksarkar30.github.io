/**
 * The web parent's read-through event-cache rules and factories, ported from Android
 * `ParentAnalyticsCache`/`AnalyticsCacheDao`/`PurgeOrchestrator` and GI#214's iOS
 * `EventCache`/`CachedEventsRepository`/`EventCacheStore`.
 *
 * Pure and dependency-free: the test runner imports this module directly under `jsc` and Node.
 * The per-tab browser storage adapter and Firebase readers live in `data/**` and are injected
 * here, so merge, watermark, stale-fallback, clear and purge decisions are exercised with fakes.
 */
import { ok, rejected } from "./outcome.js";
import {
  selectPurgeableCallEvents,
  selectPurgeableSmsEvents,
  selectPurgeableSystemEvents,
} from "./purgePlan.js";

export const EVENT_CACHE_REFRESH_OVERLAP_MILLIS = 24 * 60 * 60 * 1000;
export const EVENT_CACHE_STORAGE_KEY = "family-monitor-web-event-cache";
export const CACHE_CLEAR_SUCCESS_MESSAGE = "Cache cleared and re-synced.";
export const CACHE_CLEAR_RESYNC_FAILED_MESSAGE =
  "Cache cleared, but re-sync failed. Check your connection and try again.";
export const CACHE_CLEAR_FAILED_MESSAGE = "Couldn't clear the local cache. Try again.";

export function eventCacheRefreshFloor(watermark) {
  return watermark === null || watermark === undefined
    ? null
    : watermark - EVENT_CACHE_REFRESH_OVERLAP_MILLIS;
}

/**
 * Monotonic per-stream watermark: once a stream has synced, a re-pull containing only older
 * overlap rows never moves it backward and an empty incremental batch leaves it unchanged. A
 * first full sync persists the max landed timestamp, or `nowMillis` when the device has no rows.
 */
export function nextEventStreamWatermark(existing, landedTimestamps, nowMillis) {
  const maxLanded = landedTimestamps.reduce(
    (highest, value) => (highest === null || value > highest ? value : highest),
    null,
  );
  if (existing !== null && existing !== undefined) {
    return maxLanded === null ? existing : Math.max(existing, maxLanded);
  }
  return maxLanded === null ? nowMillis : maxLanded;
}

function compareEventsBy(timeKey) {
  return (left, right) => {
    const delta = left[timeKey] - right[timeKey];
    if (delta !== 0) return delta;
    if (left.eventId === right.eventId) return 0;
    return left.eventId < right.eventId ? -1 : 1;
  };
}

function upsertByEventId(existing, incoming) {
  const byId = new Map();
  for (const row of existing) byId.set(row.eventId, row);
  for (const row of incoming) byId.set(row.eventId, row);
  return [...byId.values()];
}

export function mergeCallEvents(existing, incoming) {
  return upsertByEventId(existing, incoming).sort(compareEventsBy("callTime"));
}

export function mergeSmsEvents(existing, incoming) {
  return upsertByEventId(existing, incoming).sort(compareEventsBy("smsTime"));
}

/**
 * Upserts system events by `eventId`, preserving the first `receivedAt` for an existing row
 * (including an existing nil) and stamping each new row with the batch `receivedAt`. Orders
 * deterministically by `timestamp` ascending, then `eventId` ascending.
 */
export function mergeSystemEvents(existing, incoming, receivedAt) {
  const byId = new Map();
  for (const row of existing) byId.set(row.eventId, row);
  for (const row of incoming) {
    const current = byId.get(row.eventId);
    const firstReceivedAt = current === undefined ? receivedAt : current.receivedAt;
    byId.set(row.eventId, { ...row, receivedAt: firstReceivedAt });
  }
  return [...byId.values()].sort(compareEventsBy("timestamp"));
}

function emptyRecord() {
  return {
    callEvents: [],
    systemEvents: [],
    smsEvents: [],
    lastCallTime: null,
    lastSystemTimestamp: null,
    lastSmsTimestamp: null,
  };
}

function finiteNumberOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeRecord(raw) {
  return {
    callEvents: Array.isArray(raw.callEvents) ? raw.callEvents : [],
    systemEvents: Array.isArray(raw.systemEvents) ? raw.systemEvents : [],
    smsEvents: Array.isArray(raw.smsEvents) ? raw.smsEvents : [],
    lastCallTime: finiteNumberOrNull(raw.lastCallTime),
    lastSystemTimestamp: finiteNumberOrNull(raw.lastSystemTimestamp),
    lastSmsTimestamp: finiteNumberOrNull(raw.lastSmsTimestamp),
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Creates the snapshot store over an injected storage-like provider (`getItem`/`setItem`/
 * `removeItem`). `getStorage()` may return `null` when the browser blocks storage; reads then
 * report absent, writes throw, removals are no-ops and `clear()` swallows errors so sign-out
 * still completes. Corrupt JSON or an unexpected snapshot shape reads as absent and the next
 * update overwrites it. `update` mutates and persists synchronously (no `await` inside), so
 * concurrent async streams cannot lose each other's writes.
 */
export function createEventCacheStore(getStorage, storageKey = EVENT_CACHE_STORAGE_KEY) {
  function loadDevices(storage) {
    const raw = storage.getItem(storageKey);
    if (raw === null || raw === undefined || raw === "") return {};
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
    if (!isRecord(parsed) || !isRecord(parsed.devices)) return {};
    return parsed.devices;
  }

  function read(deviceId) {
    const storage = getStorage();
    if (storage === null || storage === undefined) return null;
    const devices = loadDevices(storage);
    if (!Object.prototype.hasOwnProperty.call(devices, deviceId)) return null;
    const raw = devices[deviceId];
    return isRecord(raw) ? normalizeRecord(raw) : null;
  }

  function update(deviceId, transform) {
    const storage = getStorage();
    if (storage === null || storage === undefined) {
      throw new Error("Event cache storage is unavailable.");
    }
    const devices = loadDevices(storage);
    const existing = Object.prototype.hasOwnProperty.call(devices, deviceId)
      ? devices[deviceId]
      : null;
    const record = isRecord(existing) ? normalizeRecord(existing) : emptyRecord();
    transform(record);
    const nextDevices = Object.assign(Object.create(null), devices);
    nextDevices[deviceId] = record;
    storage.setItem(storageKey, JSON.stringify({ devices: nextDevices }));
    return record;
  }

  function remove(deviceId) {
    const storage = getStorage();
    if (storage === null || storage === undefined) return;
    const devices = loadDevices(storage);
    if (!Object.prototype.hasOwnProperty.call(devices, deviceId)) return;
    const nextDevices = Object.assign(Object.create(null), devices);
    delete nextDevices[deviceId];
    storage.setItem(storageKey, JSON.stringify({ devices: nextDevices }));
  }

  function clear() {
    try {
      const storage = getStorage();
      if (storage !== null && storage !== undefined) storage.removeItem(storageKey);
    } catch {
      // Sign-out must complete even when browser storage is blocked or throwing.
    }
  }

  return { read, update, remove, clear };
}

/**
 * Creates the read-through repository over an injected remote reader and store. Auth/session
 * rejections (`permission-denied`/`unauthenticated`) always propagate; other failures serve
 * stale cached rows only when that stream has a prior successful watermark. A failed first
 * sync propagates and writes nothing.
 */
export function createCachedEventsRepository({
  remote,
  store,
  nowMillis = () => Date.now(),
}) {
  function readRecord(deviceId) {
    try {
      return store.read(deviceId);
    } catch {
      return null;
    }
  }

  function isStaleEligible(outcome) {
    if (outcome.ok === true) return true;
    return outcome.code !== "permission-denied" && outcome.code !== "unauthenticated";
  }

  async function readThrough({ deviceId, all, since, rowsKey, watermarkKey, timeKey, merge }) {
    const record = readRecord(deviceId);
    const floor = eventCacheRefreshFloor(record === null ? null : record[watermarkKey]);
    const outcome = floor === null ? await all(deviceId) : await since(deviceId, floor);

    if (outcome.ok === true) {
      const rows = outcome.value;
      const now = nowMillis();
      try {
        const updated = store.update(deviceId, (current) => {
          current[rowsKey] = merge(current[rowsKey], rows, now);
          current[watermarkKey] = nextEventStreamWatermark(
            current[watermarkKey],
            rows.map((row) => row[timeKey]),
            now,
          );
        });
        return ok(updated[rowsKey]);
      } catch {
        return ok(merge(record === null ? [] : record[rowsKey], rows, now));
      }
    }

    if (isStaleEligible(outcome)) {
      const cached = readRecord(deviceId);
      if (
        cached !== null &&
        cached[watermarkKey] !== null &&
        cached[watermarkKey] !== undefined
      ) {
        return ok(cached[rowsKey]);
      }
    }
    return outcome;
  }

  function getCallEvents(deviceId) {
    return readThrough({
      deviceId,
      all: remote.getCallEvents,
      since: remote.getCallEventsSince,
      rowsKey: "callEvents",
      watermarkKey: "lastCallTime",
      timeKey: "callTime",
      merge: mergeCallEvents,
    });
  }

  function getSystemEvents(deviceId) {
    return readThrough({
      deviceId,
      all: remote.getSystemEvents,
      since: remote.getSystemEventsSince,
      rowsKey: "systemEvents",
      watermarkKey: "lastSystemTimestamp",
      timeKey: "timestamp",
      merge: mergeSystemEvents,
    });
  }

  function getSmsEvents(deviceId) {
    return readThrough({
      deviceId,
      all: remote.getSmsEvents,
      since: remote.getSmsEventsSince,
      rowsKey: "smsEvents",
      watermarkKey: "lastSmsTimestamp",
      timeKey: "smsTime",
      merge: mergeSmsEvents,
    });
  }

  async function refreshCache(deviceId) {
    let firstFailure = null;
    for (const readStream of [getCallEvents, getSystemEvents, getSmsEvents]) {
      const outcome = await readStream(deviceId);
      if (outcome.ok !== true && firstFailure === null) firstFailure = outcome;
    }
    return firstFailure === null ? ok(undefined) : firstFailure;
  }

  function cachedCounts(deviceId) {
    const record = readRecord(deviceId);
    if (record === null) return { calls: 0, system: 0 };
    return {
      calls: Array.isArray(record.callEvents) ? record.callEvents.length : 0,
      system: Array.isArray(record.systemEvents) ? record.systemEvents.length : 0,
    };
  }

  async function clearCacheAndResync(deviceId) {
    try {
      store.remove(deviceId);
    } catch {
      return {
        status: "clearFailed",
        message: CACHE_CLEAR_FAILED_MESSAGE,
        isFailure: true,
      };
    }
    const refreshed = await refreshCache(deviceId);
    if (refreshed.ok === true) {
      return {
        status: "clearedAndResynced",
        message: CACHE_CLEAR_SUCCESS_MESSAGE,
        isFailure: false,
      };
    }
    return {
      status: "clearedResyncFailed",
      message: CACHE_CLEAR_RESYNC_FAILED_MESSAGE,
      isFailure: true,
    };
  }

  function deleteOlderThan(deviceId, cutoffMillis) {
    try {
      const record = store.read(deviceId);
      if (record === null || record === undefined) return ok(undefined);
      store.update(deviceId, (current) => {
        const callIds = new Set(
          selectPurgeableCallEvents(current.callEvents, cutoffMillis).map((row) => row.eventId),
        );
        const systemIds = new Set(
          selectPurgeableSystemEvents(current.systemEvents, cutoffMillis).map((row) => row.eventId),
        );
        const smsIds = new Set(
          selectPurgeableSmsEvents(current.smsEvents, cutoffMillis).map((row) => row.eventId),
        );
        current.callEvents = current.callEvents.filter((row) => !callIds.has(row.eventId));
        current.systemEvents = current.systemEvents.filter((row) => !systemIds.has(row.eventId));
        current.smsEvents = current.smsEvents.filter((row) => !smsIds.has(row.eventId));
      });
      return ok(undefined);
    } catch {
      return rejected("cache-io", "Couldn't update the local cache. Try again.");
    }
  }

  async function purge(deviceId, cutoffMillis, remotePurge) {
    const trimmed = deleteOlderThan(deviceId, cutoffMillis);
    if (trimmed.ok !== true) return trimmed;
    return await remotePurge();
  }

  return {
    getCallEvents,
    getSystemEvents,
    getSmsEvents,
    refreshCache,
    cachedCounts,
    clearCacheAndResync,
    deleteOlderThan,
    purge,
  };
}
