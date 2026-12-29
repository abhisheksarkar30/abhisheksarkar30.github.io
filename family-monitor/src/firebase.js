/**
 * The Firebase adapter, and the app's only remote import besides the map pane.
 *
 * Two jobs, both structural:
 *
 * 1. **The config is loaded dynamically.** `web/firebase-config.js` is gitignored, so a static
 *    `import` of it is an unrecoverable module-resolution failure: the page is blank and nothing
 *    can catch it. A dynamic `import()` inside a `try`/`catch` turns that into a `notConfigured`
 *    result the shell can render.
 * 2. **This is the SDK barrel.** §3.2 allows a remote specifier in exactly two modules, so every
 *    Firestore and Auth symbol the data modules need is imported here and re-exported. A later
 *    bead that needs another symbol edits this file — that is the reviewable event it should be.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  initializeAuth,
  setPersistence,
  browserSessionPersistence,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  reauthenticateWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  getCountFromServer,
  setDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

import { ok, rejected } from "./domain/outcome.js";

/** The SDK barrel. Data modules import these relatively; nothing else may reach the CDN. */
export {
  initializeAuth,
  setPersistence,
  browserSessionPersistence,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  reauthenticateWithPopup,
  signOut,
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  getCountFromServer,
  setDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
  Timestamp,
};

const CONFIG_MODULE = "../firebase-config.js";

let handles = null;

/**
 * `null` when this deployment has no usable config: the module is absent (unbuilt clone, CI, a
 * static host that never received the injected file) or still holds the example's placeholders.
 */
export async function loadFirebaseConfig() {
  let module;
  try {
    module = await import(CONFIG_MODULE);
  } catch {
    return null;
  }

  const config = module === null || module === undefined ? null : module.default;
  if (config === null || typeof config !== "object") return null;

  const apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
  const appId = typeof config.appId === "string" ? config.appId.trim() : "";
  if (apiKey === "" || appId === "") return null;
  if (apiKey.startsWith("REPLACE_ME") || appId.startsWith("REPLACE_ME")) return null;

  return {
    apiKey,
    appId,
    projectId: typeof config.projectId === "string" ? config.projectId.trim() : "",
    authDomain: typeof config.authDomain === "string" ? config.authDomain.trim() : "",
  };
}

/**
 * The persistence mode for the device-local `keepSignedIn` choice: local persistence only when the
 * parent explicitly opted in (strict `true`), otherwise session persistence (the default).
 */
export function authPersistenceFor(keepSignedIn) {
  return keepSignedIn === true ? browserLocalPersistence : browserSessionPersistence;
}

/**
 * Initialise once and share the handles.
 *
 * Session persistence remains the default, so a session does not survive closing the tab. Only
 * when the parent explicitly chose the device-local `keepSignedIn` preference does
 * `browserLocalPersistence` apply, surviving tab/PWA close until explicit sign-out. The stored
 * opt-in is supplied to `initializeAuth` at boot so the SDK default persistence hierarchy is never
 * consulted.
 */
export async function initFirebase({ keepSignedIn = false } = {}) {
  if (handles !== null) return ok(handles);

  const config = await loadFirebaseConfig();
  if (config === null) {
    return rejected(
      "not-configured",
      "This deployment has no Firebase web config (web/firebase-config.js).",
    );
  }

  try {
    const app = initializeApp(config);
    const auth = initializeAuth(app, {
      persistence: authPersistenceFor(keepSignedIn),
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    const db = getFirestore(app);
    handles = { app, auth, db };
    return ok(handles);
  } catch (error) {
    return rejected(
      "firebase-init-failed",
      error instanceof Error ? error.message : "Could not initialise Firebase.",
    );
  }
}

/** The shared handles, or `null` before a successful `initFirebase()`. */
export function firebaseHandles() {
  return handles;
}
