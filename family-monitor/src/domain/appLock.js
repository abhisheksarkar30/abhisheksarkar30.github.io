/**
 * Pure web app-lock domain policy.
 *
 * No imports, no DOM, no browser storage, no network, no timers and no WebCrypto/WebAuthn globals.
 * The browser adapter (`src/data/appLock.js`) performs PBKDF2/WebAuthn/storage I/O and calls these
 * deterministic helpers so the PIN codec, native-matching lockout arithmetic, assertion byte/JSON
 * checks and lock-screen/gate models have one tested home under `jsc` and Node.
 *
 * The web lock is a device-local UI gate, not data encryption; Firestore rules remain the authority.
 */

export const APP_LOCK_PIN_SCHEME = "pbkdf2-sha256";
export const APP_LOCK_PBKDF2_ITERATIONS = 210000;
export const APP_LOCK_MAX_STORED_ITERATIONS = 5000000;
export const APP_LOCK_SALT_BYTES = 16;
export const APP_LOCK_KEY_BYTES = 32;

export const APP_LOCK_MIN_DIGITS = 4;
export const APP_LOCK_MAX_DIGITS = 12;

export const APP_LOCK_LOCKOUT_THRESHOLD = 5;
export const APP_LOCK_LOCKOUT_BASE_SECONDS = 30;
export const APP_LOCK_MAX_BACKOFF_SHIFT = 5;
export const APP_LOCK_LOCKOUT_MAX_SECONDS = 900;

export const APP_LOCK_HEADING = "App locked";
export const APP_LOCK_HINT = "Enter your PIN to unlock Family Monitor.";

export const APP_LOCK_EMPTY_MESSAGE = "PIN can't be empty.";
export const APP_LOCK_DIGITS_MESSAGE = "Use digits only.";
export const APP_LOCK_MIN_DIGITS_MESSAGE = "Use at least 4 digits.";
export const APP_LOCK_MAX_DIGITS_MESSAGE = "Use at most 12 digits.";
export const APP_LOCK_MISMATCH_MESSAGE = "PINs don't match. Try again.";
export const APP_LOCK_INCORRECT_MESSAGE = "That PIN isn't right.";
export const APP_LOCK_BIOMETRIC_FAILED_MESSAGE = "Biometric unlock didn't confirm. Use your PIN.";
export const APP_LOCK_CORRUPT_MESSAGE = "App lock data is damaged. Sign out and reset app lock.";
export const APP_LOCK_UNAVAILABLE_MESSAGE =
  "App lock isn't available in this browser — storage is blocked or unreadable.";
export const APP_LOCK_STORAGE_FAILED_MESSAGE = "Couldn't save the app lock in this browser.";

export const APP_LOCK_UNLOCK_LABEL = "Unlock";
export const APP_LOCK_UNLOCKING_LABEL = "Unlocking…";
export const APP_LOCK_BIOMETRIC_UNLOCK_LABEL = "Unlock with biometrics or device unlock";
export const APP_LOCK_BIOMETRIC_SETUP_LABEL = "Set up biometric unlock";
export const APP_LOCK_BIOMETRIC_REMOVE_LABEL = "Remove biometric unlock";
export const APP_LOCK_RESET_LABEL = "Sign out and reset app lock";

/**
 * Validate a new PIN and its confirmation. Returns "" when valid, else the first matching message.
 * Never includes the entered PIN or any part of it.
 */
export function validateNewPin(pin, confirmPin) {
  if (typeof pin !== "string" || pin === "") return APP_LOCK_EMPTY_MESSAGE;
  if (!/^[0-9]+$/.test(pin)) return APP_LOCK_DIGITS_MESSAGE;
  if (pin.length < APP_LOCK_MIN_DIGITS) return APP_LOCK_MIN_DIGITS_MESSAGE;
  if (pin.length > APP_LOCK_MAX_DIGITS) return APP_LOCK_MAX_DIGITS_MESSAGE;
  if (typeof confirmPin !== "string" || pin !== confirmPin) return APP_LOCK_MISMATCH_MESSAGE;
  return "";
}

/** Build the self-describing stored PIN string: scheme$iterations$salt-b64$hash-b64. */
export function formatStoredPin({
  iterations = APP_LOCK_PBKDF2_ITERATIONS,
  saltBase64,
  hashBase64,
} = {}) {
  return `${APP_LOCK_PIN_SCHEME}$${iterations}$${saltBase64}$${hashBase64}`;
}

/**
 * Parse a stored PIN string. Malformed input returns null so the adapter fails closed upstream.
 * The iterations field must be a canonical base-10 integer in 1..APP_LOCK_MAX_STORED_ITERATIONS.
 */
export function parseStoredPin(stored) {
  if (typeof stored !== "string") return null;
  const fields = stored.split("$");
  if (fields.length !== 4) return null;
  const [scheme, iterationText, saltBase64, hashBase64] = fields;
  if (scheme !== APP_LOCK_PIN_SCHEME) return null;
  if (!/^[1-9][0-9]*$/.test(iterationText)) return null;
  const iterations = Number(iterationText);
  if (!Number.isInteger(iterations) || iterations < 1) return null;
  if (iterations > APP_LOCK_MAX_STORED_ITERATIONS) return null;
  const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!base64Pattern.test(saltBase64)) return null;
  if (!base64Pattern.test(hashBase64)) return null;
  return { iterations, saltBase64, hashBase64 };
}

/** Lockout backoff in seconds: 30 * 2^clamp(attempts - 5, 0, 5), capped at 900 s. */
export function backoffSeconds(attempts) {
  const shift = Math.min(Math.max(attempts - APP_LOCK_LOCKOUT_THRESHOLD, 0), APP_LOCK_MAX_BACKOFF_SHIFT);
  return Math.min(APP_LOCK_LOCKOUT_BASE_SECONDS * 2 ** shift, APP_LOCK_LOCKOUT_MAX_SECONDS);
}

/** Attempts left before the next failure locks the screen, clamped at 0. */
export function remainingAttempts(failedAttempts) {
  return Math.max(0, APP_LOCK_LOCKOUT_THRESHOLD - failedAttempts);
}

/**
 * Normalize stored lockout fields: only non-negative finite numbers survive, everything else
 * (missing, null, arrays, negative, NaN, strings, objects) becomes 0.
 */
export function normalizeLockoutState(raw) {
  const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const keep = (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
  return {
    failedAttempts: keep(source.failedAttempts),
    lockoutUntilMillis: keep(source.lockoutUntilMillis),
  };
}

/** Strict `>` boundary: a lockout that ends exactly at now is no longer active. */
export function isLockedOut(lockoutUntilMillis, nowMillis) {
  return Number(lockoutUntilMillis) > Number(nowMillis);
}

/** Remaining lockout time in milliseconds, clamped at 0. */
export function lockoutRemainingMillis(lockoutUntilMillis, nowMillis) {
  return Math.max(0, Number(lockoutUntilMillis) - Number(nowMillis));
}

/** Clear both lockout fields after a successful PIN or biometric unlock. */
export function recordLockoutSuccess() {
  return { failedAttempts: 0, lockoutUntilMillis: 0 };
}

/**
 * Record one failed PIN attempt. Increments `failedAttempts` first and never consults lockout
 * expiry, so attempts never reset when a lockout lapses (matching Android/iOS). The decision is
 * `{ kind: "incorrect" }` below the threshold and `{ kind: "lockedOut", retryAfterSeconds }` at or
 * above it, with `lockoutUntilMillis = nowMillis + retryAfterSeconds * 1000`.
 */
export function recordLockoutFailure(state, nowMillis) {
  const normalized = normalizeLockoutState(state);
  const failedAttempts = normalized.failedAttempts + 1;
  const nextState = {
    failedAttempts,
    lockoutUntilMillis: normalized.lockoutUntilMillis,
  };
  if (failedAttempts < APP_LOCK_LOCKOUT_THRESHOLD) {
    return { state: nextState, decision: { kind: "incorrect" } };
  }
  const retryAfterSeconds = backoffSeconds(failedAttempts);
  nextState.lockoutUntilMillis = Number(nowMillis) + retryAfterSeconds * 1000;
  return { state: nextState, decision: { kind: "lockedOut", retryAfterSeconds } };
}

/** Accessible PIN field label. Locked out always shows plain "PIN". */
export function pinFieldLabel(remaining, lockedOut) {
  if (lockedOut === true) return "PIN";
  if (remaining <= 1) return "PIN (last attempt before lockout)";
  return `PIN (${remaining} attempts left)`;
}

/** Lockout copy with the countdown seconds. */
export function lockoutMessage(retryAfterSeconds) {
  return `Too many attempts. Try again in ${retryAfterSeconds} seconds.`;
}

/**
 * Validate a WebAuthn assertion's clientDataJSON.
 *
 * Contract (v3 F1.3): `expectedChallenge` is the **unpadded base64url string** (RFC 4648 §5,
 * URL-safe `-`/`_` alphabet, no `=`) of the same challenge bytes passed as `options.challenge` to
 * `credentials.get`; `clientDataJSON.challenge` is that base64url encoding, not raw bytes. This
 * helper performs no encoding of its own and returns `false` for a raw Uint8Array, standard base64
 * or padded base64, so callers must pass the unpadded base64url string.
 */
export function validateAssertionClientData(clientDataJson, options = {}) {
  const { expectedChallenge, expectedOrigin } = options ?? {};
  if (typeof clientDataJson !== "string") return false;
  if (typeof expectedChallenge !== "string" || typeof expectedOrigin !== "string") return false;
  if (!/^[A-Za-z0-9_-]+$/.test(expectedChallenge)) return false;
  let parsed;
  try {
    parsed = JSON.parse(clientDataJson);
  } catch {
    return false;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  return (
    parsed.type === "webauthn.get" &&
    parsed.challenge === expectedChallenge &&
    parsed.origin === expectedOrigin &&
    parsed.crossOrigin !== true
  );
}

/** Coerce a Uint8Array or array-like numeric byte list into a Uint8Array, else null. */
function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value === null || typeof value !== "object") return null;
  const length = value.length;
  if (typeof length !== "number" || !Number.isInteger(length) || length < 0) return null;
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    const byte = value[index];
    if (typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255) return null;
    bytes[index] = byte;
  }
  return bytes;
}

/**
 * Validate WebAuthn authenticator data flags: at least 37 bytes, optional 32-byte rpIdHash match
 * against bytes 0..31, and the flags byte at index 32 carries both UP (0x01) and UV (0x04).
 */
export function validateAuthenticatorFlags(authenticatorData, options = {}) {
  const bytes = asBytes(authenticatorData);
  if (bytes === null || bytes.length < 37) return false;
  const { rpIdHash } = options ?? {};
  if (rpIdHash !== undefined) {
    const expected = asBytes(rpIdHash);
    if (expected === null || expected.length !== 32) return false;
    for (let index = 0; index < 32; index += 1) {
      if (bytes[index] !== expected[index]) return false;
    }
  }
  const flags = bytes[32];
  return (flags & 0x01) !== 0 && (flags & 0x04) !== 0;
}

/**
 * Convert a WebAuthn ECDSA P-256 DER signature into the raw 64-byte `r || s` form WebCrypto's
 * `verify` expects. Returns null for malformed/negative/overlong/truncated/trailing-byte input.
 */
export function derEcdsaSignatureToRaw(signature) {
  const bytes = asBytes(signature);
  if (bytes === null || bytes.length < 2) return null;
  if (bytes[0] !== 0x30) return null;
  const sequenceLength = bytes[1];
  if ((sequenceLength & 0x80) !== 0) return null;
  if (2 + sequenceLength !== bytes.length) return null;

  const total = bytes.length;
  const readInteger = (cursor) => {
    if (cursor + 1 >= total || bytes[cursor] !== 0x02) return null;
    const length = bytes[cursor + 1];
    if (length === 0 || (length & 0x80) !== 0) return null;
    const start = cursor + 2;
    const end = start + length;
    if (end > total) return null;
    let valueStart = start;
    if ((bytes[valueStart] & 0x80) !== 0) return null; // negative: high bit set without a leading 0x00
    if (bytes[valueStart] === 0x00) {
      if (length <= 1) return null;
      valueStart += 1;
    }
    const valueLength = end - valueStart;
    if (valueLength < 1 || valueLength > 32) return null;
    return { start: valueStart, length: valueLength, next: end };
  };

  const r = readInteger(2);
  if (r === null) return null;
  const s = readInteger(r.next);
  if (s === null) return null;
  if (s.next !== total) return null;

  const raw = new Uint8Array(APP_LOCK_KEY_BYTES * 2);
  raw.set(bytes.subarray(r.start, r.start + r.length), 32 - r.length);
  raw.set(bytes.subarray(s.start, s.start + s.length), 64 - s.length);
  return raw;
}

/** Pure lock-screen presentation model. */
export function lockScreenModel(state = {}) {
  const {
    status = "disabled",
    lockedOut = false,
    lockoutRemainingMillis = 0,
    remainingAttempts: attemptsLeft = APP_LOCK_LOCKOUT_THRESHOLD,
    hasBiometric = false,
    biometricEligible = false,
    busy = false,
    errorMessage = "",
  } = state ?? {};
  const errorText = typeof errorMessage === "string" ? errorMessage : "";

  if (status === "enabled") {
    const showBiometric = !lockedOut && hasBiometric === true && biometricEligible === true;
    return {
      status,
      showPinForm: true,
      pinLabel: pinFieldLabel(attemptsLeft, lockedOut),
      pinDisabled: lockedOut === true || busy === true,
      showBiometric,
      biometricLabel: showBiometric ? APP_LOCK_BIOMETRIC_UNLOCK_LABEL : "",
      lockoutText: lockedOut ? lockoutMessage(Math.ceil(lockoutRemainingMillis / 1000)) : "",
      errorText,
      resetLabel: APP_LOCK_RESET_LABEL,
      heading: APP_LOCK_HEADING,
      hint: APP_LOCK_HINT,
    };
  }

  if (status === "corrupt") {
    return {
      status,
      showPinForm: false,
      pinLabel: "",
      pinDisabled: true,
      showBiometric: false,
      biometricLabel: "",
      lockoutText: "",
      errorText,
      resetLabel: APP_LOCK_RESET_LABEL,
      heading: APP_LOCK_HEADING,
      hint: APP_LOCK_CORRUPT_MESSAGE,
    };
  }

  return {
    status,
    showPinForm: false,
    pinLabel: "",
    pinDisabled: true,
    showBiometric: false,
    biometricLabel: "",
    lockoutText: "",
    errorText,
    resetLabel: "",
    heading: "",
    hint: status === "unavailable" ? APP_LOCK_UNAVAILABLE_MESSAGE : "",
  };
}

/**
 * Whether the signed-in app must render the lock gate. A corrupt record always gates (fail closed
 * with the reset escape); `disabled`/`unavailable` never gate; `enabled` releases only on
 * `unlocked: true`.
 */
export function appLockGateRequired(state = {}) {
  const { status, unlocked } = state ?? {};
  return status === "corrupt" || (status === "enabled" && unlocked !== true);
}

/** Whether a visibility/pagehide transition should clear the session-unlocked flag. */
export function shouldLockOnHide(state = {}) {
  const { visibilityState, authStatus, lockStatus } = state ?? {};
  return (
    visibilityState === "hidden" &&
    authStatus === "signedIn" &&
    (lockStatus === "enabled" || lockStatus === "corrupt")
  );
}
