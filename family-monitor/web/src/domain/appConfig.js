/**
 * The one home for the per-device cadence defaults, bounds and clamp (GI-192's `AppConfig.kt`).
 *
 * The defaults are the cadences the app compiled in before the setting existed, so an unconfigured
 * child behaves exactly as it always did.
 */

export const DEFAULT_ON_DEMAND_CHECK_MINUTES = 15;
export const DEFAULT_PERIODIC_LOCATION_MINUTES = 60;
export const DEFAULT_EVENT_SYNC_MINUTES = 20;

/** WorkManager's own periodic floor. */
export const MIN_MINUTES = 15;
export const MAX_MINUTES = 1440;
export const PERIODIC_MIN_MINUTES = 20;
export const PERIODIC_STEP_MINUTES = 20;

/** The choices the editor offers. A UI constraint, not a data constraint. */
export const PRESETS_ON_DEMAND = [15, 30, 60];
export const PRESETS_PERIODIC_LOCATION = [20, 60, 120, 180];
export const PRESETS_EVENT_SYNC = [15, 20, 60];

/**
 * Clamp and round, returning a **new** object. The periodic location interval is rounded **up** to
 * the next 20-minute step because the archive gate is only evaluated on the sampler's 20-minute
 * beat — a stored 16 can only ever mean 20, so rounding down would misreport it.
 */
export function normalizeAppConfig(config) {
  const source = config === null || config === undefined ? {} : config;

  return {
    onDemandCheckMinutes: clamp(
      intervalOr(source.onDemandCheckMinutes, DEFAULT_ON_DEMAND_CHECK_MINUTES),
      MIN_MINUTES,
      MAX_MINUTES,
    ),
    periodicLocationMinutes: roundUpToStep(
      clamp(
        intervalOr(source.periodicLocationMinutes, DEFAULT_PERIODIC_LOCATION_MINUTES),
        PERIODIC_MIN_MINUTES,
        MAX_MINUTES,
      ),
      PERIODIC_STEP_MINUTES,
    ),
    eventSyncMinutes: clamp(
      intervalOr(source.eventSyncMinutes, DEFAULT_EVENT_SYNC_MINUTES),
      MIN_MINUTES,
      MAX_MINUTES,
    ),
  };
}

/**
 * Read the config doc's three keys. Firestore returns integers as JS numbers in the browser SDK,
 * so that is the production path; anything else — absent, a string, NaN, Infinity — falls back to
 * **that field's** default while the other two honoured keys survive.
 */
export function appConfigFrom(fields) {
  return normalizeAppConfig(fields);
}

function intervalOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundUpToStep(value, step) {
  return Math.ceil(value / step) * step;
}
