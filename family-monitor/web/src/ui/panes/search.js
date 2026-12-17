/**
 * The Search pane: one phone fragment, filtered by `searchCalls` (never re-implemented here).
 */
import { getCallEvents } from "../../data/events.js";
import { searchCalls } from "../../domain/calls.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { listState } from "../../domain/outcome.js";
import { empty } from "../components/empty.js";
import { table } from "../components/table.js";

export async function renderSearch(context) {
  const outcome = await getCallEvents(context.device.deviceId);

  const section = document.createElement("section");
  section.className = "pane search";

  const heading = document.createElement("h3");
  heading.textContent = "Search";
  section.append(heading);

  if (listState(outcome).kind === "error") {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = `Could not load calls: ${outcome.message}`;
    section.append(note);
    return section;
  }

  const rows = outcome.ok ? outcome.value : [];

  const form = document.createElement("form");
  form.className = "search-form";

  const label = document.createElement("label");
  label.textContent = "Phone number";
  label.htmlFor = "search-phone";

  const input = document.createElement("input");
  input.id = "search-phone";
  input.type = "search";
  input.placeholder = "e.g. 98765 or +91 98765";
  input.autocomplete = "off";

  form.append(label, input);

  const results = document.createElement("div");
  results.className = "search-results";

  function run() {
    const query = input.value.trim();
    if (query === "") {
      results.replaceChildren(empty("Type part of a number to search."));
      return;
    }

    const matches = searchCalls(rows, query).sort((a, b) => b.callTime - a.callTime);
    if (matches.length === 0) {
      results.replaceChildren(empty("No calls match that search."));
      return;
    }

    results.replaceChildren(
      table({
        columns: ["Caller", "Contact", "Time", "Direction", "Duration"],
        rows: matches.map((row) => [
          row.number,
          row.contactName,
          formatEventTimestamp(row.callTime, { locale: "en-US", timeZone: context.zone }),
          row.direction,
          `${row.durationSec}s`,
        ]),
      }),
    );
  }

  input.addEventListener("input", run);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run();
  });

  section.append(form, results);
  results.replaceChildren(empty("Type part of a number to search."));

  return section;
}
