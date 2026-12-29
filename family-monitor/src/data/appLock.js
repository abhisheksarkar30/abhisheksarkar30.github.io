/**
 * Browser app-lock adapter: localStorage v1 config, WebCrypto PBKDF2 verification and optional
 * WebAuthn platform-authenticator verification.
 *
 * The web lock is a device-local UI gate, not data encryption. Nothing here is written to
 * Firestore; the only stored secret is the self-describing PBKDF2 hash string under
 * `family-monitor-web-app-lock`. Every storage access and browser API call is guarded so a
 * refusing browser maps to a sealed outcome, never an uncaught throw.
 */
import { ok, rejected } from "../domain/outcome.js";
import {
  APP_LOCK_BIOMETRIC_FAILED_MESSAGE,
  APP_LOCK_CORRUPT_MESSAGE,
  APP_LOCK_INCORRECT_MESSAGE,
  APP_LOCK_KEY_BYTES,
  APP_LOCK_PBKDF2_ITERATIONS,
  APP_LOCK_SALT_BYTES,
  APP_LOCK_STORAGE_FAILED_MESSAGE,
  APP_LOCK_UNAVAILABLE_MESSAGE,
  derEcdsaSignatureToRaw,
  formatStoredPin,
  isLockedOut,
  lockoutMessage,
  lockoutRemainingMillis,
  normalizeLockoutState,
  parseStoredPin,
  recordLockoutFailure,
  recordLockoutSuccess,
  validateAssertionClientData,
  validateAuthenticatorFlags,
  validateNewPin,
} from "../domain/appLock.js";

const STORAGE_KEY = "family-monitor-web-app-lock";
const CONFIG_VERSION = 1;
const ZERO_LOCKOUT = Object.freeze({ failedAttempts: 0, lockoutUntilMillis: 0 });
const EMPTY_SNAPSHOT_LOCKOUT = Object.freeze({ failedAttempts: 0, lockoutUntilMillis: 0 });

const APP_LOCK_ALREADY_ENABLED_MESSAGE = "App lock is already on.";
const APP_LOCK_NOT_ENABLED_MESSAGE = "App lock isn't turned on.";
const APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE =
  "Secure PIN verification isn't available in this browser.";
const APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE =
  "Biometric unlock isn't available on this browser or device.";
const APP_LOCK_BIOMETRIC_CANCELLED_MESSAGE = "Biometric setup was cancelled.";
const APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE =
  "Biometric setup didn't complete. Try again or use your PIN.";

/** Module-local overlay so a refused lockout write still advances lockout until reload. */
let pendingLockout = null;
const listeners = new Set();

function storage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function cryptoObject() {
  if (typeof crypto === "undefined" || crypto === null) return null;
  return crypto;
}

function subtleAvailable() {
  const cryptoValue = cryptoObject();
  return (
    cryptoValue !== null &&
    cryptoValue.subtle !== undefined &&
    cryptoValue.subtle !== null
  );
}

function webCryptoAvailable() {
  const cryptoValue = cryptoObject();
  return (
    subtleAvailable() &&
    typeof cryptoValue.getRandomValues === "function"
  );
}

function parseBiometric(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.credentialId !== "string" || raw.credentialId === "") return null;
  if (typeof raw.publicKeySpki !== "string" || raw.publicKeySpki === "") return null;
  const transports = [];
  if (Array.isArray(raw.transports)) {
    for (const transport of raw.transports) {
      if (
        typeof transport === "string" &&
        transport !== "" &&
        !transports.includes(transport)
      ) {
        transports.push(transport);
      }
    }
  }
  return {
    credentialId: raw.credentialId,
    publicKeySpki: raw.publicKeySpki,
    transports,
  };
}

function readStoredRecord() {
  const store = storage();
  if (store === null || store === undefined) return { kind: "unavailable" };
  let raw;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return { kind: "unavailable" };
  }
  if (raw === null || raw === undefined) return { kind: "disabled" };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "corrupt" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "corrupt" };
  }
  if (parsed.version !== CONFIG_VERSION) return { kind: "corrupt" };
  if (typeof parsed.pin !== "string" || parseStoredPin(parsed.pin) === null) {
    return { kind: "corrupt" };
  }
  return {
    kind: "enabled",
    record: {
      version: CONFIG_VERSION,
      pin: parsed.pin,
      lockout: normalizeLockoutState({
        failedAttempts: parsed.failedAttempts,
        lockoutUntilMillis: parsed.lockoutUntilMillis,
      }),
      biometric: parseBiometric(parsed.biometric),
    },
  };
}

function emptySnapshot(status) {
  return {
    status,
    pinStored: null,
    lockout: { ...EMPTY_SNAPSHOT_LOCKOUT },
    biometric: null,
  };
}

function effectiveLockout(storedLockout) {
  return pendingLockout === null
    ? storedLockout
    : normalizeLockoutState(pendingLockout);
}

/**
 * Sync snapshot of the app-lock record. Never throws. Only a present record can fail closed:
 * unreadable/absent storage is `unavailable`, absent key is `disabled`, and a present but invalid
 * record is `corrupt`.
 */
export function readAppLockState() {
  const stored = readStoredRecord();
  if (stored.kind === "unavailable") return emptySnapshot("unavailable");
  if (stored.kind === "disabled") return emptySnapshot("disabled");
  if (stored.kind === "corrupt") return emptySnapshot("corrupt");
  return {
    status: "enabled",
    pinStored: stored.record.pin,
    lockout: effectiveLockout(stored.record.lockout),
    biometric: stored.record.biometric,
  };
}

function writeRecord(record) {
  const store = storage();
  if (store === null || store === undefined) return false;
  try {
    store.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: CONFIG_VERSION,
        pin: record.pin,
        failedAttempts: record.lockout.failedAttempts,
        lockoutUntilMillis: record.lockout.lockoutUntilMillis,
        biometric: record.biometric,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function persistLockout(record, nextLockout) {
  const normalized = normalizeLockoutState(nextLockout);
  const updated = { ...record, lockout: normalized };
  const written = writeRecord(updated);
  if (written) {
    pendingLockout = null;
  } else {
    pendingLockout = {
      failedAttempts: normalized.failedAttempts,
      lockoutUntilMillis: normalized.lockoutUntilMillis,
    };
  }
  return updated;
}

function emit() {
  const snapshot = readAppLockState();
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshot);
    } catch {
      // A listener must not break the adapter or suppress a successful mutation.
    }
  }
}

/** Subscribe to successful lock mutations. Returns an unsubscribe function. */
export function subscribeAppLock(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function nonEnabledRejection(stored) {
  if (stored.kind === "unavailable") {
    return rejected("storage-failed", APP_LOCK_UNAVAILABLE_MESSAGE);
  }
  if (stored.kind === "disabled") {
    return rejected("not-enabled", APP_LOCK_NOT_ENABLED_MESSAGE);
  }
  return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);
}

function utf8Bytes(text) {
  try {
    if (typeof TextEncoder === "undefined") return new Uint8Array(0);
    return new TextEncoder().encode(typeof text === "string" ? text : String(text ?? ""));
  } catch {
    return new Uint8Array(0);
  }
}

function utf8Text(bytes) {
  try {
    if (typeof TextDecoder === "undefined") return "";
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function encodeBase64(bytes, alphabet, padded) {
  const input =
    bytes instanceof Uint8Array
      ? bytes
      : bytes === null || bytes === undefined
        ? new Uint8Array(0)
        : new Uint8Array(bytes);
  let output = "";
  let index = 0;
  while (index + 2 < input.length) {
    const chunk = (input[index] << 16) | (input[index + 1] << 8) | input[index + 2];
    output +=
      alphabet[(chunk >> 18) & 63] +
      alphabet[(chunk >> 12) & 63] +
      alphabet[(chunk >> 6) & 63] +
      alphabet[chunk & 63];
    index += 3;
  }
  const remaining = input.length - index;
  if (remaining === 1) {
    const chunk = input[index] << 16;
    output += alphabet[(chunk >> 18) & 63] + alphabet[(chunk >> 12) & 63];
    if (padded) output += "==";
  } else if (remaining === 2) {
    const chunk = (input[index] << 16) | (input[index + 1] << 8);
    output +=
      alphabet[(chunk >> 18) & 63] +
      alphabet[(chunk >> 12) & 63] +
      alphabet[(chunk >> 6) & 63];
    if (padded) output += "=";
  }
  return output;
}

function base64(bytes) {
  return encodeBase64(bytes, BASE64_ALPHABET, true);
}

function base64url(bytes) {
  return encodeBase64(bytes, BASE64URL_ALPHABET, false);
}

function decodeWithAlphabet(text, alphabet) {
  if (typeof text !== "string" || text === "") return null;
  const lookup = new Map();
  for (let index = 0; index < alphabet.length; index += 1) {
    lookup.set(alphabet[index], index);
  }
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = lookup.get(char);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function decodeBase64(text) {
  if (typeof text !== "string") return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const unpadded = text.replace(/=+$/, "");
  if (unpadded === "" || unpadded.length % 4 === 1) return null;
  return decodeWithAlphabet(unpadded, BASE64_ALPHABET);
}

function decodeBase64url(text) {
  if (typeof text !== "string") return null;
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  if (text.length % 4 === 1) return null;
  return decodeWithAlphabet(text, BASE64URL_ALPHABET);
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function sha256Bytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest);
}

function constantTimeEqual(bytesA, bytesB) {
  if (!(bytesA instanceof Uint8Array) || !(bytesB instanceof Uint8Array)) return false;
  if (bytesA.length !== bytesB.length) return false;
  let difference = 0;
  for (let index = 0; index < bytesA.length; index += 1) {
    difference |= bytesA[index] ^ bytesB[index];
  }
  return difference === 0;
}

function decodeStoredPin(stored) {
  const parsed = parseStoredPin(stored);
  if (parsed === null) return null;
  const salt = decodeBase64(parsed.saltBase64);
  const hash = decodeBase64(parsed.hashBase64);
  if (salt === null || hash === null) return null;
  return { iterations: parsed.iterations, salt, hash };
}

async function derivePinHash(pin, salt, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    utf8Bytes(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt,
      iterations,
    },
    keyMaterial,
    APP_LOCK_KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function concatBytes(first, second) {
  const left = first instanceof Uint8Array ? first : new Uint8Array(first);
  const right = second instanceof Uint8Array ? second : new Uint8Array(second);
  const combined = new Uint8Array(left.length + right.length);
  combined.set(left, 0);
  combined.set(right, left.length);
  return combined;
}

async function verifyAssertionSignature(publicKeySpki, signatureDer, signedData) {
  try {
    const spkiBytes = decodeBase64(publicKeySpki);
    if (spkiBytes === null) return false;
    const rawSignature = derEcdsaSignatureToRaw(signatureDer);
    if (rawSignature === null || rawSignature.length !== 64) return false;
    const key = await crypto.subtle.importKey(
      "spki",
      spkiBytes,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return (
      (await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        rawSignature,
        signedData,
      )) === true
    );
  } catch {
    return false;
  }
}

function isBiometricCancellation(error) {
  if (error === null || error === undefined) return false;
  const name = typeof error.name === "string" ? error.name : "";
  return name === "NotAllowedError" || name === "AbortError";
}

/** Enable a new PIN when no lock record exists. */
export async function enableAppLock({ pin, confirmPin } = {}) {
  const validationMessage = validateNewPin(pin, confirmPin);
  if (validationMessage !== "") return rejected("invalid-pin", validationMessage);

  const stored = readStoredRecord();
  if (stored.kind === "unavailable") {
    return rejected("storage-failed", APP_LOCK_UNAVAILABLE_MESSAGE);
  }
  if (stored.kind === "corrupt") return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);
  if (stored.kind === "enabled") {
    return rejected("already-enabled", APP_LOCK_ALREADY_ENABLED_MESSAGE);
  }
  if (!webCryptoAvailable()) {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }

  try {
    const salt = randomBytes(APP_LOCK_SALT_BYTES);
    const hash = await derivePinHash(pin, salt, APP_LOCK_PBKDF2_ITERATIONS);
    const storedPin = formatStoredPin({
      saltBase64: base64(salt),
      hashBase64: base64(hash),
    });
    const record = {
      version: CONFIG_VERSION,
      pin: storedPin,
      lockout: { ...ZERO_LOCKOUT },
      biometric: null,
    };
    if (!writeRecord(record)) {
      return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
    }
    pendingLockout = null;
    emit();
    return ok(true);
  } catch {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
}

/**
 * Verify an entered PIN. Checks classification and live lockout before deriving, uses the stored
 * iterations/salt, compares in constant time, and advances/clears lockout state on every outcome.
 */
export async function verifyAppLockPin(pin) {
  const stored = readStoredRecord();
  if (stored.kind !== "enabled") return nonEnabledRejection(stored);

  const record = stored.record;
  const lockout = effectiveLockout(record.lockout);
  const now = Date.now();
  if (isLockedOut(lockout.lockoutUntilMillis, now)) {
    const remaining = lockoutRemainingMillis(lockout.lockoutUntilMillis, now);
    return rejected("locked-out", lockoutMessage(Math.ceil(remaining / 1000)));
  }
  if (!subtleAvailable()) {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
  const decoded = decodeStoredPin(record.pin);
  if (decoded === null) return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);

  let derived;
  try {
    derived = await derivePinHash(
      typeof pin === "string" ? pin : "",
      decoded.salt,
      decoded.iterations,
    );
  } catch {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }

  if (constantTimeEqual(derived, decoded.hash)) {
    persistLockout(record, recordLockoutSuccess());
    return ok(true);
  }

  const { state: nextLockout, decision } = recordLockoutFailure(lockout, Date.now());
  persistLockout(record, nextLockout);
  if (decision.kind === "lockedOut") {
    return rejected("locked-out", lockoutMessage(decision.retryAfterSeconds));
  }
  return rejected("incorrect-pin", APP_LOCK_INCORRECT_MESSAGE);
}

/** Change the PIN after verifying the current PIN through the same lockout-checked path. */
export async function changeAppLockPin({ currentPin, newPin, confirmPin } = {}) {
  const validationMessage = validateNewPin(newPin, confirmPin);
  if (validationMessage !== "") return rejected("invalid-pin", validationMessage);

  const verified = await verifyAppLockPin(currentPin);
  if (!verified.ok) return verified;

  const stored = readStoredRecord();
  if (stored.kind !== "enabled") return nonEnabledRejection(stored);
  if (!webCryptoAvailable()) {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }

  try {
    const salt = randomBytes(APP_LOCK_SALT_BYTES);
    const hash = await derivePinHash(newPin, salt, APP_LOCK_PBKDF2_ITERATIONS);
    const storedPin = formatStoredPin({
      saltBase64: base64(salt),
      hashBase64: base64(hash),
    });
    const nextRecord = {
      ...stored.record,
      pin: storedPin,
      lockout: recordLockoutSuccess(),
      biometric: stored.record.biometric,
    };
    if (!writeRecord(nextRecord)) {
      return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
    }
    pendingLockout = null;
    emit();
    return ok(true);
  } catch {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
}

/** Turn the lock off after verifying the current PIN. */
export async function disableAppLock({ currentPin } = {}) {
  const verified = await verifyAppLockPin(currentPin);
  if (!verified.ok) return verified;

  const store = storage();
  if (store === null || store === undefined) {
    return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
  }
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
  }
  pendingLockout = null;
  emit();
  return ok(true);
}

/** Remove the stored lock record unconditionally (used only after a successful sign-out). */
export function clearAppLockState() {
  const store = storage();
  if (store === null || store === undefined) {
    return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
  }
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
  }
  pendingLockout = null;
  emit();
  return ok(true);
}

/** Live platform-authenticator eligibility for the WebAuthn biometric option. */
export async function isBiometricEligible() {
  try {
    if (globalThis.isSecureContext === false) return false;
    if (typeof PublicKeyCredential === "undefined" || PublicKeyCredential === null) {
      return false;
    }
    if (
      typeof navigator === "undefined" ||
      navigator === null ||
      navigator.credentials === undefined ||
      navigator.credentials === null
    ) {
      return false;
    }
    if (
      typeof crypto === "undefined" ||
      crypto === null ||
      crypto.subtle === undefined ||
      crypto.subtle === null
    ) {
      return false;
    }
    if (
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== "function"
    ) {
      return false;
    }
    const available =
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return available === true;
  } catch {
    return false;
  }
}

/** Enroll a platform-authenticator credential after the PIN exists. */
export async function enrollBiometric() {
  const stored = readStoredRecord();
  if (stored.kind !== "enabled") return nonEnabledRejection(stored);
  const record = stored.record;
  if (typeof record.pin !== "string" || parseStoredPin(record.pin) === null) {
    return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);
  }
  if (!webCryptoAvailable()) {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
  if ((await isBiometricEligible()) !== true) {
    return rejected("biometric-unavailable", APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE);
  }
  if (
    typeof navigator === "undefined" ||
    navigator === null ||
    navigator.credentials === undefined ||
    navigator.credentials === null ||
    typeof navigator.credentials.create !== "function"
  ) {
    return rejected("biometric-unavailable", APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE);
  }

  let credential;
  try {
    const challengeBytes = randomBytes(32);
    const userHandle = randomBytes(16);
    credential = await navigator.credentials.create({
      publicKey: {
        challenge: challengeBytes,
        rp: { id: location.hostname, name: "Family Monitor" },
        user: {
          id: userHandle,
          name: "Family Monitor app lock",
          displayName: "Family Monitor app lock",
        },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "discouraged",
        },
        attestation: "none",
        timeout: 60000,
      },
    });
  } catch (error) {
    if (isBiometricCancellation(error)) {
      return rejected("biometric-cancelled", APP_LOCK_BIOMETRIC_CANCELLED_MESSAGE);
    }
    return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
  }

  try {
    if (
      credential === null ||
      credential === undefined ||
      credential.response === null ||
      credential.response === undefined
    ) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
    }
    if (typeof credential.response.getPublicKey !== "function") {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
    }
    const spki = credential.response.getPublicKey();
    if (spki === null || spki === undefined) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
    }
    if (credential.rawId === null || credential.rawId === undefined) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
    }
    const credentialId = base64url(new Uint8Array(credential.rawId));
    const publicKeySpki = base64(new Uint8Array(spki));
    if (credentialId === "" || publicKeySpki === "") {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
    }
    const transports = [];
    if (typeof credential.response.getTransports === "function") {
      const rawTransports = credential.response.getTransports();
      if (Array.isArray(rawTransports)) {
        for (const transport of rawTransports) {
          if (
            typeof transport === "string" &&
            transport !== "" &&
            !transports.includes(transport)
          ) {
            transports.push(transport);
          }
        }
      }
    }
    const nextRecord = {
      ...record,
      biometric: { credentialId, publicKeySpki, transports },
    };
    if (!writeRecord(nextRecord)) {
      return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
    }
    emit();
    return ok(true);
  } catch {
    return rejected("biometric-failed", APP_LOCK_BIOMETRIC_SETUP_FAILED_MESSAGE);
  }
}

/** Remove the stored biometric credential while preserving the PIN and lockout state. */
export function disableBiometric() {
  const stored = readStoredRecord();
  if (stored.kind !== "enabled") return nonEnabledRejection(stored);
  const nextRecord = { ...stored.record, biometric: null };
  if (!writeRecord(nextRecord)) {
    return rejected("storage-failed", APP_LOCK_STORAGE_FAILED_MESSAGE);
  }
  emit();
  return ok(true);
}

/**
 * Verify a WebAuthn assertion locally: lockout gate, live eligibility, challenge/origin/type,
 * UP+UV flags and rpIdHash, then ECDSA P-256 signature over authenticatorData||SHA-256(clientData).
 * A failed/cancelled prompt returns `biometric-failed` without incrementing PIN attempts.
 */
export async function verifyWithBiometric() {
  const stored = readStoredRecord();
  if (stored.kind !== "enabled") return nonEnabledRejection(stored);
  const record = stored.record;
  if (record.biometric === null) {
    return rejected("biometric-unavailable", APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE);
  }

  const lockout = effectiveLockout(record.lockout);
  const now = Date.now();
  if (isLockedOut(lockout.lockoutUntilMillis, now)) {
    const remaining = lockoutRemainingMillis(lockout.lockoutUntilMillis, now);
    return rejected("locked-out", lockoutMessage(Math.ceil(remaining / 1000)));
  }
  if ((await isBiometricEligible()) !== true) {
    return rejected("biometric-unavailable", APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE);
  }
  if (!webCryptoAvailable()) {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
  if (
    typeof navigator === "undefined" ||
    navigator === null ||
    navigator.credentials === undefined ||
    navigator.credentials === null ||
    typeof navigator.credentials.get !== "function"
  ) {
    return rejected("biometric-unavailable", APP_LOCK_BIOMETRIC_UNAVAILABLE_MESSAGE);
  }

  let assertion;
  let challengeBytes;
  try {
    challengeBytes = randomBytes(32);
  } catch {
    return rejected("crypto-unavailable", APP_LOCK_CRYPTO_UNAVAILABLE_MESSAGE);
  }
  const expectedChallenge = base64url(challengeBytes);
  const credentialIdBytes = decodeBase64url(record.biometric.credentialId);
  if (credentialIdBytes === null) {
    return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);
  }
  try {
    const transports = record.biometric.transports;
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge: challengeBytes,
        rpId: location.hostname,
        allowCredentials: [
          { type: "public-key", id: credentialIdBytes, transports },
        ],
        userVerification: "required",
        timeout: 60000,
      },
    });
  } catch {
    return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
  }

  try {
    if (
      assertion === null ||
      assertion === undefined ||
      assertion.response === null ||
      assertion.response === undefined
    ) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
    }
    // 1. clientDataJSON: type, unpadded-base64url challenge string, origin, not cross-origin.
    const clientDataJsonText = utf8Text(new Uint8Array(assertion.response.clientDataJSON));
    if (
      !validateAssertionClientData(clientDataJsonText, {
        expectedChallenge,
        expectedOrigin: location.origin,
      })
    ) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
    }

    // 2. authenticatorData: UP+UV flags and rpIdHash for this hostname.
    const authenticatorDataBytes = new Uint8Array(assertion.response.authenticatorData);
    const rpIdHash = await sha256Bytes(utf8Bytes(location.hostname));
    if (!validateAuthenticatorFlags(authenticatorDataBytes, { rpIdHash })) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
    }

    // 3. signedData = authenticatorData || SHA-256(clientDataJSON bytes).
    const clientDataJsonBytes = utf8Bytes(clientDataJsonText);
    const signedData = concatBytes(
      authenticatorDataBytes,
      await sha256Bytes(clientDataJsonBytes),
    );

    // 4. Local ECDSA P-256 signature verification (WebAuthn returns DER, WebCrypto wants r||s).
    const signatureBytes = new Uint8Array(assertion.response.signature);
    const signatureValid = await verifyAssertionSignature(
      record.biometric.publicKeySpki,
      signatureBytes,
      signedData,
    );
    if (signatureValid !== true) {
      return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
    }
  } catch {
    return rejected("biometric-failed", APP_LOCK_BIOMETRIC_FAILED_MESSAGE);
  }

  const latest = readStoredRecord();
  if (latest.kind !== "enabled") return nonEnabledRejection(latest);
  if (typeof latest.record.pin !== "string" || parseStoredPin(latest.record.pin) === null) {
    return rejected("corrupt", APP_LOCK_CORRUPT_MESSAGE);
  }
  const latestLockout = effectiveLockout(latest.record.lockout);
  const verifiedNow = Date.now();
  if (isLockedOut(latestLockout.lockoutUntilMillis, verifiedNow)) {
    const remaining = lockoutRemainingMillis(latestLockout.lockoutUntilMillis, verifiedNow);
    return rejected("locked-out", lockoutMessage(Math.ceil(remaining / 1000)));
  }
  persistLockout(latest.record, recordLockoutSuccess());
  return ok(true);
}
