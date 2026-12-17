/**
 * The SMS pane: filter-matched SMS *metadata* only (sender, time, matched rule) — the child never
 * captures a message body.
 */
import { getSmsEvents } from "../../data/events.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { listState } from "../../domain/outcome.js";
import { normalizeIndianNumber } from "../../domain/phone.js";
import { empty } from "../components/empty.js";
import { table } from "../components/table.js";

export async function renderSms(context) {
  const outcome = await getSmsEvents(context.device.deviceId);

  const section = document.createElement("section");
  section.className = "pane sms";

  const heading = document.createElement("h3");
  heading.textContent = "SMS";
  section.append(heading);

  if (listState(outcome).kind === "error") {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = `Could not load messages: ${outcome.message}`;
    section.append(note);
    return section;
  }

  const rows = outcome.ok ? outcome.value : [];

  const form = document.createElement("form");
  form.className = "search-form";

  const label = document.createElement("label");
  label.textContent = "Filter";
  label.htmlFor = "sms-filter";

  const input = document.createElement("input");
  input.id = "sms-filter";
  input.type = "search";
  input.placeholder = "sender or matched word";
  input.autocomplete = "off";

  form.append(label, input);
  section.append(form);

  const results = document.createElement("div");

  function run() {
    const needle = input.value.trim().toLowerCase();

    if (rows.length === 0) {
      results.replaceChildren(empty("No messages recorded yet."));
      return;
    }

    const matches = rows
      .filter((row) => {
        if (needle === "") return true;
        return (
          row.address.toLowerCase().includes(needle) ||
          normalizeIndianNumber(row.address).toLowerCase().includes(needle) ||
          (row.matchedListEntry ?? "").toLowerCase().includes(needle) ||
          row.matchedRule.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => b.smsTime - a.smsTime);

    if (matches.length === 0) {
      results.replaceChildren(empty("No messages match that filter."));
      return;
    }

    results.replaceChildren(
      table({
        columns: ["Sender", "Time", "Matched rule", "Matched entry"],
        rows: matches.map((row) => [
          normalizeIndianNumber(row.address) === "Unknown" ? row.address : normalizeIndianNumber(row.address),
          formatEventTimestamp(row.smsTime, { locale: "en-US", timeZone: context.zone }),
          row.matchedRule,
          row.matchedListEntry,
        ]),
      }),
    );
  }

  input.addEventListener("input", run);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run();
  });

  section.append(results);
  run();

  return section;
}
