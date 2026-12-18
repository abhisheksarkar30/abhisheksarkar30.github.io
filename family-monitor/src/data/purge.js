/**
 * Counts, the below-cutoff reads, and the batched delete.
 *
 * Counts use aggregation queries (1 read per 1000 docs) and the purge reads are range-bounded — this
 * flow never downloads a device's whole history.
 */
import {
  collection,
  doc,
  firebaseHandles,
  getCountFromServer,
  getDocs,
  query,
  where,
  writeBatch,
} from "../firebase.js";
import { ok, rejected } from "../domain/outcome.js";
import { PURGE_BATCH_SIZE } from "../domain/purgePlan.js";
import { mapFirestoreError } from "./errors.js";
import { purgeEventCacheThenRemote } from "./events.js";

export const SUBCOLLECTIONS = ["callEvents", "systemEvents", "smsEvents"];

export async function countEvents(deviceId) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const counts = await Promise.all(
      SUBCOLLECTIONS.map(async (name) => {
        const snapshot = await getCountFromServer(collection(handles.db, "devices", deviceId, name));
        return snapshot.data().count;
      }),
    );

    return ok({ calls: counts[0], system: counts[1], sms: counts[2] });
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/** The three range-bounded reads, one per subcollection, combined. */
export async function readBelowCutoff(deviceId, cutoff) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  try {
    const [calls, systems, sms] = await Promise.all([
      readWhere(handles.db, deviceId, "callEvents", "callTime", cutoff, (id, data) => ({
        eventId: id,
        callTime: numberOrZero(data.callTime),
      })),
      readWhere(handles.db, deviceId, "systemEvents", "timestamp", cutoff, (id, data) => ({
        eventId: id,
        timestamp: numberOrZero(data.timestamp),
        type: typeof data.type === "string" ? data.type : "",
      })),
      readWhere(handles.db, deviceId, "smsEvents", "smsTime", cutoff, (id, data) => ({
        eventId: id,
        smsTime: numberOrZero(data.smsTime),
      })),
    ]);

    return ok({ calls, systems, sms });
  } catch (error) {
    return mapFirestoreError(error);
  }
}

/**
 * One commit per chunk; a failed chunk does not abort the rest. The counts are what the pane reports,
 * and a non-zero `failedCount` is shown as a failure rather than folded into success.
 */
export async function deleteBatches(deviceId, batches, cutoffMillis) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", "This deployment has no Firebase web config.");

  return purgeEventCacheThenRemote(deviceId, cutoffMillis, async () => {
    let deletedCount = 0;
    let failedCount = 0;

    for (const batch of batches) {
      const commit = writeBatch(handles.db);
      for (const target of batch) {
        commit.delete(doc(handles.db, "devices", deviceId, target.subcollection, target.eventId));
      }

      try {
        await commit.commit();
        deletedCount += batch.length;
      } catch {
        failedCount += batch.length;
      }
    }

    return ok({ deletedCount, failedCount });
  });
}

async function readWhere(db, deviceId, name, field, cutoff, parse) {
  const snapshot = await getDocs(
    query(collection(db, "devices", deviceId, name), where(field, "<", cutoff)),
  );
  return snapshot.docs.map((document) => parse(document.id, document.data()));
}

function numberOrZero(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
