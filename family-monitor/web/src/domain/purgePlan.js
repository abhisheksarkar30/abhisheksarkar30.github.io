/**
 * The purge decisions, ported from `PurgeOrchestrator.kt`.
 *
 * `purgeCutoff` is the **one** place the 24-hour margin is applied, so "margin applied before the
 * comparison" is a tested fact rather than a comment: a child clock running behind can never lose
 * events younger than the requested window.
 */

export const PURGE_MARGIN_MILLIS = 24 * 60 * 60 * 1000;

/** Under the SDK's 500-write batch cap, so a commit can never be rejected for size. */
export const PURGE_BATCH_SIZE = 450;

const CONSENT_ACKNOWLEDGED = "CONSENT_ACKNOWLEDGED";

export function purgeCutoff(nowMillis, retentionMillis) {
  return nowMillis - retentionMillis - PURGE_MARGIN_MILLIS;
}

export function selectPurgeableCallEvents(rows, cutoff) {
  return rows.filter((row) => row.callTime < cutoff);
}

/** A `CONSENT_ACKNOWLEDGED` row is never purgeable, at any age (Scope decision 6). */
export function selectPurgeableSystemEvents(rows, cutoff) {
  return rows.filter((row) => row.timestamp < cutoff && row.type !== CONSENT_ACKNOWLEDGED);
}

export function selectPurgeableSmsEvents(rows, cutoff) {
  return rows.filter((row) => row.smsTime < cutoff);
}

/** The bounded delete plan. Each target names the subcollection it lives in. */
export function planPurgeBatches(calls, systems, sms, cutoff, batchSize = PURGE_BATCH_SIZE) {
  const targets = [
    ...selectPurgeableCallEvents(calls, cutoff).map((row) => ({ subcollection: "callEvents", eventId: row.eventId })),
    ...selectPurgeableSystemEvents(systems, cutoff).map((row) => ({ subcollection: "systemEvents", eventId: row.eventId })),
    ...selectPurgeableSmsEvents(sms, cutoff).map((row) => ({ subcollection: "smsEvents", eventId: row.eventId })),
  ];

  const batches = [];
  for (let index = 0; index < targets.length; index += batchSize) {
    batches.push(targets.slice(index, index + batchSize));
  }
  return batches;
}

/** How many rows of each type a purge would remove — the preview the confirmation dialog shows. */
export function previewCounts(calls, systems, sms, cutoff) {
  return {
    calls: selectPurgeableCallEvents(calls, cutoff).length,
    system: selectPurgeableSystemEvents(systems, cutoff).length,
    sms: selectPurgeableSmsEvents(sms, cutoff).length,
    retainedConsent: systems.filter(
      (row) => row.timestamp < cutoff && row.type === CONSENT_ACKNOWLEDGED,
    ).length,
  };
}
