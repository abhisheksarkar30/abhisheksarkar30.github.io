/**
 * One Firestore error mapping for every data module.
 *
 * Mirrors the Android clients' `mapException`: a transport failure is `networkError` (transient),
 * anything else is a definite `rejected` carrying the SDK's own code string. The distinction is
 * load-bearing — a pane must never render "no data" because a request never completed.
 */
import { networkError, rejected } from "../domain/outcome.js";

const TRANSPORT_CODES = new Set([
  "unavailable",
  "deadline-exceeded",
  "internal",
  "unknown",
  "cancelled",
  "aborted",
]);

export function mapFirestoreError(error) {
  const code =
    error !== null && error !== undefined && typeof error.code === "string"
      ? error.code
      : "unknown";

  if (TRANSPORT_CODES.has(code)) {
    return networkError("Network error. Check your connection and try again.");
  }

  const message = error instanceof Error ? error.message : "";
  return rejected(code, message === "" ? "The request was rejected." : message);
}
