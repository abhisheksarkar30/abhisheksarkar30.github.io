/**
 * Browser-side PWA adapter: service-worker registration/update lifecycle, install prompt capture
 * and online/standalone state. Pure copy/models/predicates live in `domain/pwa.js`.
 *
 * No auth/data clients or browser persistence are used here: the only state is in memory and the
 * handled install prompt is the browser's own one-shot event.
 */
import { ok, rejected } from "../domain/outcome.js";
import {
  PWA_INSTALL_ACCEPTED_TEXT,
  PWA_INSTALL_DISMISSED_TEXT,
  PWA_INSTALL_FAILED_TEXT,
  PWA_SKIP_WAITING_MESSAGE,
  PWA_UPDATE_ERROR_TEXT,
  PWA_UPDATE_FALLBACK_MILLIS,
  resolveStandaloneDisplayMode,
  shouldOfferUpdate,
  shouldReloadAfterControllerChange,
} from "../domain/pwa.js";

const listeners = new Set();
const state = {
  online: true,
  standalone: false,
  installAvailable: false,
  installBusy: false,
  installMessage: "",
  updateAvailable: false,
  updateBusy: false,
  updateError: "",
};

let initialized = false;
let installPromptEvent = null;
let waitingWorker = null;
let updateRequested = false;
let reloaded = false;
let hadController = false;
let updateFallbackTimer = null;
const watchedWorkers = new Set();

function pwaSnapshot() {
  return { ...state };
}

function emit() {
  const snapshot = pwaSnapshot();
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshot);
    } catch {
      // A listener error must not stop the rest of the PWA state notifications.
    }
  }
}

export function subscribePwa(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export { pwaSnapshot };

function clearUpdateFallbackTimer() {
  if (updateFallbackTimer !== null) {
    clearTimeout(updateFallbackTimer);
    updateFallbackTimer = null;
  }
}

function offerUpdate(worker) {
  if (worker === null || worker === undefined) return;
  if (!shouldOfferUpdate({ controllerPresent: hadController, workerState: "installed" })) return;
  waitingWorker = worker;
  if (state.updateAvailable !== true || state.updateError !== "") {
    state.updateAvailable = true;
    state.updateError = "";
    emit();
  }
}

function watchRegistration(registration) {
  if (registration === null || registration === undefined) return;
  if (registration.waiting !== null && registration.waiting !== undefined) {
    offerUpdate(registration.waiting);
  }
  const installing = registration.installing;
  if (installing === null || installing === undefined || watchedWorkers.has(installing)) return;
  watchedWorkers.add(installing);
  installing.addEventListener("statechange", () => {
    if (installing.state !== "installed") return;
    const waiting =
      registration.waiting !== null && registration.waiting !== undefined
        ? registration.waiting
        : installing;
    offerUpdate(waiting);
  });
}

export function initPwa({ onChange = () => {} } = {}) {
  listeners.add(onChange);

  if (!initialized) {
    initialized = true;

    if (typeof window !== "undefined" && typeof navigator !== "undefined") {
      state.online = navigator.onLine !== false;
      const displayMode =
        typeof window.matchMedia === "function"
          ? window.matchMedia("(display-mode: standalone)")
          : null;
      state.standalone = resolveStandaloneDisplayMode({
        displayModeStandalone: displayMode !== null && displayMode.matches === true,
        navigatorStandalone: navigator.standalone === true,
      });

      if (displayMode !== null && typeof displayMode.addEventListener === "function") {
        displayMode.addEventListener("change", (event) => {
          state.standalone = resolveStandaloneDisplayMode({
            displayModeStandalone: event.matches === true,
            navigatorStandalone: navigator.standalone === true,
          });
          emit();
        });
      }

      window.addEventListener("online", () => {
        state.online = true;
        emit();
      });
      window.addEventListener("offline", () => {
        state.online = false;
        emit();
      });

      window.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        installPromptEvent = event;
        state.installAvailable = true;
        state.installMessage = "";
        emit();
      });

      window.addEventListener("appinstalled", () => {
        installPromptEvent = null;
        state.installAvailable = false;
        state.standalone = true;
        state.installBusy = false;
        state.installMessage = "";
        emit();
      });

      if ("serviceWorker" in navigator) {
        hadController = navigator.serviceWorker.controller !== null;
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          clearUpdateFallbackTimer();
          if (
            shouldReloadAfterControllerChange({
              updateRequested,
              alreadyReloaded: reloaded,
            })
          ) {
            reloaded = true;
            window.location.reload();
          }
        });

        navigator.serviceWorker
          .register("./sw.js")
          .then((registration) => {
            watchRegistration(registration);
            registration.addEventListener("updatefound", () => {
              watchRegistration(registration);
            });
          })
          .catch(() => {
            // Unsupported/private/HTTP contexts keep the ordinary online app unaffected.
          });
      }
    }
  }

  emit();
  return () => {
    listeners.delete(onChange);
  };
}

export async function promptInstall() {
  if (state.installBusy === true) return ok("busy");
  const event = installPromptEvent;
  if (event === null) return rejected("unavailable", "Install isn't available right now.");

  installPromptEvent = null;
  state.installAvailable = false;
  state.installBusy = true;
  state.installMessage = "";
  emit();

  try {
    await event.prompt();
    const choice = await event.userChoice;
    const outcome =
      choice !== null &&
      choice !== undefined &&
      typeof choice === "object" &&
      typeof choice.outcome === "string"
        ? choice.outcome
        : "dismissed";
    state.installMessage =
      outcome === "accepted" ? PWA_INSTALL_ACCEPTED_TEXT : PWA_INSTALL_DISMISSED_TEXT;
    return ok(outcome);
  } catch {
    state.installMessage = PWA_INSTALL_FAILED_TEXT;
    return rejected("install-failed", PWA_INSTALL_FAILED_TEXT);
  } finally {
    state.installBusy = false;
    emit();
  }
}

export function applyUpdate() {
  if (waitingWorker === null) {
    state.updateBusy = false;
    state.updateError = PWA_UPDATE_ERROR_TEXT;
    emit();
    return rejected("no-update", PWA_UPDATE_ERROR_TEXT);
  }
  if (state.updateBusy === true) return ok(true);

  updateRequested = true;
  state.updateBusy = true;
  state.updateError = "";

  try {
    waitingWorker.postMessage({ type: PWA_SKIP_WAITING_MESSAGE });
    emit();
    clearUpdateFallbackTimer();
    updateFallbackTimer = setTimeout(() => {
      updateFallbackTimer = null;
      if (!reloaded) {
        updateRequested = false;
        state.updateBusy = false;
        state.updateError = PWA_UPDATE_ERROR_TEXT;
        emit();
      }
    }, PWA_UPDATE_FALLBACK_MILLIS);
    return ok(true);
  } catch {
    updateRequested = false;
    state.updateBusy = false;
    state.updateError = PWA_UPDATE_ERROR_TEXT;
    emit();
    return rejected("update-failed", PWA_UPDATE_ERROR_TEXT);
  }
}
