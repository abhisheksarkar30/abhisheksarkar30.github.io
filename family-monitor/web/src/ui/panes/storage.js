/**
 * Data & storage: counts, a retention preview, and a purge that can only run through that preview.
 *
 * The confirmation states the window, the per-subcollection counts, and that consent records are
 * never deleted. There is no path that deletes without it.
 */
import { countEvents, deleteBatches, readBelowCutoff } from "../../data/purge.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { listState } from "../../domain/outcome.js";
import { planPurgeBatches, previewCounts, purgeCutoff } from "../../domain/purgePlan.js";
import { banner } from "../components/banners.js";
import { openDialog } from "../components/dialog.js";
import { settleRender } from "../components/settleRender.js";

const DAY = 24 * 60 * 60 * 1000;
const RETENTIONS = [
  { label: "7 days", millis: 7 * DAY },
  { label: "30 days", millis: 30 * DAY },
  { label: "90 days", millis: 90 * DAY },
];

export async function renderStorage(context) {
  const section = document.createElement("section");
  section.className = "pane storage";

  const heading = document.createElement("h3");
  heading.textContent = "Data & storage";
  section.append(heading);

  const countsOutcome = await countEvents(context.device.deviceId);

  const countsState = listState(countsOutcome);
  if (countsState.kind !== "data") {
    // A rejection and an outcome that never arrived land here together. Neither is a measurement: a
    // count that was never read is never rendered as 0 (§3.3, "a failed read is not no data").
    section.append(
      banner({
        kind: "error",
        message: `${countsMessage(countsOutcome)} Nothing was changed.`,
        onRetry: () => {
          void refresh(section, context);
        },
      }),
    );
    return section;
  }

  const counts = countsOutcome.value;

  const countsCard = document.createElement("div");
  countsCard.className = "state-card";
  const countsLine = document.createElement("p");
  countsLine.textContent = `Calls ${counts.calls} · System ${counts.system} · SMS ${counts.sms}`;
  countsCard.append(countsLine);
  const retainedNote = document.createElement("p");
  retainedNote.className = "device-meta";
  retainedNote.textContent = "Consent records are kept regardless of the retention window below.";
  countsCard.append(retainedNote);
  section.append(countsCard);

  const form = document.createElement("form");
  form.className = "purge-form";

  const fieldset = document.createElement("fieldset");
  fieldset.className = "interval-group";
  const legend = document.createElement("legend");
  legend.textContent = "Delete events older than";
  fieldset.append(legend);

  const chips = document.createElement("div");
  chips.className = "chip-row";

  let selected = RETENTIONS[1];

  for (const retention of RETENTIONS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = retention.label;
    chip.className = retention === selected ? "chip selected" : "chip";
    chip.addEventListener("click", () => {
      selected = retention;
      for (const sibling of chips.querySelectorAll("button")) {
        sibling.classList.toggle("selected", sibling === chip);
      }
    });
    chips.append(chip);
  }

  fieldset.append(chips);

  const purgeButton = document.createElement("button");
  purgeButton.type = "button";
  purgeButton.textContent = "Preview and delete…";

  const status = document.createElement("div");
  status.className = "device-meta";
  status.setAttribute("role", "status");

  purgeButton.addEventListener("click", () => {
    previewInto(context, selected, status, section);
  });

  form.append(fieldset, purgeButton);
  section.append(form, status);

  return section;
}

/**
 * The one entry point for the preview read. `runPreview` writes "Reading events below the cutoff…"
 * into `status` itself, so a thrown app bug has to be settled here: otherwise that sentence stays on
 * screen for ever (§3.3's one exception is a bug rendered as an error state).
 */
function previewInto(context, retention, status, section) {
  settleRender(
    status,
    runPreview(context, retention, status, (message) => {
      void refresh(section, context, message);
    }),
    {
      message: "The purge preview could not be shown.",
      onRetry: () => previewInto(context, retention, status, section),
    },
  );
}

async function runPreview(context, retention, status, onDone) {
  status.textContent = "Reading events below the cutoff…";

  const now = Date.now();
  const cutoff = purgeCutoff(now, retention.millis);

  const outcome = await readBelowCutoff(context.device.deviceId, cutoff);
  if (!outcome.ok) {
    status.textContent = `Could not read events: ${outcome.message}`;
    return;
  }

  const { calls, systems, sms } = outcome.value;
  const counts = previewCounts(calls, systems, sms, cutoff);
  const batches = planPurgeBatches(calls, systems, sms, cutoff);

  status.textContent = "";
  confirmDialog({ context, retention, cutoff, counts, batches, onDone });
}

function confirmDialog({ context, retention, cutoff, counts, batches, onDone }) {
  const box = document.createElement("div");

  const windowLine = document.createElement("p");
  windowLine.textContent = `Retention: ${retention.label}. Events older than ${formatEventTimestamp(cutoff, { locale: "en-US", timeZone: context.zone })} (the cutoff, including a 24-hour safety margin) will be deleted.`;

  const perType = document.createElement("p");
  perType.textContent = `Call events ${counts.calls} · System events ${counts.system} · SMS events ${counts.sms}`;

  const consent = document.createElement("p");
  consent.textContent = `${counts.retainedConsent} consent record${counts.retainedConsent === 1 ? "" : "s"} in that range will be kept — consent rows are never deleted.`;

  const total = counts.calls + counts.system + counts.sms;

  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "danger";
  confirm.textContent = total === 0 ? "Nothing to delete" : `Delete ${total} event${total === 1 ? "" : "s"}`;
  confirm.disabled = total === 0;

  box.append(windowLine, perType, consent, confirm);

  const dialog = openDialog({ title: "Delete old events?", children: box });

  confirm.addEventListener("click", async () => {
    confirm.disabled = true;

    let message;
    try {
      const outcome = await deleteBatches(context.device.deviceId, batches);

      if (!outcome.ok) {
        message = `Could not delete: ${outcome.message}`;
      } else {
        const { deletedCount, failedCount } = outcome.value;
        message = failedCount > 0
          ? `Deleted ${deletedCount} events; ${failedCount} failed and remain on the device.`
          : `Deleted ${deletedCount} events.`;
      }
    } catch (error) {
      // The data layer never throws; a throw here is an app bug, and an app bug must still close
      // the dialog and end on a sentence. Otherwise the destructive flow sits on a disabled
      // "Delete" with the modal still open, which is the fourth state §3.3 forbids.
      message = `Could not delete: ${
        error instanceof Error && error.message !== "" ? error.message : "an unexpected error occurred."
      }`;
    } finally {
      confirm.disabled = false;
      dialog.close();
    }

    onDone(message);
  });
}

async function refresh(section, context, message) {
  const next = await renderStorage(context);
  section.replaceWith(next);
  if (typeof message === "string") {
    const status = next.querySelector('[role="status"]');
    if (status !== null) status.textContent = message;
  }
}

/** The sentence for a counts read that did not return data. */
function countsMessage(outcome) {
  const message = outcome === null || outcome === undefined ? "" : outcome.message;
  return typeof message === "string" && message !== ""
    ? message
    : "Could not read the stored event counts.";
}
