/**
 * The parent's SMS filter editor (GI-58). The only decision this pane makes that matters: a failed
 * read must never render as "nothing configured yet" and then let a Save overwrite the live list.
 */
import { readSmsFilterConfig, saveSmsFilterConfig } from "../../data/config.js";
import { listState } from "../../domain/outcome.js";
import { banner } from "../components/banners.js";

export async function renderSmsFilters(context) {
  const outcome = await readSmsFilterConfig(context.device.deviceId);

  const section = document.createElement("section");
  section.className = "pane sms-filters";

  const heading = document.createElement("h3");
  heading.textContent = "SMS filters";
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

  // A rejected read returned above, so `null` here means only "this device has no filter document",
  // which is the one case where the defaults are true (never a failed read rendered as defaults).
  const configured = outcome.value;
  const initial = configured === null || configured === undefined
    ? { matchAllBulkSenders: false, senderContainsList: [] }
    : configured;

  if (configured === null || configured === undefined) {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = "No filter is configured on this device yet — the settings below are defaults.";
    section.append(note);
  }

  section.append(editor(context, initial));
  return section;
}

function editor(context, initial) {
  const form = document.createElement("form");
  form.className = "filter-editor";

  const checkboxLabel = document.createElement("label");
  checkboxLabel.className = "checkbox-row";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = initial.matchAllBulkSenders === true;

  const checkboxText = document.createElement("span");
  checkboxText.textContent = "Match all bulk senders";
  checkboxLabel.append(checkbox, checkboxText);

  const listHeading = document.createElement("h4");
  listHeading.textContent = "Senders or wording to watch";

  const list = document.createElement("ul");
  list.className = "filter-list";

  const entries = [...initial.senderContainsList];

  function renderList() {
    list.replaceChildren();

    for (let index = 0; index < entries.length; index += 1) {
      const item = document.createElement("li");

      const text = document.createElement("span");
      text.textContent = entries[index];

      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.addEventListener("click", () => {
        entries.splice(index, 1);
        renderList();
      });

      item.append(text, remove);
      list.append(item);
    }

    if (entries.length === 0) {
      const none = document.createElement("li");
      none.className = "device-meta";
      none.textContent = "Nothing on the watchlist.";
      list.append(none);
    }
  }

  const addRow = document.createElement("div");
  addRow.className = "filter-add";

  const addInput = document.createElement("input");
  addInput.type = "text";
  addInput.placeholder = "add a sender or word";
  addInput.autocomplete = "off";

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.textContent = "Add";
  addButton.addEventListener("click", () => {
    const value = addInput.value.trim();
    if (value === "") return;
    entries.push(value);
    addInput.value = "";
    renderList();
  });

  addRow.append(addInput, addButton);

  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save filters";

  const status = document.createElement("p");
  status.className = "device-meta";

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;

    save.disabled = true;
    status.textContent = "Saving…";

    try {
      const outcome = await saveSmsFilterConfig(context.device.deviceId, {
        matchAllBulkSenders: checkbox.checked,
        senderContainsList: entries,
      });

      if (outcome.ok) {
        status.textContent = "Saved. The device picks this up on its next check-in.";
      } else {
        status.textContent = `Could not save: ${outcome.message}`;
      }
    } catch (error) {
      // The data layer never throws; a throw here is an app bug, and an app bug must still end on a
      // sentence with the button released (§3.3), never on "Saving…" with "Save filters" disabled.
      status.textContent = `Could not save: ${
        error instanceof Error && error.message !== "" ? error.message : "an unexpected error occurred."
      }`;
    } finally {
      save.disabled = false;
    }
  });

  renderList();
  form.append(checkboxLabel, listHeading, list, addRow, save, status);
  return form;
}

async function refresh(section, context) {
  const next = await renderSmsFilters(context);
  section.replaceWith(next);
}
