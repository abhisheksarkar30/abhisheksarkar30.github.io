/**
 * The polling-intervals editor (GI-192). Three cadences, each with its presets and its current value
 * when that value is not a preset — never a silent snap to the nearest preset.
 */
import { readAppConfig, saveAppConfig } from "../../data/config.js";
import {
  DEFAULT_EVENT_SYNC_MINUTES,
  DEFAULT_ON_DEMAND_CHECK_MINUTES,
  DEFAULT_PERIODIC_LOCATION_MINUTES,
  PRESETS_EVENT_SYNC,
  PRESETS_ON_DEMAND,
  PRESETS_PERIODIC_LOCATION,
} from "../../domain/appConfig.js";
import { listState } from "../../domain/outcome.js";
import { banner } from "../components/banners.js";

const GROUPS = [
  {
    key: "onDemandCheckMinutes",
    label: "Check-in interval",
    hint: "How often the device reports in and picks up new settings.",
    presets: PRESETS_ON_DEMAND,
  },
  {
    key: "periodicLocationMinutes",
    label: "Periodic location",
    hint: "How often the device archives a location fix.",
    presets: PRESETS_PERIODIC_LOCATION,
  },
  {
    key: "eventSyncMinutes",
    label: "Event sync interval",
    hint: "How often captured events are uploaded.",
    presets: PRESETS_EVENT_SYNC,
  },
];

export async function renderAppConfig(context) {
  const outcome = await readAppConfig(context.device.deviceId);

  const section = document.createElement("section");
  section.className = "pane app-config";

  const heading = document.createElement("h3");
  heading.textContent = "Polling intervals";
  section.append(heading);

  if (listState(outcome).kind === "error") {
    section.append(
      banner({
        kind: "error",
        message: `${outcome.message} Nothing was changed.`,
        onRetry: () => {
          void refresh(section, context);
        },
      }),
    );
    return section;
  }

  // `readAppConfig` returns `ok(null)` when the device has no config document — that is the only
  // case that shows the defaults, and they are imported from their one home (`domain/appConfig.js`)
  // rather than restated here. A rejected read returned above, so it can never become "defaults".
  const loaded = outcome.value;
  const initial = loaded === null || loaded === undefined
    ? {
        onDemandCheckMinutes: DEFAULT_ON_DEMAND_CHECK_MINUTES,
        periodicLocationMinutes: DEFAULT_PERIODIC_LOCATION_MINUTES,
        eventSyncMinutes: DEFAULT_EVENT_SYNC_MINUTES,
      }
    : loaded;

  if (loaded === null || loaded === undefined) {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = "No intervals are configured on this device yet — the values below are the defaults.";
    section.append(note);
  }

  const explanation = document.createElement("p");
  explanation.className = "device-meta";
  explanation.textContent =
    "This page's Online/Offline indicator follows the check-in interval: a device is shown online for up to two intervals after its last check-in, so a slower cadence takes correspondingly longer to read as offline. That is expected, not a stale state.";
  section.append(explanation);

  section.append(editor(context, initial));
  return section;
}

function editor(context, initial) {
  const form = document.createElement("form");
  form.className = "interval-editor";

  const selected = {
    onDemandCheckMinutes: initial.onDemandCheckMinutes,
    periodicLocationMinutes: initial.periodicLocationMinutes,
    eventSyncMinutes: initial.eventSyncMinutes,
  };

  for (const group of GROUPS) {
    const fieldset = document.createElement("fieldset");
    fieldset.className = "interval-group";

    const legend = document.createElement("legend");
    legend.textContent = group.label;
    fieldset.append(legend);

    const hint = document.createElement("p");
    hint.className = "device-meta";
    hint.textContent = group.hint;
    fieldset.append(hint);

    const chips = document.createElement("div");
    chips.className = "chip-row";

    const current = document.createElement("span");
    current.className = "device-meta";

    function renderCurrent() {
      const onPreset = group.presets.includes(selected[group.key]);
      current.textContent = onPreset ? `Current: ${selected[group.key]} min` : `Current: ${selected[group.key]} min (custom)`;
    }

    for (const minutes of group.presets) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = `${minutes} min`;
      chip.className = selected[group.key] === minutes ? "chip selected" : "chip";
      chip.addEventListener("click", () => {
        selected[group.key] = minutes;
        for (const sibling of chips.querySelectorAll("button")) {
          sibling.classList.toggle("selected", sibling === chip);
        }
        renderCurrent();
      });
      chips.append(chip);
    }

    renderCurrent();
    fieldset.append(chips, current);
    form.append(fieldset);
  }

  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save intervals";

  const status = document.createElement("p");
  status.className = "device-meta";

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;

    save.disabled = true;
    status.textContent = "Saving…";

    try {
      const outcome = await saveAppConfig(context.device.deviceId, selected);

      if (outcome.ok) {
        status.textContent = "Saved. The device applies the new cadence on its next check-in.";
      } else {
        status.textContent = `Could not save: ${outcome.message}`;
      }
    } catch (error) {
      // The data layer never throws; a throw here is an app bug, and an app bug must still end on a
      // sentence with the button released (§3.3), never on "Saving…" with "Save" disabled for ever.
      status.textContent = `Could not save: ${
        error instanceof Error && error.message !== "" ? error.message : "an unexpected error occurred."
      }`;
    } finally {
      save.disabled = false;
    }
  });

  form.append(save, status);
  return form;
}

async function refresh(section, context) {
  const next = await renderAppConfig(context);
  section.replaceWith(next);
}
