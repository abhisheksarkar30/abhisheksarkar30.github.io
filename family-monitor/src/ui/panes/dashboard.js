/**
 * The Dashboard pane, built only from the ported pure modules.
 *
 * The calls-per-day chart is plain DOM bars: a chart library is a dependency, and a dependency
 * needs a build step the app does not have.
 */
import { getCallEvents, getSystemEvents } from "../../data/events.js";
import { callsPerDay } from "../../domain/calls.js";
import { groupEventsByType, hasDetails, stopReasonLabel } from "../../domain/eventSections.js";
import { formatEventTimestamp } from "../../domain/format.js";
import { computeLocationFreshness } from "../../domain/freshness.js";
import { deviceStatusLabel } from "../../domain/deviceStatus.js";
import { listState } from "../../domain/outcome.js";
import { banner } from "../components/banners.js";
import { empty } from "../components/empty.js";
import { openDialog } from "../components/dialog.js";
import { createCoordinateLink, createGoogleMapsLink } from "../components/mapLink.js";

export async function dashboardPane(context) {
  const [callsOutcome, systemOutcome] = await Promise.all([
    getCallEvents(context.device.deviceId),
    getSystemEvents(context.device.deviceId),
  ]);

  const section = document.createElement("section");
  section.className = "pane dashboard";

  const heading = document.createElement("h3");
  heading.textContent = "Dashboard";

  const state = document.createElement("div");
  state.className = "state-card";
  renderState(state, context);

  section.append(heading, state);

  for (const outcome of [callsOutcome, systemOutcome]) {
    if (listState(outcome).kind === "error") {
      section.append(
        banner({
          kind: "error",
          message: outcome.message,
          onRetry: () => {
            // The host owns re-loading the device; a pane retry re-runs the pane's own reads.
            void refresh(section, context);
          },
        }),
      );
      return section;
    }
  }

  const calls = callsOutcome.ok ? callsOutcome.value : [];
  const systems = systemOutcome.ok ? systemOutcome.value : [];

  section.append(renderCallsPerDay(calls, context));
  section.append(renderTypeCounts(systems, context));

  return section;
}

async function refresh(section, context) {
  const next = await dashboardPane(context);
  section.replaceWith(next);
}

function renderState(container, context) {
  const { device, now, zone } = context;

  const status = document.createElement("p");
  status.className = "device-status";
  // `online === null` means the check-in interval could not be read, so neither answer is true
  // (§3.3/R5). "Offline" here would be the very lie the dashboard exists to avoid.
  status.textContent = deviceStatusLabel(
    context.online,
    device.batteryPercent,
    device.batteryCharging,
  );
  container.append(status);

  const seen = document.createElement("p");
  seen.textContent =
    device.lastSeenAt === null
      ? "Last check-in: never."
      : `Last check-in: ${formatEventTimestamp(device.lastSeenAt, { locale: "en-US", timeZone: zone })}`;
  container.append(seen);

  const fix = device.lastKnownLocation;
  const freshness = computeLocationFreshness(fix === null ? null : fix.locationCapturedAt, now);

  const location = document.createElement("p");
  if (freshness.kind === "unknown") {
    location.textContent = "Location: none on record yet.";
  } else {
    const captured = formatEventTimestamp(fix.locationCapturedAt, { locale: "en-US", timeZone: zone });
    const coordinates = `${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`;
    location.append(
      "Location: ",
      createCoordinateLink(fix.lat, fix.lng, coordinates),
      ` (±${Math.round(fix.accuracy)} m), captured ${captured}${freshness.kind === "stale" ? " (stale)" : ""}. `,
      createGoogleMapsLink(fix.lat, fix.lng),
    );
  }
  container.append(location);
}

function renderCallsPerDay(calls, context) {
  const block = document.createElement("section");
  block.className = "chart-block";

  const heading = document.createElement("h4");
  heading.textContent = "Calls per day";
  block.append(heading);

  const days = callsPerDay(calls, context.offset);
  if (days.length === 0) {
    block.append(empty("No calls on record yet."));
    return block;
  }

  const max = days.reduce((highest, day) => Math.max(highest, day.count), 0);
  const chart = document.createElement("div");
  chart.className = "bar-chart";

  for (const day of days.slice(-14)) {
    const row = document.createElement("div");
    row.className = "bar-row";

    const label = document.createElement("span");
    label.className = "bar-label";
    label.textContent = day.date;

    const track = document.createElement("span");
    track.className = "bar-track";
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.width = `${max === 0 ? 0 : Math.round((day.count / max) * 100)}%`;
    track.append(bar);

    const value = document.createElement("span");
    value.className = "bar-value";
    value.textContent = String(day.count);

    row.append(label, track, value);
    chart.append(row);
  }

  block.append(chart);
  return block;
}

function renderTypeCounts(systems, context) {
  const block = document.createElement("section");
  block.className = "chart-block";

  const heading = document.createElement("h4");
  heading.textContent = "Events by type";
  block.append(heading);

  const sections = groupEventsByType(systems);
  if (sections.length === 0) {
    block.append(empty("No system events on record yet."));
    return block;
  }

  const list = document.createElement("ul");
  list.className = "type-counts";

  for (const section of sections) {
    const item = document.createElement("li");

    if (section.hasDetails) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${section.label} — ${section.rows.length}`;
      button.addEventListener("click", () => {
        openDialog({ title: section.label, children: renderRecords(section.rows, context) });
      });
      item.append(button);
    } else {
      const text = document.createElement("span");
      text.textContent = `${section.label} — ${section.rows.length}`;
      item.append(text);
    }

    list.append(item);
  }

  block.append(list);
  return block;
}

function renderRecords(rows, context) {
  const list = document.createElement("ul");
  list.className = "dialog-records";

  for (const row of rows) {
    const item = document.createElement("li");

    const when = document.createElement("p");
    when.textContent = formatEventTimestamp(row.timestamp, {
      locale: "en-US",
      timeZone: context.zone,
    });
    item.append(when);

    if (!hasDetails(row)) continue;

    const detail = document.createElement("p");
    if (row.location !== null) {
      const coordinates = `${row.location.lat.toFixed(4)}, ${row.location.lng.toFixed(4)}`;
      detail.append(
        createCoordinateLink(row.location.lat, row.location.lng, coordinates),
        ` (±${Math.round(row.location.accuracy)} m) · `,
        createGoogleMapsLink(row.location.lat, row.location.lng),
      );
      item.append(detail);
    }
    if (row.note !== null && row.note.trim() !== "") {
      const note = document.createElement("p");
      note.textContent =
        row.type === "SERVICE_STOPPED" ? stopReasonLabel(row.note) : row.note;
      item.append(note);
    }

    list.append(item);
  }

  return list;
}
