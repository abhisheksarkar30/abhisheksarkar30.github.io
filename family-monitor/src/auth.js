/**
 * The auth surface. Every function returns an outcome and never throws — a sign-in failure is a
 * rendered sentence, not an uncaught rejection.
 *
 * The Sheets access token is deliberately not here and never will be: br-GI-194-12 keeps it in a
 * module-local variable for the length of one export run (§6 R4).
 */
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  authPersistenceFor,
} from "./firebase.js";
import { firebaseHandles } from "./firebase.js";
import { networkError, ok, rejected } from "./domain/outcome.js";

/**
 * In-memory caches the app holds. The runner starts empty; later data beads register their own
 * clearer so sign-out leaves nothing behind in a tab that stays open.
 */
const clearers = new Set();

export function registerCacheClearer(clear) {
  clearers.add(clear);
  return () => clearers.delete(clear);
}

export function clearRegisteredCaches() {
  for (const clear of clearers) clear();
}

const NOT_CONFIGURED = "This deployment has no Firebase web config (web/firebase-config.js).";

/** Sign in with a minimal Google consent; the Sheets scope is requested only when exporting. */
export async function signIn({ keepSignedIn = false } = {}) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", NOT_CONFIGURED);

  const provider = new GoogleAuthProvider();
  try {
    await setPersistence(handles.auth, authPersistenceFor(keepSignedIn));
    await signInWithPopup(handles.auth, provider);
    return ok(true);
  } catch (error) {
    return mapAuthError(error);
  }
}

/**
 * Apply the device-local `keepSignedIn` choice to the current signed-in session (Settings toggle).
 * Firebase's `setPersistence` migrates the current user to the new persistence immediately.
 */
export async function setAuthPersistence(keepSignedIn) {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", NOT_CONFIGURED);

  try {
    await setPersistence(handles.auth, authPersistenceFor(keepSignedIn));
    return ok(true);
  } catch (error) {
    return networkError(
      error instanceof Error && error.message !== ""
        ? error.message
        : "Could not change sign-in persistence.",
    );
  }
}

export async function signOutAndClear() {
  const handles = firebaseHandles();
  if (handles === null) return rejected("not-configured", NOT_CONFIGURED);

  try {
    await signOut(handles.auth);
    clearRegisteredCaches();
    return ok(true);
  } catch (error) {
    return networkError(error instanceof Error ? error.message : "Sign-out failed.");
  }
}

/**
 * Deliver `{status: "signedIn" | "signedOut"}` on every auth change. Returns an unsubscribe
 * function; a missing config delivers `not-configured` once instead of subscribing.
 */
export function watchAuth(callback) {
  const handles = firebaseHandles();
  if (handles === null) {
    callback({ status: "not-configured" });
    return () => {};
  }

  return onAuthStateChanged(handles.auth, (user) => {
    if (user === null) {
      callback({ status: "signedOut" });
    } else {
      callback({ status: "signedIn", email: user.email === null ? "" : user.email });
    }
  });
}

function mapAuthError(error) {
  const code = error !== null && error !== undefined && typeof error.code === "string" ? error.code : "auth/unknown";
  const message = error instanceof Error ? error.message : "";

  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return rejected("cancelled", "Sign-in was cancelled.");
    case "auth/unauthorized-domain":
      return rejected(
        "unauthorized-domain",
        "This site isn't authorized for sign-in yet. Add this origin to Firebase Auth → Settings → Authorized domains, then reload.",
      );
    case "auth/popup-blocked":
      return rejected(
        "popup-blocked",
        "The browser blocked the sign-in window. Allow pop-ups for this site and try again.",
      );
    case "auth/network-request-failed":
      return networkError("Network error during sign-in. Check your connection and try again.");
    default:
      return rejected(code, message === "" ? "Sign-in failed." : message);
  }
}
