/**
 * The global Settings page: the Android parent app's Settings surface (Theme, Scrollable panes,
 * Collapsible rail) plus the global Sheets export spreadsheet link.
 *
 * Preferences are device-local (`src/data/preferences.js`); the spreadsheet link is the shared
 * `parentSettings/{parentUid}.sheetsSpreadsheetId` field read/written by the existing export data
 * helpers. Every string is set with `textContent`.
 */
import { readSpreadsheetLink, saveSpreadsheetLink } from "../data/export.js";
import { applyPreferences, readPreferences, savePreferences } from "../data/preferences.js";
import { promptInstall, pwaSnapshot, subscribePwa } from "../data/pwa.js";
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
