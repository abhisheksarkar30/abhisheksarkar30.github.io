/**
 * The three freshness decisions, ported from `data/analytics/Freshness.kt`.
 *
 * They deliberately do **not** share one boundary rule, and a port that assumes they do lies about
 * a child whose clock runs ahead:
 *
 * - `computeLocationFreshness` clamps a negative age to 0, so a fix from the future is Fresh at
 *   age 0 (`Freshness.kt:34-42`).
 * - `computeDeviceOnlineStatus` is a closed interval **with a floor**, so a *future* `lastSeenAt`
 *   reads Offline, not Online (`:47-51`).
 * - `computeMonitoringDown` requires the service to have reported `false` **and** the device to be
 *   online; a never-reported device (`null`) is silent by construction (`:64-69`).
 */

/** The location-freshness default, unchanged by GI-192. */
export const FRESHNESS_THRESHOLD_MILLIS = 30 * 60 * 1000;

/**
 * The parent's online threshold scales with the device's own configured check interval: today's
 * 30 minutes is exactly two 15-minute cycles, so an unconfigured device behaves as it always did.
 */
export function onlineThresholdMillis(onDemandCheckMinutes) {
  return onDemandCheckMinutes * 60_000 * 2;
}

export function computeLocationFreshness(
  locationCapturedAt,
  nowMillis,
  staleThresholdMillis = FRESHNESS_THRESHOLD_MILLIS,
) {
  if (locationCapturedAt === null || locationCapturedAt === undefined) return { kind: "unknown" };
  const ageMillis = Math.max(0, nowMillis - locationCapturedAt);
  return ageMillis <= staleThresholdMillis
    ? { kind: "fresh", ageMillis }
    : { kind: "stale", ageMillis };
}

export function computeDeviceOnlineStatus(
  lastSeenAt,
  nowMillis,
  thresholdMillis = FRESHNESS_THRESHOLD_MILLIS,
) {
  if (lastSeenAt === null || lastSeenAt === undefined) return false;
  const ageMillis = nowMillis - lastSeenAt;
  return ageMillis >= 0 && ageMillis <= thresholdMillis;
}

export function computeMonitoringDown(
  serviceRunning,
  lastSeenAt,
  nowMillis,
  thresholdMillis = FRESHNESS_THRESHOLD_MILLIS,
) {
  return (
    serviceRunning === false &&
    computeDeviceOnlineStatus(lastSeenAt, nowMillis, thresholdMillis)
  );
}
