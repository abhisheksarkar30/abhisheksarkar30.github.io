/**
 * The Frequent Callers pane.
 *
 * Ordering belongs to `calls.js`'s `topCallers(rows, limit, metric)` (count descending or total
 * duration descending, canonical number ascending on ties) and is **not** re-sorted here — a
 * second sort is how a stable list starts reshuffling between refreshes.
 */
import { getCallEvents } from "../../data/events.js";
import { callsPerDay, topCallers } from "../../domain/calls.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { normalizeIndianNumber } from "../../domain/phone.js";
import { listState } from "../../domain/outcome.js";
import { empty } from "../components/empty.js";
import { openDialog } from "../components/dialog.js";

const TOP_LIMIT = 25;

const METRIC_OPTIONS = [
  { metric: "count", label: "Calls", description: "Sort by call count" },
  { metric: "duration", label: "Duration", description: "Sort by total duration" },
];

export async function renderFrequent(context) {
  const outcome = await getCallEvents(context.device.deviceId);
  const state = listState(outcome);

  const section = document.createElement("section");
  section.className = "pane frequent";

  const heading = document.createElement("h3");
  heading.textContent = "Frequent Callers";
  section.append(heading);

  if (state.kind === "error") {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = `Could not load calls: ${outcome.message}`;
    section.append(note);
    return section;
  }

  const rows = outcome.ok ? outcome.value : [];
  if (rows.length === 0) {
    section.append(empty("No calls recorded yet."));
    return section;
  }

  const callersFor = (metric) => topCallers(rows, TOP_LIMIT, metric);
  let activeMetric = "count";

  const controls = document.createElement("div");
  controls.className = "tab-row";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Frequent Callers ordering");

  const metricButtons = [];
  for (const option of METRIC_OPTIONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.setAttribute("aria-label", option.description);
    button.addEventListener("click", () => renderRows(option.metric));
    metricButtons.push({ button, metric: option.metric });
    controls.append(button);
  }
  section.append(controls);

  const table = document.createElement("table");
  table.className = "data-table";

  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of ["Caller", "Contact", "Calls", "Duration"]) {
    const cell = document.createElement("th");
    cell.textContent = label;
    headRow.append(cell);
  }
  head.append(headRow);
  table.append(head);

  const body = document.createElement("tbody");

  function renderRows(metric) {
    const changed = metric !== activeMetric;
    activeMetric = metric;
    const callers = callersFor(metric);

    body.replaceChildren();
    for (const caller of callers) {
      const tr = document.createElement("tr");
      tr.className = "clickable-row";

      const number = document.createElement("td");
      const numberButton = document.createElement("button");
      numberButton.type = "button";
      numberButton.textContent = caller.number;
      numberButton.addEventListener("click", () => {
        openDialog({
          title: caller.contactName === null ? caller.number : `${caller.contactName} — ${caller.number}`,
          children: renderCallerCalls(rows, caller.number, context),
        });
      });
      number.append(numberButton);

      const contact = document.createElement("td");
      contact.textContent = caller.contactName === null ? "" : caller.contactName;

      const count = document.createElement("td");
      count.textContent = String(caller.count);

      const duration = document.createElement("td");
      duration.textContent = formatDuration(caller.totalDurationSec);

      tr.append(number, contact, count, duration);
      body.append(tr);
    }

    for (const entry of metricButtons) {
      const selected = entry.metric === metric;
      entry.button.classList.toggle("selected", selected);
      entry.button.setAttribute("aria-pressed", selected ? "true" : "false");
    }

    if (changed) {
      if (document.documentElement.dataset.scrollablePanes === "true") {
        section.closest(".detail-pane").scrollTop = 0;
      } else {
        section.scrollIntoView({ block: "start" });
      }
    }
  }

  table.append(body);

  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.append(table);
  section.append(scroll);
  renderRows(activeMetric);

  const days = callsPerDay(rows, context.offset);
  if (days.length > 0) {
    const summary = document.createElement("p");
    summary.className = "device-meta";
    const total = days.reduce((sum, day) => sum + day.count, 0);
    summary.textContent = `${total} calls across ${days.length} day${days.length === 1 ? "" : "s"}.`;
    section.append(summary);
  }

  return section;
}

/** Uses the rows already in memory — no second Firestore read. */
function renderCallerCalls(rows, canonicalNumber, context) {
  const list = document.createElement("ul");
  list.className = "dialog-records";

  const matching = rows
    .filter((row) => normalizeIndianNumber(row.number) === canonicalNumber)
    .sort((a, b) => b.callTime - a.callTime);

  for (const row of matching) {
    const item = document.createElement("li");

    const when = document.createElement("p");
    when.textContent = `${formatEventTimestamp(row.callTime, { locale: "en-US", timeZone: context.zone })} — ${row.direction}`;

    const detail = document.createElement("p");
    detail.textContent = `Duration ${formatDuration(row.durationSec)}`;

    item.append(when, detail);
    list.append(item);
  }

  if (matching.length === 0) list.append(empty("No calls for this caller."));
  return list;
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes === 0) return `${remainder}s`;
  return `${minutes}m ${remainder}s`;
}
