/**
 * Pure, dependency-free deadline/recovery state machine for Firestore one-shot reads.
 *
 * The modular Firebase JS SDK's snapshot-listener reads (`getDoc`/`getDocs`) have no client-side
 * deadline and can stay pending after an idle/backgrounded session leaves the WebChannel back
 * channel silently dead. Every screen awaits such a read before replacing its loading sentence, so
 * an unsettled read becomes a permanent loading state. This module bounds the wait, maps loss to
 * a transient deadline error, and gates one retry on a completed bounded connection reset. A
 * `deadline-exceeded` error thrown by the operation itself (for example the cache-served snapshot
 * refusal in `web/src/firebase.js`) is timeout-equivalent and gets the same recovery gate. The
 * browser/Firebase wiring lives in `web/src/firebase.js`; tests inject fake timers.
 */

export const FIRESTORE_READ_TIMEOUT_MILLIS = 20000;
export const FIRESTORE_READ_ATTEMPTS = 2;
export const FIRESTORE_READ_RECOVERY_TIMEOUT_MILLIS = 2000;
export const READ_TIMEOUT_CODE = "deadline-exceeded";

function defaultSetTimeout(callback, millis) {
  return globalThis.setTimeout(callback, millis);
}

function defaultClearTimeout(timerId) {
  globalThis.clearTimeout(timerId);
}

/** A deadline error carries only a code/name; `data/errors.js` owns the user-facing copy. */
export function createReadDeadlineError() {
  const error = new Error();
  error.name = "ReadDeadlineError";
  error.code = READ_TIMEOUT_CODE;
  return error;
}

/** True for this module's deadline error or any error carrying the same timeout code. */
function isReadDeadlineError(error) {
  return (
    error !== null &&
    (typeof error === "object" || typeof error === "function") &&
    error.code === READ_TIMEOUT_CODE
  );
}

/**
 * Race one operation against a bounded deadline. Resolves to `{ kind: "value", value }`,
 * `{ kind: "error", error }` or `{ kind: "timeout" }` and never rejects. Handlers are attached to
 * the operation promise before the race, so a late settlement after a timeout is ignored rather
 * than escaping as an unhandled rejection.
 */
export function runWithDeadline(
  operation,
  {
    timeoutMillis = FIRESTORE_READ_TIMEOUT_MILLIS,
    setTimeoutImpl = defaultSetTimeout,
    clearTimeoutImpl = defaultClearTimeout,
  } = {},
) {
  return new Promise((resolve) => {
    let settled = false;
    let timerId = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        clearTimeoutImpl(timerId);
        timerId = null;
      }
      resolve(result);
    };

    timerId = setTimeoutImpl(() => finish({ kind: "timeout" }), timeoutMillis);

    let pending;
    try {
      pending = Promise.resolve(operation());
    } catch (error) {
      finish({ kind: "error", error });
      return;
    }

    pending.then(
      (value) => finish({ kind: "value", value }),
      (error) => finish({ kind: "error", error }),
    );
  });
}

/**
 * Coalesce concurrent `trigger()` calls into one in-flight `run()` and one shared promise. The
 * latch clears on resolve, reject and when the `timeoutMillis` bound expires; on expiry,
 * `onAbandoned()` runs exactly once before `trigger()` rejects, so cleanup (for example
 * re-enabling Firestore network after a hung disable) still happens when `run()` never settles.
 * A late settlement of an abandoned `run()` is ignored and clears no newer latch.
 */
export function createSingleFlight({
  run,
  timeoutMillis = FIRESTORE_READ_RECOVERY_TIMEOUT_MILLIS,
  setTimeoutImpl = defaultSetTimeout,
  clearTimeoutImpl = defaultClearTimeout,
  onAbandoned = () => {},
} = {}) {
  let inFlight = null;

  function trigger() {
    if (inFlight !== null) return inFlight.promise;

    let resolveFlight;
    let rejectFlight;
    const promise = new Promise((resolve, reject) => {
      resolveFlight = resolve;
      rejectFlight = reject;
    });

    const latch = { promise };
    inFlight = latch;

    let settled = false;
    let timerId = null;

    const clearBoundTimer = () => {
      if (timerId !== null) {
        clearTimeoutImpl(timerId);
        timerId = null;
      }
    };

    const releaseLatch = () => {
      if (inFlight === latch) inFlight = null;
    };

    const settle = (value, isError) => {
      if (settled) return;
      settled = true;
      clearBoundTimer();
      releaseLatch();
      if (isError) rejectFlight(value);
      else resolveFlight(value);
    };

    timerId = setTimeoutImpl(() => {
      if (settled) return;
      settled = true;
      clearBoundTimer();
      releaseLatch();
      try {
        const cleanup = onAbandoned();
        if (cleanup !== null && cleanup !== undefined && typeof cleanup.then === "function") {
          cleanup.then(undefined, () => {});
        }
      } catch {
        // Cleanup is best-effort; it must never suppress the bound rejection.
      }
      rejectFlight(createReadDeadlineError());
    }, timeoutMillis);

    let result;
    try {
      result = run();
    } catch (error) {
      settle(error, true);
      return promise;
    }

    Promise.resolve(result).then(
      (value) => settle(value, false),
      (error) => settle(error, true),
    );

    return promise;
  }

  return { trigger };
}

/** True only for a Firestore snapshot served from cache; metadata-less aggregates are false. */
export function snapshotFromCache(snapshot) {
  if (snapshot === null || snapshot === undefined) return false;
  const metadata = snapshot.metadata;
  if (metadata === null || metadata === undefined) return false;
  return metadata.fromCache === true;
}

/**
 * Bound each operation attempt with `runWithDeadline`. A timeout, or a `deadline-exceeded` error
 * from the operation (including the cache-served snapshot throw in `web/src/firebase.js`), is
 * timeout-equivalent; every other result returns immediately and is never retried. On a timeout
 * one recovery is awaited: only a completed recovery permits another attempt; a rejected/throwing
 * recovery returns `{ kind: "timeout" }` without retrying because an offline read can resolve from
 * cache and would render empty/stale data. Recovery still runs after the final timeout so a manual
 * retry starts on a refreshed connection.
 */
export function createReadDeadlineRunner({
  setTimeoutImpl = defaultSetTimeout,
  clearTimeoutImpl = defaultClearTimeout,
  recoverConnection = async () => {},
  timeoutMillis = FIRESTORE_READ_TIMEOUT_MILLIS,
  attempts = FIRESTORE_READ_ATTEMPTS,
} = {}) {
  const maxAttempts = Number.isFinite(attempts) && attempts >= 1 ? Math.floor(attempts) : 1;

  return {
    async run(operation) {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const result = await runWithDeadline(operation, {
          timeoutMillis,
          setTimeoutImpl,
          clearTimeoutImpl,
        });
        const timedOut =
          result.kind === "timeout" || (result.kind === "error" && isReadDeadlineError(result.error));
        if (!timedOut) return result;

        try {
          await recoverConnection();
        } catch {
          return { kind: "timeout" };
        }
      }
      return { kind: "timeout" };
    },
  };
}
