/**
 * The repo's `CallableOutcome` convention across the language boundary.
 *
 * The distinction that matters: a *definite* rejection is not the same as a call that never
 * completed. A transient failure must never render as "no data" — that is the whole reason
 * `listState` exists instead of a per-pane `if`.
 */

/** A definite success. `ok([])` is the only empty-list state in the app. */
export function ok(value) {
  return { ok: true, value };
}

/** A definite server rejection (bad code, expired, permission-denied). */
export function rejected(code, message) {
  return {
    ok: false,
    code: code == null ? "unknown" : String(code),
    message: message == null ? "" : String(message),
    transient: false,
  };
}

/** A call that never completed at all. Its `transient` flag is the only difference that matters. */
export function networkError(message) {
  return {
    ok: false,
    code: "network",
    message: message == null ? "Network error." : String(message),
    transient: true,
  };
}

/**
 * The render decision's non-DOM half.
 *
 * - no outcome yet (undefined/null) -> loading
 * - `ok(...)`, including `ok([])`    -> data
 * - every rejection, transient or not -> error
 *
 * A rejection never reaches a pane as data. This is pinned by tests because it is the one
 * mapping whose mistake looks like a healthy empty screen.
 */
export function listState(outcome) {
  if (outcome === undefined || outcome === null) return { kind: "loading" };
  if (outcome.ok === true) return { kind: "data" };
  return { kind: "error" };
}
