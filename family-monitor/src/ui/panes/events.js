/**
 * The Events pane: per-type sections, per-record dialogs, and the Events | Map tab host.
 *
 * One fetch serves both tabs — switching to the map never re-reads Firestore.
 */
import { getSystemEvents } from "../../data/events.js";
import {
  eventTypeLabel,
  groupEventsByType,
  hasDetails,
  isLocationEventType,
  stopReasonLabel,
} from "../../domain/eventSections.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { listState } from "../../domain/outcome.js";
import { empty } from "../components/empty.js";
import { openDialog } from "../components/dialog.js";
import { createCoordinateLink } from "../components/mapLink.js";
import { createUpdateCard } from "../components/updateCard.js";
import { renderMap } from "./map.js";

export async function renderEvents(context) {
  const outcome = await getSystemEvents(context.device.deviceId);

  const section = document.createElement("section");
  section.className = "pane events";

  const heading = document.createElement("h3");
  heading.textContent = "Events";

  if (listState(outcome).kind === "error") {
    const note = document.createElement("p");
    note.className = "device-meta";
    note.textContent = `Could not load events: ${outcome.message}`;
    section.append(heading, note);
    return section;
  }

  const rows = outcome.ok ? outcome.value : [];
  const updateCard = createUpdateCard(context);

  const tabs = document.createElement("div");
  tabs.className = "tab-row";

  const eventsTab = document.createElement("button");
  eventsTab.type = "button";
  eventsTab.textContent = "Events";
  eventsTab.className = "selected";

  const mapTab = document.createElement("button");
  mapTab.type = "button";
  mapTab.textContent = "Map";

  tabs.append(eventsTab, mapTab);

  const body = document.createElement("div");
  body.className = "tab-body";

  function selectEvents() {
    eventsTab.classList.add("selected");
    mapTab.classList.remove("selected");
    body.replaceChildren(updateCard, renderSections(rows, context));
  }

  function selectMap() {
    mapTab.classList.add("selected");
    eventsTab.classList.remove("selected");
    body.replaceChildren(renderMap(context, rows));
  }

  eventsTab.addEventListener("click", selectEvents);
  mapTab.addEventListener("click", selectMap);

  section.append(heading, tabs, body);
  selectEvents();

  return section;
}

function renderSections(rows, context) {
  const sections = groupEventsByType(rows);

  const container = document.createElement("div");
  container.className = "event-sections";

  if (sections.length === 0) {
    container.append(empty("No system events on record yet."));
    return container;
  }

  for (const section of sections) {
    const card = document.createElement("article");
    card.className = "event-section";

    const header = document.createElement("header");

    const title = document.createElement("h4");
    title.textContent = section.label;

    const meta = document.createElement("p");
    meta.className = "device-meta";
    meta.textContent = `${section.rows.length} record${section.rows.length === 1 ? "" : "s"} — latest ${formatEventTimestamp(section.latest, { locale: "en-US", timeZone: context.zone })}`;

    header.append(title, meta);
    card.append(header);

    const list = document.createElement("ul");
    list.className = "event-rows";

    for (const row of section.rows) {
      const item = document.createElement("li");
      const when = formatEventTimestamp(row.timestamp, { locale: "en-US", timeZone: context.zone });
      const summary = summarise(row);

      if (hasDetails(row)) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${when} — ${summary}`;
        button.addEventListener("click", () => {
          openDialog({ title: section.label, children: renderRecord(row, context) });
        });
        item.append(button);
      } else {
        const text = document.createElement("span");
        text.textContent = `${when} — ${summary}`;
        item.append(text);
      }

      list.append(item);
    }

    card.append(list);
    container.append(card);
  }

  return container;
}

function summarise(row) {
  if (row.location !== null) return "Location fix";
  if (row.note !== null && row.note.trim() !== "") {
    return row.type === "SERVICE_STOPPED" ? stopReasonLabel(row.note) : row.note;
  }
  return eventTypeLabel(row.type);
}

/**
 * A record's detail. A location row names both clocks it has: when the fix was captured and when
 * the event itself was recorded. The web client now reads through its per-tab session-scoped
 * event cache, so a cached location row also shows the local parent first-receipt time.
 */
function renderRecord(row, context) {
  const list = document.createElement("ul");
  list.className = "dialog-records";

  const item = document.createElement("li");

  const recorded = document.createElement("p");
  recorded.textContent = `Event time: ${formatEventTimestamp(row.timestamp, { locale: "en-US", timeZone: context.zone })}`;
  item.append(recorded);

  if (row.location !== null) {
    const captured = document.createElement("p");
    captured.textContent = `Fix captured: ${formatEventTimestamp(row.location.locationCapturedAt, { locale: "en-US", timeZone: context.zone })}`;
    item.append(captured);

    if (isLocationEventType(row.type) && typeof row.receivedAt === "number" && Number.isFinite(row.receivedAt)) {
      const received = document.createElement("p");
      received.textContent = `Received at: ${formatEventTimestamp(row.receivedAt, { locale: "en-US", timeZone: context.zone })}`;
      item.append(received);
    }

    const coordinates = document.createElement("p");
    const coordinatesText = `${row.location.lat.toFixed(5)}, ${row.location.lng.toFixed(5)}`;
    coordinates.append(
      createCoordinateLink(row.location.lat, row.location.lng, coordinatesText),
      ` (±${Math.round(row.location.accuracy)} m)`,
    );
    item.append(coordinates);
  }

  if (row.note !== null && row.note.trim() !== "") {
    const noteText = document.createElement("p");
    noteText.textContent =
      row.type === "SERVICE_STOPPED" ? stopReasonLabel(row.note) : row.note;
    item.append(noteText);
  }

  list.append(item);
  return list;
}
