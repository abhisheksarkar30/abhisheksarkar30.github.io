/**
 * Pure PWA copy, status/install models and update/reload predicates.
 *
 * No DOM, storage, timer, network or Firebase globals: this module is loadable by the JSC/Node
 * test runner and is the single home of the page-side PWA vocabulary and branch decisions.
 */
export const PWA_OFFLINE_TEXT = "You're offline. Live device data is unavailable until you reconnect.";
export const PWA_UPDATE_AVAILABLE_TEXT = "A new version of Family Monitor is available.";
export const PWA_UPDATE_APPLY_LABEL = "Reload to update";
export const PWA_UPDATE_BUSY_LABEL = "Updating…";
export const PWA_UPDATE_ERROR_TEXT = "Couldn't apply the update. Close and reopen the app to try again.";
export const PWA_INSTALL_LABEL = "Install app";
export const PWA_INSTALL_BUSY_LABEL = "Installing…";
export const PWA_INSTALLED_TEXT = "Family Monitor is installed and running as an app.";
export const PWA_INSTALL_HINT_TEXT =
  "Install Family Monitor as an app for quick access and an offline app shell.";
export const PWA_INSTALL_FALLBACK_TEXT =
  "Use your browser's menu or Share > Add to Home Screen to install Family Monitor.";
export const PWA_INSTALL_DISMISSED_TEXT =
  "Install was dismissed. You can try again from your browser menu.";
export const PWA_INSTALL_FAILED_TEXT =
  "Couldn't open the install prompt. Try again from your browser menu.";
export const PWA_INSTALL_ACCEPTED_TEXT = "Installation started from your browser.";
export const PWA_SKIP_WAITING_MESSAGE = "SKIP_WAITING";
export const PWA_UPDATE_FALLBACK_MILLIS = 15000;

export function resolveStandaloneDisplayMode({
  displayModeStandalone = false,
  navigatorStandalone = false,
} = {}) {
  return Boolean(displayModeStandalone === true || navigatorStandalone === true);
}

export function shouldOfferUpdate({ controllerPresent, workerState } = {}) {
  return controllerPresent === true && workerState === "installed";
}

export function shouldReloadAfterControllerChange({
  updateRequested,
  alreadyReloaded,
} = {}) {
  return updateRequested === true && alreadyReloaded !== true;
}

export function pwaStatusModel(state = {}) {
  const source = state !== null && typeof state === "object" ? state : {};
  const online = source.online !== false;
  const updateBusy = source.updateBusy === true;
  return {
    offline: {
      visible: !online,
      text: PWA_OFFLINE_TEXT,
    },
    update: {
      visible: source.updateAvailable === true,
      text: PWA_UPDATE_AVAILABLE_TEXT,
      actionLabel: updateBusy ? PWA_UPDATE_BUSY_LABEL : PWA_UPDATE_APPLY_LABEL,
      actionDisabled: updateBusy,
      error:
        typeof source.updateError === "string" && source.updateError !== ""
          ? source.updateError
          : "",
    },
  };
}

export function installSectionModel({
  standalone = false,
  installAvailable = false,
  installBusy = false,
  installMessage = "",
} = {}) {
  if (standalone === true) {
    return {
      text: PWA_INSTALLED_TEXT,
      showButton: false,
      buttonLabel: "",
      buttonDisabled: false,
      message: "",
    };
  }
  if (installAvailable === true) {
    return {
      text: PWA_INSTALL_HINT_TEXT,
      showButton: true,
      buttonLabel: installBusy === true ? PWA_INSTALL_BUSY_LABEL : PWA_INSTALL_LABEL,
      buttonDisabled: installBusy === true,
      message: installMessage,
    };
  }
  return {
    text: PWA_INSTALL_FALLBACK_TEXT,
    showButton: false,
    buttonLabel: "",
    buttonDisabled: false,
    message: installMessage,
  };
}
