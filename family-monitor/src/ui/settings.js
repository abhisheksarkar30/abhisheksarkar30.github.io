/**
 * The global Settings page: the Android parent app's Settings surface (Theme, Scrollable panes,
 * Collapsible rail) plus the global Sheets export spreadsheet link.
 *
 * Preferences are device-local (`src/data/preferences.js`); the spreadsheet link is the shared
 * `parentSettings/{parentUid}.sheetsSpreadsheetId` field read/written by the existing export data
 * helpers. Every string is set with `textContent`.
 */
import { setAuthPersistence } from "../auth.js";
import {
  changeAppLockPin,
  disableAppLock,
  disableBiometric,
  enableAppLock,
  enrollBiometric,
  isBiometricEligible,
  readAppLockState,
} from "../data/appLock.js";
import { readSpreadsheetLink, saveSpreadsheetLink } from "../data/export.js";
import { applyPreferences, readPreferences, savePreferences } from "../data/preferences.js";
import { promptInstall, pwaSnapshot, subscribePwa } from "../data/pwa.js";
import {
  APP_LOCK_BIOMETRIC_REMOVE_LABEL,
  APP_LOCK_BIOMETRIC_SETUP_LABEL,
  APP_LOCK_CORRUPT_MESSAGE,
  APP_LOCK_EMPTY_MESSAGE,
  APP_LOCK_UNAVAILABLE_MESSAGE,
  validateNewPin,
} from "../domain/appLock.js";
import { INVALID_SPREADSHEET_ID_MESSAGE, normalizeSpreadsheetId } from "../domain/exportPlan.js";
import { installSectionModel } from "../domain/pwa.js";
import { banner } from "./components/banners.js";
import { settleRender } from "./components/settleRender.js";

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export async function renderSettings() {
  const section = document.createElement("section");
  section.className = "route settings";

  const heading = document.createElement("h2");
  heading.textContent = "Settings";
  section.append(heading);

  let prefs = readPreferences();

  // --- Appearance ---------------------------------------------------------------------------
  const appearance = document.createElement("fieldset");
  appearance.className = "interval-group";

  const appearanceLegend = document.createElement("legend");
  appearanceLegend.textContent = "Appearance";
  appearance.append(appearanceLegend);

  const appearanceHint = document.createElement("p");
  appearanceHint.className = "device-meta";
  appearanceHint.textContent = "Choose Light, Dark, or follow the device's system setting.";
  appearance.append(appearanceHint);

  const chips = document.createElement("div");
  chips.className = "chip-row";

  const themeButtons = [];

  function selectTheme(theme) {
    const next = savePreferences({ theme });
    applyPreferences(next);
    prefs = next;
    for (const button of themeButtons) {
      const selected = button.dataset.theme === next.theme;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  }

  for (const option of THEME_OPTIONS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.dataset.theme = option.value;
    chip.textContent = option.label;
    const selected = option.value === prefs.theme;
    chip.className = selected ? "chip selected" : "chip";
    chip.setAttribute("aria-pressed", selected ? "true" : "false");
    chip.addEventListener("click", () => selectTheme(option.value));
    themeButtons.push(chip);
    chips.append(chip);
  }

  appearance.append(chips);
  section.append(appearance);

  // --- Sign-in ------------------------------------------------------------------------------
  const signInCard = document.createElement("fieldset");
  signInCard.className = "interval-group";

  const signInLegend = document.createElement("legend");
  signInLegend.textContent = "Sign-in";
  signInCard.append(signInLegend);

  const keepSignedInRow = document.createElement("label");
  keepSignedInRow.className = "checkbox-row";
  keepSignedInRow.htmlFor = "setting-keep-signed-in";

  const keepSignedInCheckbox = document.createElement("input");
  keepSignedInCheckbox.type = "checkbox";
  keepSignedInCheckbox.id = "setting-keep-signed-in";
  keepSignedInCheckbox.checked = readPreferences().keepSignedIn === true;

  const keepSignedInText = document.createElement("span");
  keepSignedInText.textContent = "Stay signed in on this device";

  keepSignedInRow.append(keepSignedInCheckbox, keepSignedInText);

  const keepSignedInHint = document.createElement("p");
  keepSignedInHint.className = "device-meta";
  keepSignedInHint.textContent =
    "When off, closing the tab or app signs you out. When on, this device stays signed in until you choose Sign out.";

  const keepSignedInStatus = document.createElement("p");
  keepSignedInStatus.className = "device-meta";
  keepSignedInStatus.setAttribute("role", "status");

  let persistenceInFlight = false;

  async function handleKeepSignedInChange(checked) {
    if (persistenceInFlight) return;
    persistenceInFlight = true;
    keepSignedInCheckbox.disabled = true;
    const previous = readPreferences().keepSignedIn;
    const saved = savePreferences({ keepSignedIn: checked });
    prefs = saved;
    keepSignedInStatus.className = "device-meta";
    keepSignedInStatus.textContent = "Saving…";
    try {
      const outcome = await setAuthPersistence(checked);
      if (!outcome.ok) {
        savePreferences({ keepSignedIn: previous });
        prefs = readPreferences();
        keepSignedInCheckbox.checked = readPreferences().keepSignedIn === true;
        keepSignedInStatus.className = "banner banner-error";
        keepSignedInStatus.textContent = outcome.message;
        return;
      }
      keepSignedInCheckbox.checked = checked;
      keepSignedInStatus.className = "device-meta";
      keepSignedInStatus.textContent = checked
        ? "Saved. This device stays signed in until you choose Sign out."
        : "Saved. Closing the tab or app signs you out.";
    } catch (error) {
      savePreferences({ keepSignedIn: previous });
      prefs = readPreferences();
      keepSignedInCheckbox.checked = readPreferences().keepSignedIn === true;
      keepSignedInStatus.className = "banner banner-error";
      keepSignedInStatus.textContent =
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not change sign-in persistence.";
    } finally {
      persistenceInFlight = false;
      keepSignedInCheckbox.disabled = false;
    }
  }

  keepSignedInCheckbox.addEventListener("change", () => {
    void handleKeepSignedInChange(keepSignedInCheckbox.checked);
  });

  signInCard.append(keepSignedInRow, keepSignedInHint, keepSignedInStatus);
  section.append(signInCard);

  // --- App lock -----------------------------------------------------------------------------
  const appLockCard = document.createElement("fieldset");
  appLockCard.className = "interval-group app-lock";

  let appLockState = readAppLockState();
  let appLockBiometricEligible = false;
  let appLockEligibilityInFlight = false;
  let enableInFlight = false;
  let changeInFlight = false;
  let disableInFlight = false;
  let biometricInFlight = false;
  let biometricNotice = "";
  let biometricNoticeIsError = false;

  function lockStatusParagraph(text) {
    const status = document.createElement("p");
    status.className = "device-meta";
    status.setAttribute("role", "status");
    status.textContent = text;
    return status;
  }

  function setStatus(status, message, isError) {
    status.className = isError ? "banner banner-error" : "device-meta";
    status.textContent = message;
  }

  function pinField({ id, labelText }) {
    const label = document.createElement("label");
    label.htmlFor = id;
    label.textContent = labelText;

    const input = document.createElement("input");
    input.id = id;
    input.type = "password";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.maxLength = 12;

    return { label, input };
  }

  function buildEnableForm() {
    const form = document.createElement("form");
    form.noValidate = true;

    const newPin = pinField({ id: "settings-enable-pin", labelText: "New PIN" });
    const confirmPin = pinField({
      id: "settings-enable-confirm-pin",
      labelText: "Confirm PIN",
    });

    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Enable app lock";
    button.disabled = enableInFlight;

    const status = lockStatusParagraph("");

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleEnableAppLock({
        pinInput: newPin.input,
        confirmPinInput: confirmPin.input,
        button,
        status,
      });
    });

    form.append(
      newPin.label,
      newPin.input,
      confirmPin.label,
      confirmPin.input,
      button,
      status,
    );
    return form;
  }

  async function handleEnableAppLock({ pinInput, confirmPinInput, button, status }) {
    if (enableInFlight) return;
    const pin = pinInput.value;
    const confirmPin = confirmPinInput.value;
    const validationMessage = validateNewPin(pin, confirmPin);
    if (validationMessage !== "") {
      setStatus(status, validationMessage, true);
      return;
    }
    enableInFlight = true;
    button.disabled = true;
    setStatus(status, "Saving…", false);
    let succeeded = false;
    try {
      const outcome = await enableAppLock({ pin, confirmPin });
      if (!outcome.ok) {
        setStatus(status, outcome.message, true);
        return;
      }
      pinInput.value = "";
      confirmPinInput.value = "";
      succeeded = true;
    } catch (error) {
      setStatus(
        status,
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not enable app lock.",
        true,
      );
    } finally {
      enableInFlight = false;
      if (succeeded) {
        renderLockSection();
      } else if (button.isConnected) {
        button.disabled = false;
      }
    }
  }

  function buildChangeForm() {
    const form = document.createElement("form");
    form.noValidate = true;

    const current = pinField({
      id: "settings-change-current-pin",
      labelText: "Current PIN",
    });
    const nextPin = pinField({
      id: "settings-change-new-pin",
      labelText: "New PIN",
    });
    const confirm = pinField({
      id: "settings-change-confirm-pin",
      labelText: "Confirm new PIN",
    });

    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Change PIN";
    button.disabled = changeInFlight;

    const status = lockStatusParagraph("");

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleChangeAppLockPin({
        currentPinInput: current.input,
        newPinInput: nextPin.input,
        confirmPinInput: confirm.input,
        button,
        status,
      });
    });

    form.append(
      current.label,
      current.input,
      nextPin.label,
      nextPin.input,
      confirm.label,
      confirm.input,
      button,
      status,
    );
    return form;
  }

  async function handleChangeAppLockPin({
    currentPinInput,
    newPinInput,
    confirmPinInput,
    button,
    status,
  }) {
    if (changeInFlight) return;
    const currentPin = currentPinInput.value;
    const newPin = newPinInput.value;
    const confirmPin = confirmPinInput.value;
    if (currentPin === "") {
      setStatus(status, APP_LOCK_EMPTY_MESSAGE, true);
      return;
    }
    const validationMessage = validateNewPin(newPin, confirmPin);
    if (validationMessage !== "") {
      setStatus(status, validationMessage, true);
      return;
    }
    changeInFlight = true;
    button.disabled = true;
    setStatus(status, "Saving…", false);
    let succeeded = false;
    try {
      const outcome = await changeAppLockPin({ currentPin, newPin, confirmPin });
      if (!outcome.ok) {
        setStatus(status, outcome.message, true);
        return;
      }
      currentPinInput.value = "";
      newPinInput.value = "";
      confirmPinInput.value = "";
      succeeded = true;
    } catch (error) {
      setStatus(
        status,
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not change the PIN.",
        true,
      );
    } finally {
      changeInFlight = false;
      if (succeeded) {
        renderLockSection();
      } else if (button.isConnected) {
        button.disabled = false;
      }
    }
  }

  function buildDisableForm() {
    const form = document.createElement("form");
    form.noValidate = true;

    const current = pinField({
      id: "settings-disable-current-pin",
      labelText: "Current PIN",
    });

    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = "Turn off app lock";
    button.disabled = disableInFlight;

    const status = lockStatusParagraph("");

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleDisableAppLock({
        currentPinInput: current.input,
        button,
        status,
      });
    });

    form.append(current.label, current.input, button, status);
    return form;
  }

  async function handleDisableAppLock({ currentPinInput, button, status }) {
    if (disableInFlight) return;
    const currentPin = currentPinInput.value;
    if (currentPin === "") {
      setStatus(status, APP_LOCK_EMPTY_MESSAGE, true);
      return;
    }
    disableInFlight = true;
    button.disabled = true;
    setStatus(status, "Saving…", false);
    let succeeded = false;
    try {
      const outcome = await disableAppLock({ currentPin });
      if (!outcome.ok) {
        setStatus(status, outcome.message, true);
        return;
      }
      currentPinInput.value = "";
      succeeded = true;
    } catch (error) {
      setStatus(
        status,
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not turn off app lock.",
        true,
      );
    } finally {
      disableInFlight = false;
      if (succeeded) {
        renderLockSection();
      } else if (button.isConnected) {
        button.disabled = false;
      }
    }
  }

  function buildBiometricSection() {
    const wrapper = document.createElement("div");
    wrapper.className = "app-lock-biometric";

    const heading = document.createElement("h3");
    heading.textContent = "Biometric unlock";
    wrapper.append(heading);

    const status = lockStatusParagraph(biometricNotice);
    if (biometricNoticeIsError) status.className = "banner banner-error";

    if (appLockState.biometric !== null) {
      const on = document.createElement("p");
      on.className = "device-meta";
      on.textContent = appLockBiometricEligible
        ? "Biometric unlock is on."
        : "Biometric unlock is on. Biometric unlock isn't available right now — use your PIN.";

      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = APP_LOCK_BIOMETRIC_REMOVE_LABEL;
      remove.disabled = biometricInFlight;
      remove.addEventListener("click", () => {
        void handleDisableBiometric({ button: remove, status });
      });

      wrapper.append(on, remove, status);
      return wrapper;
    }

    if (appLockBiometricEligible) {
      const copy = document.createElement("p");
      copy.className = "device-meta";
      copy.textContent =
        "Use Face ID, Touch ID, fingerprint, Windows Hello, or your device's screen lock to unlock. Your PIN still works as a fallback.";

      const setup = document.createElement("button");
      setup.type = "button";
      setup.textContent = APP_LOCK_BIOMETRIC_SETUP_LABEL;
      setup.disabled = biometricInFlight;
      setup.addEventListener("click", () => {
        void handleEnrollBiometric({ button: setup, status });
      });

      wrapper.append(copy, setup, status);
      return wrapper;
    }

    const unavailable = document.createElement("p");
    unavailable.className = "device-meta";
    unavailable.textContent =
      "Biometric or device unlock isn't available on this browser/device.";
    wrapper.append(unavailable, status);
    return wrapper;
  }

  async function handleDisableBiometric({ button, status }) {
    if (biometricInFlight) return;
    biometricInFlight = true;
    button.disabled = true;
    setStatus(status, "Saving…", false);
    let succeeded = false;
    try {
      const outcome = await disableBiometric();
      if (!outcome.ok) {
        biometricNotice = outcome.message;
        biometricNoticeIsError = true;
        setStatus(status, outcome.message, true);
        return;
      }
      biometricNotice = "";
      biometricNoticeIsError = false;
      succeeded = true;
    } catch (error) {
      const message =
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not remove biometric unlock.";
      biometricNotice = message;
      biometricNoticeIsError = true;
      setStatus(status, message, true);
    } finally {
      biometricInFlight = false;
      if (succeeded) {
        renderLockSection();
      } else if (button.isConnected) {
        button.disabled = false;
      }
    }
  }

  async function handleEnrollBiometric({ button, status }) {
    if (biometricInFlight) return;
    biometricInFlight = true;
    button.disabled = true;
    setStatus(status, "Setting up…", false);
    let succeeded = false;
    try {
      const outcome = await enrollBiometric();
      if (!outcome.ok) {
        biometricNotice = outcome.message;
        biometricNoticeIsError = true;
        setStatus(status, outcome.message, true);
        return;
      }
      biometricNotice = "";
      biometricNoticeIsError = false;
      succeeded = true;
    } catch (error) {
      const message =
        error instanceof Error && error.message !== ""
          ? error.message
          : "Could not set up biometric unlock.";
      biometricNotice = message;
      biometricNoticeIsError = true;
      setStatus(status, message, true);
    } finally {
      biometricInFlight = false;
      if (succeeded) {
        renderLockSection();
      } else if (button.isConnected) {
        button.disabled = false;
      }
    }
  }

  async function refreshAppLockBiometricEligibility() {
    if (appLockEligibilityInFlight) return;
    appLockEligibilityInFlight = true;
    try {
      const next = await isBiometricEligible();
      if (next !== appLockBiometricEligible) {
        appLockBiometricEligible = next;
        renderLockSection();
      }
    } finally {
      appLockEligibilityInFlight = false;
    }
  }

  function renderLockSection() {
    appLockState = readAppLockState();

    const legend = document.createElement("legend");
    legend.textContent = "App lock";

    const gateNote = document.createElement("p");
    gateNote.className = "device-meta";
    gateNote.textContent =
      "App lock is a device-local UI gate for this parent PWA, not encryption of Firestore data.";

    const children = [legend, gateNote];

    if (appLockState.status === "unavailable") {
      const unavailable = document.createElement("p");
      unavailable.className = "device-meta";
      unavailable.textContent = APP_LOCK_UNAVAILABLE_MESSAGE;
      children.push(unavailable);
    } else if (appLockState.status === "disabled") {
      children.push(buildEnableForm());
    } else if (appLockState.status === "enabled") {
      const status = document.createElement("p");
      status.className = "device-meta";
      status.setAttribute("role", "status");
      status.textContent = "App lock is on.";
      children.push(status, buildChangeForm(), buildDisableForm(), buildBiometricSection());
    } else {
      const corrupt = document.createElement("p");
      corrupt.className = "device-meta";
      corrupt.textContent = APP_LOCK_CORRUPT_MESSAGE;
      children.push(corrupt);
    }

    appLockCard.replaceChildren(...children);
    void refreshAppLockBiometricEligibility();
  }

  section.append(appLockCard);
  renderLockSection();

  // --- Install app --------------------------------------------------------------------------
  const installCard = document.createElement("fieldset");
  installCard.className = "interval-group pwa-install";

  const installLegend = document.createElement("legend");
  installLegend.textContent = "Install app";
  installCard.append(installLegend);

  const installStatus = document.createElement("p");
  installStatus.className = "device-meta";

  const installButton = document.createElement("button");
  installButton.type = "button";
  installButton.textContent = "Install app";
  installButton.hidden = true;

  const installMessage = document.createElement("p");
  installMessage.className = "device-meta pwa-install-message";
  installMessage.hidden = true;

  installCard.append(installStatus, installButton, installMessage);
  section.append(installCard);

  let installInFlight = false;

  function renderInstall(state) {
    const model = installSectionModel(state);
    installStatus.textContent = model.text;
    installButton.hidden = !model.showButton;
    installButton.disabled = model.buttonDisabled;
    installButton.textContent = model.buttonLabel;
    installMessage.textContent = model.message;
    installMessage.hidden = model.message === "";
  }

  async function handleInstall() {
    if (installInFlight) return;
    installInFlight = true;
    installButton.disabled = true;
    try {
      await promptInstall();
    } catch {
      // promptInstall returns a sealed outcome and settles its own busy state; this keeps the
      // local guard settled too if a future adapter throws.
    } finally {
      installInFlight = false;
      renderInstall(pwaSnapshot());
    }
  }

  installButton.addEventListener("click", () => {
    void handleInstall();
  });

  renderInstall(pwaSnapshot());
  const unsubscribeInstall = subscribePwa((state) => {
    if (!section.isConnected) {
      unsubscribeInstall();
      return;
    }
    renderInstall(state);
  });
  window.addEventListener("hashchange", () => unsubscribeInstall(), { once: true });

  // --- Detail panes -------------------------------------------------------------------------
  const panes = document.createElement("fieldset");
  panes.className = "interval-group";

  const panesLegend = document.createElement("legend");
  panesLegend.textContent = "Detail panes";
  panes.append(panesLegend);

  function checkboxRow({ id, label, hint, checked, onChange }) {
    const row = document.createElement("label");
    row.className = "checkbox-row";
    row.htmlFor = id;

    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked));

    const text = document.createElement("span");
    text.textContent = label;

    row.append(input, text);

    const wrapper = document.createElement("div");

    const hintText = document.createElement("p");
    hintText.className = "device-meta";
    hintText.textContent = hint;

    wrapper.append(row, hintText);
    return wrapper;
  }

  panes.append(
    checkboxRow({
      id: "setting-scrollable-panes",
      label: "Scrollable panes",
      hint: "Long lists scroll inside the pane instead of stretching the whole page.",
      checked: prefs.scrollablePanes,
      onChange: (checked) => {
        const next = savePreferences({ scrollablePanes: checked });
        applyPreferences(next);
        prefs = next;
      },
    }),
  );

  panes.append(
    checkboxRow({
      id: "setting-collapsible-rail",
      label: "Collapsible rail",
      hint: "On phones and tablets the pane rail opens inline above the pane; this controls laptop and desktop screens.",
      checked: prefs.collapsibleRail,
      onChange: (checked) => {
        const next = savePreferences({ collapsibleRail: checked });
        applyPreferences(next);
        prefs = next;
      },
    }),
  );

  section.append(panes);

  // --- Export to Sheets ---------------------------------------------------------------------
  const exportCard = document.createElement("fieldset");
  exportCard.className = "interval-group";

  const exportLegend = document.createElement("legend");
  exportLegend.textContent = "Export to Sheets";
  exportCard.append(exportLegend);

  const watermarkNote = document.createElement("p");
  watermarkNote.className = "device-meta";
  watermarkNote.textContent =
    "The export watermark is per-spreadsheet, so a newly chosen sheet receives the device's full history on the next export.";
  exportCard.append(watermarkNote);

  const linkStatus = document.createElement("div");
  exportCard.append(linkStatus);

  const form = document.createElement("form");
  // Native URL constraint validation would block the submit event for the bare spreadsheet IDs the
  // label and normalizeSpreadsheetId accept, and would hide INVALID_SPREADSHEET_ID_MESSAGE for
  // invalid text; let the submit handler own validation.
  form.noValidate = true;

  const label = document.createElement("label");
  label.textContent = "Spreadsheet link or ID";
  label.htmlFor = "settings-spreadsheet";

  const input = document.createElement("input");
  input.id = "settings-spreadsheet";
  input.type = "url";
  input.placeholder = "https://docs.google.com/spreadsheets/d/…";
  input.autocomplete = "off";

  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save link";

  const status = document.createElement("p");
  status.className = "device-meta";
  status.setAttribute("role", "status");

  form.append(label, input, save, status);
  exportCard.append(form);
  section.append(exportCard);

  function showSavedLink(id) {
    if (id === null || id === undefined) {
      const none = document.createElement("p");
      none.className = "device-meta";
      none.textContent = "No spreadsheet link saved yet.";
      linkStatus.replaceChildren(none);
      return;
    }

    const saved = document.createElement("p");
    saved.className = "device-meta";
    saved.textContent = "Saved spreadsheet: ";

    const link = document.createElement("a");
    link.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `https://docs.google.com/spreadsheets/d/${id}`;
    saved.append(link);

    linkStatus.replaceChildren(saved);
  }

  async function loadLink() {
    linkStatus.replaceChildren(note("Loading saved spreadsheet link…"));

    const outcome = await readSpreadsheetLink();
    if (!outcome.ok) {
      linkStatus.replaceChildren(
        banner({
          kind: "error",
          message: `Could not read the saved spreadsheet link: ${outcome.message}`,
          onRetry: () => loadLinkInto(),
        }),
      );
      return;
    }

    showSavedLink(outcome.value);
  }

  function loadLinkInto() {
    settleRender(linkStatus, loadLink(), {
      message: "The saved spreadsheet link could not be read.",
      onRetry: () => loadLinkInto(),
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;

    const normalized = normalizeSpreadsheetId(input.value);
    if (normalized === null) {
      status.className = "banner banner-error";
      status.textContent = INVALID_SPREADSHEET_ID_MESSAGE;
      return;
    }

    save.disabled = true;
    status.className = "device-meta";
    status.textContent = "Saving…";

    try {
      const outcome = await saveSpreadsheetLink(normalized);

      if (!outcome.ok) {
        status.textContent = `Could not save: ${outcome.message}`;
        return;
      }

      showSavedLink(outcome.value);
      input.value = "";
      status.textContent = "Saved. The next export uses this spreadsheet.";
    } catch (error) {
      status.textContent = `Could not save: ${
        error instanceof Error && error.message !== "" ? error.message : "an unexpected error occurred."
      }`;
    } finally {
      save.disabled = false;
    }
  });

  loadLinkInto();
  return section;
}

function note(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}
