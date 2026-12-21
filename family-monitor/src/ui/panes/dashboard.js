/**
 * The Dashboard pane, built only from the ported pure modules.
 *
 * The calls-per-day chart is plain DOM bars: a chart library is a dependency, and a dependency
 * needs a build step the app does not have.
 */
import { getCallEvents, getSystemEvents } from "../../data/events.js";
import { callsByDayWindow, summarizeCallsByContact } from "../../domain/calls.js";
import { groupEventsByType, hasDetails, stopReasonLabel } from "../../domain/eventSections.js";
import { formatCallDuration, formatContactDuration, formatEventTimestamp } from "../../domain/format.js";
import { computeLocationFreshness } from "../../domain/freshness.js";
import { deviceStatusLabel } from "../../domain/deviceStatus.js";
import { listState } from "../../domain/outcome.js";
import { banner } from "../components/banners.js";
import { renderCallList } from "../components/callList.js";
import { empty } from "../components/empty.js";
import { openDialog } from "../components/dialog.js";
import { createCoordinateLink } from "../components/mapLink.js";
import { resetPaneScroll } from "../components/paneScroll.js";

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

  const content = document.createElement("div");
  content.className = "dashboard-content";

  function showOverview() {
    content.replaceChildren(
      renderCallsPerDay(calls, context, showDay),
      renderTypeCounts(systems, context),
    );
  }

  function showDay(day) {
    content.replaceChildren(
      renderDayDetail(day, context, () => {
        showOverview();
        resetPaneScroll(section);
      }),
    );
    resetPaneScroll(section);
  }

  showOverview();
  section.append(content);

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
      ` (±${Math.round(fix.accuracy)} m), captured ${captured}${freshness.kind === "stale" ? " (stale)" : ""}.`,
    );
  }
  container.append(location);
}

function renderCallsPerDay(calls, context, onDaySelected) {
  const block = document.createElement("section");
  block.className = "chart-block";

  const heading = document.createElement("h4");
  heading.textContent = "Calls per day (last 7 days) — tap a bar for that day's calls";
  block.append(heading);

  const days = callsByDayWindow(calls, context.offset, context.now);
  if (days.every((day) => day.count === 0)) {
    block.append(empty("No calls in the last 7 days"));
    return block;
  }

  const max = days.reduce((highest, day) => Math.max(highest, day.count), 0);
  const chart = document.createElement("div");
  chart.className = "bar-chart";

  for (const day of days) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "bar-row";
    row.disabled = day.count === 0;
    row.addEventListener("click", () => onDaySelected(day));

    const label = document.createElement("span");
    label.className = "bar-label";
    label.textContent = day.label;

    const track = document.createElement("span");
    track.className = "bar-track";
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.width = `${Math.round((day.count / max) * 100)}%`;
    track.append(bar);

    const value = document.createElement("span");
    value.className = "bar-value";
    value.textContent = String(day.count);

    row.append(label, track, value);
    chart.append(row);
  }

  block.append(chart);
  const caption = document.createElement("p");
  caption.className = "device-meta";
  caption.textContent = "Each bar = calls that day";
  block.append(caption);
  return block;
}

function renderDayDetail(day, context, onBack) {
  const block = document.createElement("section");
  block.className = "chart-block day-detail";

  const header = document.createElement("div");
  header.className = "day-detail-header";

  const back = document.createElement("button");
  back.type = "button";
  back.className = "back-button";
  back.textContent = "← Back";
  back.addEventListener("click", onBack);

  const heading = document.createElement("h4");
  heading.textContent = `Calls on ${day.date}`;
  header.append(back, heading);
  block.append(header);

  if (day.calls.length === 0) {
    block.append(empty("No calls recorded on this day."));
    return block;
  }

  const groups = summarizeCallsByContact(day.calls);
  const list = document.createElement("ul");
  list.className = "contact-list";

  for (const group of groups) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "contact-row";

    const identity = document.createElement("span");
    identity.className = "contact-identity";

    const name = document.createElement("span");
    name.className = "contact-name";
    name.textContent = group.displayName ?? group.number;
    identity.append(name);

    if (group.displayName !== null) {
      const number = document.createElement("span");
      number.className = "contact-number";
      number.textContent = group.number;
      identity.append(number);
    }

    const metrics = document.createElement("span");
    metrics.className = "contact-metrics";
    metrics.textContent = `${group.count} ${group.count === 1 ? "call" : "calls"} · ${formatContactDuration(group.totalDurationSec)}`;

    button.append(identity, metrics);
    button.addEventListener("click", () => {
      openDialog({
        title: group.displayName === null ? group.number : `${group.displayName} — ${group.number}`,
        children: renderContactCalls(group.calls, context),
      });
    });

    item.append(button);
    list.append(item);
  }

  block.append(list);
  return block;
}

function renderContactCalls(calls, context) {
  return renderCallList(calls, context, formatCallDuration);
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
        ` (±${Math.round(row.location.accuracy)} m)`,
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
