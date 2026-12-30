import { parseRoute } from "./domain/router.js";
import { createShell } from "./shell.js";
import { initFirebase, resetFirestoreConnection } from "./firebase.js";
import { signIn, signOutAndClear, watchAuth } from "./auth.js";
import { renderSignIn } from "./ui/signin.js";
import { renderLock } from "./ui/lock.js";
import { applyPreferences, readPreferences, savePreferences } from "./data/preferences.js";
import { initPwa, applyUpdate } from "./data/pwa.js";
import {
  clearAppLockState,
  isBiometricEligible,
  readAppLockState,
  subscribeAppLock,
  verifyAppLockPin,
  verifyWithBiometric,
} from "./data/appLock.js";
import {
  appLockGateRequired,
  isLockedOut,
  lockScreenModel,
  lockoutRemainingMillis,
  normalizeLockoutState,
  remainingAttempts,
  shouldLockOnHide,
} from "./domain/appLock.js";
import { shouldResetConnectionAfterHide } from "./domain/firestoreTransport.js";

applyPreferences(readPreferences());

const appRoot = document.getElementById("app");
const shell = createShell({ headerEmail: "", onSignOut: handleSignOut, onApplyUpdate: applyUpdate });

let authState = { status: "loading" };
let signingIn = false;
let signInError = "";
let blocked = false;

let appLockUnlocked = !appLockGateRequired({
  status: readAppLockState().status,
  unlocked: false,
});
let lockBusy = false;
let lockError = "";
let biometricEligible = false;
let biometricEligibilityInFlight = false;
let lockoutTimer = null;
let previousLockStatus = readAppLockState().status;
let hiddenSinceMillis = document.visibilityState === "hidden" ? Date.now() : null;
let resumeResetPending = false;

/** The only transient sign-in-screen draft; `readPreferences().keepSignedIn` is the persisted owner. */
let pendingKeepSignedIn = readPreferences().keepSignedIn;

if (appRoot !== null) {
  appRoot.replaceChildren(shell.root);
}

initPwa({ onChange: (state) => shell.setPwaState(state) });

/** The visible half of "never a blank page": an app bug is rendered, not swallowed. */
function renderFatal(error) {
  const box = document.createElement("section");
  box.className = "fatal";

  const heading = document.createElement("h2");
  heading.textContent = "Something went wrong";

  const detail = document.createElement("p");
  detail.textContent = error instanceof Error ? error.message : String(error);

  box.append(heading, detail);
  (appRoot === null ? document.body : appRoot).replaceChildren(box);
}

function clearLockoutTimer() {
  if (lockoutTimer !== null) {
    clearTimeout(lockoutTimer);
    lockoutTimer = null;
  }
}

async function handleSignIn(keepSignedIn) {
  if (signingIn) return;
  signingIn = true;
  signInError = "";
  pendingKeepSignedIn = keepSignedIn === true;
  renderCurrent();

  try {
    const outcome = await signIn({ keepSignedIn: keepSignedIn === true });
    if (!outcome.ok) {
      signInError = outcome.message;
    } else {
      savePreferences({ keepSignedIn: keepSignedIn === true });
    }
  } catch (error) {
    // The auth surface returns an outcome and never throws; a throw here is an app bug, and an app
    // bug must still release the "Signing in…" button rather than disable it for ever.
    signInError =
      error instanceof Error && error.message !== "" ? error.message : "Sign-in failed.";
  } finally {
    signingIn = false;
    renderCurrent();
  }
}

async function handleSignOut() {
  const outcome = await signOutAndClear();
  if (!outcome.ok) signInError = outcome.message;
  authState = { status: "signedOut" };
  if (outcome.ok) {
    appLockUnlocked = false;
    lockError = "";
    clearLockoutTimer();
    pendingKeepSignedIn = readPreferences().keepSignedIn;
  }
  renderCurrent();
}

function onAuthChanged(state) {
  authState = state;
  if (state.status === "signedIn") {
    shell.setHeaderEmail(state.email);
    signInError = "";
    const lock = readAppLockState();
    appLockUnlocked = !appLockGateRequired({ status: lock.status, unlocked: false });
    biometricEligible = false;
    lockError = "";
    const enteredLockScreen = appLockGateRequired({
      status: lock.status,
      unlocked: appLockUnlocked,
    });
    renderCurrent();
    if (enteredLockScreen) void refreshBiometricEligibility();
    return;
  }

  clearLockoutTimer();
  lockError = "";
  appLockUnlocked = false;
  pendingKeepSignedIn = readPreferences().keepSignedIn;
  shell.setHeaderEmail("");
  renderCurrent();
}

function handleAppLockChange(snapshot) {
  const nextStatus =
    snapshot !== null && typeof snapshot === "object" && typeof snapshot.status === "string"
      ? snapshot.status
      : readAppLockState().status;
  const wasGating = previousLockStatus === "enabled" || previousLockStatus === "corrupt";
  previousLockStatus = nextStatus;

  if (
    !wasGating &&
    nextStatus === "enabled" &&
    authState.status === "signedIn"
  ) {
    appLockUnlocked = true;
  }
  if (nextStatus === "disabled" || nextStatus === "unavailable") {
    appLockUnlocked = true;
    lockError = "";
  }
  if (
    authState.status === "signedIn" &&
    appLockGateRequired({ status: nextStatus, unlocked: appLockUnlocked })
  ) {
    safeRender();
  }
}

/** Signed out always lands on the sign-in screen, whatever the hash says. */
function renderCurrent() {
  if (blocked) return;

  if (authState.status === "loading") {
    shell.renderMessage("Checking your session…");
    return;
  }

  if (authState.status === "not-configured") {
    shell.renderNotConfigured();
    return;
  }

  if (authState.status === "signedOut") {
    shell.renderNode(
      renderSignIn({
        onSignIn: handleSignIn,
        errorMessage: signInError,
        busy: signingIn,
        keepSignedIn: pendingKeepSignedIn,
        onKeepSignedInChange: (checked) => {
          pendingKeepSignedIn = checked === true;
        },
      }),
    );
    return;
  }

  const lock = readAppLockState();
  if (
    authState.status === "signedIn" &&
    appLockGateRequired({ status: lock.status, unlocked: appLockUnlocked })
  ) {
    shell.setHeaderEmail("");
    const nowMillis = Date.now();
    const lockout = normalizeLockoutState(lock.lockout);
    const lockedOut = isLockedOut(lockout.lockoutUntilMillis, nowMillis);
    const remainingMillis = lockoutRemainingMillis(lockout.lockoutUntilMillis, nowMillis);
    const remaining = remainingAttempts(lockout.failedAttempts);
    const model = lockScreenModel({
      status: lock.status,
      lockedOut,
      lockoutRemainingMillis: remainingMillis,
      remainingAttempts: remaining,
      hasBiometric: lock.biometric !== null,
      biometricEligible,
      busy: lockBusy,
      errorMessage: lockError,
    });
    shell.renderNode(
      renderLock({
        model,
        busy: lockBusy,
        onUnlock: handleUnlock,
        onBiometric: handleBiometricUnlock,
        onReset: handleResetLock,
      }),
    );

    clearLockoutTimer();
    if (lockedOut) {
      lockoutTimer = setTimeout(() => {
        lockoutTimer = null;
        safeRender();
      }, 250);
    }
    return;
  }

  clearLockoutTimer();
  shell.setHeaderEmail(authState.email);
  const route = parseRoute(window.location.hash);
  if (route.name === "signin") {
    window.location.hash = "#/devices";
    return;
  }

  shell.render(route);
}

/** The app's only top-level render catch: a thrown bug renders an error state, never a blank page. */
function safeRender() {
  try {
    renderCurrent();
  } catch (error) {
    blocked = true;
    renderFatal(error);
  }
}

async function handleUnlock(pin) {
  if (lockBusy) return;
  lockBusy = true;
  lockError = "";
  try {
    const outcome = await verifyAppLockPin(pin);
    if (outcome.ok) {
      appLockUnlocked = true;
      lockError = "";
      clearLockoutTimer();
      if (resumeResetPending) {
        resumeResetPending = false;
        await resetFirestoreConnection().catch(() => {});
      }
    } else {
      lockError = outcome.message;
    }
  } catch (error) {
    lockError =
      error instanceof Error && error.message !== "" ? error.message : "Could not unlock.";
  } finally {
    lockBusy = false;
  }
  safeRender();
}

async function handleBiometricUnlock() {
  if (lockBusy) return;
  lockBusy = true;
  lockError = "";
  try {
    const outcome = await verifyWithBiometric();
    if (outcome.ok) {
      appLockUnlocked = true;
      lockError = "";
      clearLockoutTimer();
      if (resumeResetPending) {
        resumeResetPending = false;
        await resetFirestoreConnection().catch(() => {});
      }
    } else {
      lockError = outcome.message;
    }
  } catch (error) {
    lockError =
      error instanceof Error && error.message !== "" ? error.message : "Could not unlock.";
  } finally {
    lockBusy = false;
  }
  safeRender();
}

async function handleResetLock() {
  if (lockBusy) return;
  lockBusy = true;
  try {
    const outcome = await signOutAndClear();
    if (!outcome.ok) {
      lockError = outcome.message;
      void refreshBiometricEligibility();
    } else {
      authState = { status: "signedOut" };
      pendingKeepSignedIn = readPreferences().keepSignedIn;
      clearLockoutTimer();
      lockError = "";
      appLockUnlocked = false;
      signInError = "";
      safeRender();

      const clearOutcome = clearAppLockState();
      if (!clearOutcome.ok) {
        signInError =
          "Signed out, but the app lock couldn't be removed in this browser. Your PIN will be asked for again.";
      }
    }
  } catch (error) {
    lockError =
      error instanceof Error && error.message !== "" ? error.message : "Could not reset app lock.";
  } finally {
    lockBusy = false;
  }
  safeRender();
}

async function refreshBiometricEligibility() {
  if (biometricEligibilityInFlight) return;
  biometricEligibilityInFlight = true;
  try {
    const next = await isBiometricEligible();
    if (next !== biometricEligible) {
      biometricEligible = next;
      if (
        authState.status === "signedIn" &&
        appLockGateRequired({
          status: readAppLockState().status,
          unlocked: appLockUnlocked,
        })
      ) {
        safeRender();
      }
    }
  } finally {
    biometricEligibilityInFlight = false;
  }
}

function handleVisibilityChange() {
  const visibilityState = document.visibilityState;
  if (
    shouldLockOnHide({
      visibilityState,
      authStatus: authState.status,
      lockStatus: readAppLockState().status,
    })
  ) {
    appLockUnlocked = false;
    clearLockoutTimer();
    lockError = "";
  }
  if (visibilityState !== "visible") {
    hiddenSinceMillis = Date.now();
    return;
  }

  const hiddenForMillis = hiddenSinceMillis === null ? null : Date.now() - hiddenSinceMillis;
  hiddenSinceMillis = null;

  if (authState.status !== "signedIn") {
    resumeResetPending = false;
    return;
  }

  const renderStep = () => {
    if (document.visibilityState !== "visible") return;
    safeRender();
    if (
      appLockGateRequired({
        status: readAppLockState().status,
        unlocked: appLockUnlocked,
      })
    ) {
      void refreshBiometricEligibility();
    }
  };

  if (
    appLockGateRequired({
      status: readAppLockState().status,
      unlocked: appLockUnlocked,
    })
  ) {
    if (shouldResetConnectionAfterHide(hiddenForMillis)) resumeResetPending = true;
    renderStep();
    return;
  }

  if (shouldResetConnectionAfterHide(hiddenForMillis)) {
    resumeResetPending = false;
    void resetFirestoreConnection()
      .catch(() => {})
      .then(renderStep);
    return;
  }

  renderStep();
}

function handlePageHide() {
  hiddenSinceMillis = Date.now();
  if (
    shouldLockOnHide({
      visibilityState: "hidden",
      authStatus: authState.status,
      lockStatus: readAppLockState().status,
    })
  ) {
    appLockUnlocked = false;
    clearLockoutTimer();
    lockError = "";
  }
}

async function boot() {
  const init = await initFirebase({ keepSignedIn: readPreferences().keepSignedIn });
  if (!init.ok) {
    authState = { status: "not-configured" };
    if (init.code !== "not-configured") signInError = init.message;
    safeRender();
    return;
  }

  watchAuth(onAuthChanged);
  safeRender();
}

document.addEventListener("visibilitychange", handleVisibilityChange);
window.addEventListener("pagehide", handlePageHide);
subscribeAppLock(handleAppLockChange);
window.addEventListener("hashchange", safeRender);
boot();
