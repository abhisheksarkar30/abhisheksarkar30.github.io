/**
 * Pairing-code generation, matching `FirestorePairingApi.generatePairingCode()`: 18 random bytes,
 * base64url without padding — 24 characters, 144 bits of entropy.
 *
 * The entropy source is injectable so this module stays testable under both runtimes: `jsc` has
 * `btoa` but **no** `crypto`, so the default source is only exercised in a browser.
 */

export const PAIRING_CODE_EXPIRY_MS = 10 * 60 * 1000;
export const PAIRING_CODE_BYTE_LENGTH = 18;

/**
 * @param {(length: number) => Uint8Array} [randomBytes] injectable entropy, 18 bytes by default
 */
export function generatePairingCode(randomBytes = defaultRandomBytes) {
  const bytes = randomBytes(PAIRING_CODE_BYTE_LENGTH);
  if (!(bytes instanceof Uint8Array) || bytes.length !== PAIRING_CODE_BYTE_LENGTH) {
    throw new Error(`expected ${PAIRING_CODE_BYTE_LENGTH} random bytes`);
  }

  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function defaultRandomBytes(length) {
  const source = globalThis.crypto;
  if (source === undefined || typeof source.getRandomValues !== "function") {
    throw new Error("No cryptographic random source available (crypto.getRandomValues).");
  }
  const bytes = new Uint8Array(length);
  source.getRandomValues(bytes);
  return bytes;
}

/** Strictly less-than: the moment of expiry is still valid, matching the rules' `expiresAt > now`. */
export function isCodeExpired(expiresAtEpochMillis, now) {
  return expiresAtEpochMillis < now;
}
