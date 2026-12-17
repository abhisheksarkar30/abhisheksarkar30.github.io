/**
 * The parent's device list.
 *
 * Three states from `listState` and no fourth: loading, error (with a retry), data. `ok([])` is the
 * only empty state, and says "no devices paired yet" — a rejection or a network error must render
 * as an error, never as that sentence.
 *
 * Each row makes two reads of its own, so each row carries the same rule (`deviceStatus`, §3.3): a
 * failed read is never rendered as "Offline", "Never checked in." or "No location on record yet.",
 * and a failed config read is never turned into a guessed 30-minute window.
 */
import {
  cancelLocationRequest,
  getDevice,
  listDevices,
  requestLocation,
  revokeDevice,
} from "../data/devices.js";
import { readAppConfig } from "../data/config.js";
import {
  readSpreadsheetLink,
  requestSheetsToken,
  runExport,
  saveSpreadsheetLink,
} from "../data/export.js";
import {
  INVALID_SPREADSHEET_ID_MESSAGE,
  exportTargets,
  normalizeSpreadsheetId,
} from "../domain/exportPlan.js";
import { listState } from "../domain/outcome.js";
import { deviceStatus, deviceStatusLabel } from "../domain/deviceStatus.js";
import { formatRoute } from "../domain/router.js";
import { banner } from "./components/banners.js";
import { openDialog } from "./components/dialog.js";
import { settleRender } from "./components/settleRender.js";

export function renderDevices() {
  const section = document.createElement("section");
  section.className = "route devices";

  const heading = document.createElement("h2");
  heading.textContent = "Devices";

  const actions = document.createElement("div");
  actions.className = "list-actions";

  const exportButton = document.createElement("button");
  exportButton.type = "button";
  exportButton.textContent = "Export to Sheets";

  const exportStatus = document.createElement("div");
  exportStatus.className = "export-status";

  actions.append(exportButton);

  exportButton.addEventListener("click", () => {
    exportInto(exportStatus, exportButton);
  });

  const body = document.createElement("div");
  body.className = "device-body";

  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry";
  retry.hidden = true;
  retry.addEventListener("click", () => {
    loadInto(body, retry);
  });

  section.append(heading, actions, body, retry, exportStatus);
  loadInto(body, retry);
  return section;
}

/**
 * The one entry point for the list load. `load` renders into `body` itself, so a rejection has to
 * be settled here: without it a thrown render bug keeps the literal "Loading devices…" text for
 * ever, which is the fourth state §3.3 does not allow.
 */
function loadInto(body, retry) {
  settleRender(body, load(body, retry), {
    message: "The device list could not be shown.",
    onRetry: () => loadInto(body, retry),
  });
}

async function load(body, retry) {
  retry.hidden = true;
  body.replaceChildren(note("Loading devices…"));

  const outcome = await listDevices();
  const view = listState(outcome);

  if (view.kind === "error") {
    body.replaceChildren(errorBox(outcome.message));
    retry.hidden = false;
    return;
  }
  if (view.kind !== "data") return;

  if (outcome.value.length === 0) {
    body.replaceChildren(note("No devices paired yet. Use Pair a device to add one."));
    return;
  }

  const now = Date.now();
  const rows = [];
  for (const device of outcome.value) {
    rows.push(await buildRow(device, now, () => loadInto(body, retry)));
  }
  body.replaceChildren(...rows);
  retry.hidden = true;
}

/**
 * The one entry point for an export run. `exportAll` writes "Exporting…" into the status host, so a
 * thrown app bug has to be settled here and must always release the button: otherwise "Exporting…"
 * stays on screen with the button disabled for ever (§3.3's one exception, an app bug).
 */
function exportInto(statusNode, button) {
  settleRender(
    statusNode,
    exportAll(statusNode, button).finally(() => {
      button.disabled = false;
    }),
    {
      message: "The export could not be run.",
      onRetry: () => exportInto(statusNode, button),
    },
  );
}

/**
 * Export reads its own device list rather than borrowing the render's rows: the rows are a view, and
 * a second successful read is the only way "Export to Sheets" can neither export nothing after the
 * list changed nor export a list it never successfully read.
 */
async function exportAll(statusNode, button) {
  if (button.disabled) return;

  statusNode.replaceChildren();
  button.disabled = true;

  // Open the consent popup while this is still a user gesture. Any `await` first (the device
  // list, the link read, the paste dialog) lets the browser block it as `auth/popup-blocked`,
  // which is what "export to sheets failing" turned out to be.
  const tokenOutcome = await requestSheetsToken();
  if (!tokenOutcome.ok) {
    statusNode.append(statusLine(tokenOutcome.message));
    button.disabled = false;
    return;
  }

  const targetsOutcome = exportTargets(await listDevices());
  if (!targetsOutcome.ok) {
    statusNode.append(statusLine(`${targetsOutcome.message} Nothing was exported.`));
    button.disabled = false;
    return;
  }

  if (targetsOutcome.value.length === 0) {
    statusNode.append(statusLine("No devices are paired, so there is nothing to export."));
    button.disabled = false;
    return;
  }

  const link = await readSpreadsheetLink();
  if (!link.ok) {
    statusNode.append(statusLine(link.message));
    button.disabled = false;
    return;
  }

  let spreadsheetId = link.value;
  if (spreadsheetId === null) {
    spreadsheetId = await promptForSpreadsheet();
    if (spreadsheetId === null) {
      button.disabled = false;
      return;
    }
  }

  statusNode.append(statusLine("Exporting…"));
  const run = await runExport({ devices: targetsOutcome.value, spreadsheetId });
  button.disabled = false;

  if (!run.ok) {
    statusNode.replaceChildren(statusLine(run.message));
    return;
  }

  statusNode.replaceChildren(
    ...run.value.map((result) => {
      if (result.status === "exported") {
        return statusLine(`${result.label}: exported ${result.rows} row${result.rows === 1 ? "" : "s"}.`);
      }
      if (result.status === "up-to-date") {
        return statusLine(`${result.label}: nothing new.`);
      }
      return statusLine(`${result.label}: failed — ${result.message}`);
    }),
  );
}

/** Resolve to a saved spreadsheet id, or null when the parent cancels. */
function promptForSpreadsheet() {
  return new Promise((resolve) => {
    const box = document.createElement("div");

    const label = document.createElement("label");
    label.textContent = "Spreadsheet link or ID";
    label.htmlFor = "export-spreadsheet";

    const input = document.createElement("input");
    input.id = "export-spreadsheet";
    input.type = "url";
    input.placeholder = "https://docs.google.com/spreadsheets/d/…";
    input.autocomplete = "off";

    const error = document.createElement("p");
    error.className = "banner banner-error";
    error.hidden = true;
    error.setAttribute("role", "alert");

    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Use this sheet";

    box.append(label, input, error, save);

    let settled = false;
    const dialog = openDialog({ title: "Export to Sheets", children: box });

    dialog.addEventListener("close", () => {
      if (settled) return;
      settled = true;
      resolve(null);
    });

    save.addEventListener("click", async () => {
      const id = normalizeSpreadsheetId(input.value);
      if (id === null) {
        error.textContent = INVALID_SPREADSHEET_ID_MESSAGE;
        error.hidden = false;
        return;
      }

      save.disabled = true;
      try {
        const saved = await saveSpreadsheetLink(id);

        if (!saved.ok) {
          error.textContent = saved.message;
          error.hidden = false;
          return;
        }

        settled = true;
        dialog.close();
        resolve(saved.value);
      } catch (thrown) {
        // The data layer never throws; a throw here is an app bug, and an app bug must still leave
        // the dialog usable and the button released (§3.3), not "Use this sheet" disabled for ever
        // with no way to close or retry.
        error.textContent =
          thrown instanceof Error && thrown.message !== ""
            ? `Could not save that link: ${thrown.message}`
            : "Could not save that link.";
        error.hidden = false;
      } finally {
        save.disabled = false;
      }
    });
  });
}

function statusLine(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}

async function buildRow(device, now, onRemoved) {
  const [detailOutcome, configOutcome] = await Promise.all([
    getDevice(device.deviceId),
    readAppConfig(device.deviceId),
  ]);

  const state = deviceStatus(detailOutcome, configOutcome, now);

  const row = document.createElement("article");
  row.className = "device-row";

  const title = document.createElement("h3");
  const label = device.deviceLabel === "" ? device.deviceId : device.deviceLabel;
  title.textContent = label;

  const link = document.createElement("a");
  link.href = formatRoute({ name: "device", deviceId: device.deviceId, pane: "dashboard" });
  link.textContent = "Open";
  title.append(" ", link);

  row.append(title);

  async function rerenderRow() {
    try {
      const next = await buildRow(device, Date.now(), onRemoved);
      row.replaceWith(next);
    } catch {
      // An app bug rather than a data failure: the row stays exactly as it is (no invented status)
      // and the next list load retries it.
    }
  }

  if (state.kind !== "data") {
    if (state.kind === "error") {
      row.append(
        banner({
          kind: "error",
          message: `${state.message} This device's status is unknown.`,
          onRetry: () => void rerenderRow(),
        }),
      );
    } else if (state.kind === "empty") {
      row.append(note("This device is not available — it may have been unpaired."));
    } else {
      row.append(note("Reading this device…"));
    }
    return row;
  }

  const status = document.createElement("p");
  status.className = "device-status";
  status.textContent = deviceStatusLabel(
    state.online,
    state.device.batteryPercent,
    state.device.batteryCharging,
  );
  row.append(status);

  // The interval the child obeys could not be read, so neither "Online" nor "Offline" is honest:
  // the 30-minute default would be a guess about a device that may check in hourly (R5).
  if (state.online === null) {
    row.append(
      banner({
        kind: "warn",
        message:
          "This device's check-in interval could not be read, so whether it is online is unknown.",
        onRetry: () => void rerenderRow(),
      }),
    );
  }

  if (state.monitoringDown) {
    const warning = document.createElement("p");
    warning.className = "banner banner-warn";
    warning.textContent =
      "Monitoring has stopped on this device — the service reported it is not running. Open the app on the device to resume.";
    row.append(warning);
  }

  const seen = document.createElement("p");
  seen.className = "device-meta";
  seen.textContent =
    state.device.lastSeenAt === null
      ? "Never checked in."
      : `Last check-in ${relativeTime(now - state.device.lastSeenAt)}.`;
  row.append(seen);

  const fix = document.createElement("p");
  fix.className = "device-meta";
  fix.textContent = describeFreshness(state.freshness);
  row.append(fix);

  const feedback = document.createElement("p");
  feedback.className = "device-meta";
  feedback.setAttribute("role", "status");

  const actions = document.createElement("div");
  actions.className = "device-actions";

  const pending = locationRequestPending(state.device);

  const locationButton = document.createElement("button");
  locationButton.type = "button";
  locationButton.textContent = pending ? "Cancel request" : "Request location";
  locationButton.addEventListener("click", async () => {
    locationButton.disabled = true;
    feedback.textContent = pending ? "Cancelling…" : "Requesting…";

    try {
      const outcome = pending
        ? await cancelLocationRequest(device.deviceId)
        : await requestLocation(device.deviceId);
      if (outcome.ok) {
        await rerenderRow();
        return;
      }
      feedback.textContent = describeFailure(outcome);
    } catch (error) {
      // The data layer never throws; a throw here is an app bug, and an app bug must still end on a
      // sentence with the button released (§3.3), never on "Requesting…" with the control disabled.
      feedback.textContent = describeFailure(describeThrown(error));
    } finally {
      locationButton.disabled = false;
    }
  });

  const reconnect = document.createElement("a");
  reconnect.href = formatRoute({ name: "rebind", deviceId: device.deviceId });
  reconnect.textContent = "Reconnect";
  reconnect.className = "action-link";

  const revoke = document.createElement("button");
  revoke.type = "button";
  revoke.textContent = "Revoke";
  revoke.className = "danger";
  revoke.addEventListener("click", () => {
    confirmRevoke(label, async () => {
      revoke.disabled = true;
      feedback.textContent = "Revoking…";
      try {
        const outcome = await revokeDevice(device.deviceId);
        if (outcome.ok) {
          onRemoved();
        } else {
          revoke.disabled = false;
          feedback.textContent = describeFailure(outcome);
        }
      } catch (error) {
        // The data layer never throws; a throw here is an app bug, and an app bug must still end
        // on a sentence rather than a permanently disabled button (§3.3).
        revoke.disabled = false;
        feedback.textContent = describeFailure(describeThrown(error));
      }
    });
  });

  actions.append(locationButton, reconnect, revoke);
  row.append(actions, feedback);

  return row;
}

/** Mirrors `FirestoreEventRepository.isLocationRequestPending`. */
function locationRequestPending(detail) {
  if (detail === null || detail.locationRequestedAt === null) return false;
  return (
    detail.locationRequestFulfilledAt === null ||
    detail.locationRequestedAt > detail.locationRequestFulfilledAt
  );
}

function confirmRevoke(label, onConfirm) {
  const box = document.createElement("div");

  const message = document.createElement("p");
  message.textContent =
    `Revoke ${label}? This device stops being monitored, its history becomes unreadable here, and it cannot be undone in this app.`;

  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.textContent = "Revoke device";
  confirm.className = "danger";

  box.append(message, confirm);
  const dialog = openDialog({ title: "Revoke device", children: box });
  confirm.addEventListener("click", () => {
    dialog.close();
    void onConfirm();
  });
}

function describeFailure(outcome) {
  if (outcome.code === "permission-denied") {
    return "This account is no longer allowed to change that device — it may have been revoked on the other parent's phone.";
  }
  return outcome.message === "" ? "Could not change that device." : outcome.message;
}

/** An unexpected throw, shaped like an outcome so one failure sentence covers both paths. */
function describeThrown(error) {
  return { code: "unexpected", message: error instanceof Error ? error.message : "" };
}

function describeFreshness(freshness) {
  if (freshness.kind === "unknown") return "No location on record yet.";
  const age = relativeTime(freshness.ageMillis);
  return freshness.kind === "fresh" ? `Last location ${age}.` : `Last location ${age} (stale).`;
}

function relativeTime(millis) {
  const seconds = Math.max(0, Math.round(millis / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function note(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}

function errorBox(message) {
  const paragraph = document.createElement("p");
  paragraph.className = "banner banner-error";
  paragraph.setAttribute("role", "alert");
  paragraph.textContent = message === "" ? "Could not load devices." : message;
  return paragraph;
}
