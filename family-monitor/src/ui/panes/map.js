/**
 * The Map tab: a day navigator over the already-loaded system events.
 *
 * Two of its three states are decided before MapLibre is touched (no fixes; fixes present), and the
 * third — the map cannot load — still gives the parent the data as a coordinate list.
 */
import { formatEventTimestamp } from "../../domain/format.js";
import { groupLocationPointsByDay, locationPointsFrom } from "../../domain/location.js";
import { createCoordinateLink, createGoogleMapsLink } from "../components/mapLink.js";
import { createMap } from "./maplibre.js";

export function renderMap(context, rows) {
  const points = locationPointsFrom(rows);
  const days = groupLocationPointsByDay(points, context.offset);

  const section = document.createElement("section");
  section.className = "map-pane";

  if (days.length === 0) {
    section.append(note("No location fixes on record yet."));
    return section;
  }

  let selected = days.length - 1;

  const navigator = document.createElement("div");
  navigator.className = "day-nav";

  const previous = document.createElement("button");
  previous.type = "button";
  previous.textContent = "‹ Previous";

  const current = document.createElement("span");
  current.className = "day-label";

  const next = document.createElement("button");
  next.type = "button";
  next.textContent = "Next ›";

  navigator.append(previous, current, next);

  const stage = document.createElement("div");
  stage.className = "map-stage";

  section.append(navigator, stage);

  function show() {
    const day = days[selected];
    current.textContent = `${day.date} — ${day.points.length} fix${day.points.length === 1 ? "" : "es"}`;
    previous.disabled = selected === 0;
    next.disabled = selected === days.length - 1;

    stage.replaceChildren();

    if (day.points.length === 0) {
      stage.append(note("No location fixes on this day."));
      return;
    }

    const container = document.createElement("div");
    container.className = "map-container";
    stage.append(container);

    void createMap({ container, points: day.points })
      .then((map) => {
        // The map owns the container; keep a handle so a day switch can tear it down.
        stage.dataset.mapHandle = "1";
        stage.mapInstance = map;
      })
      .catch(() => {
        container.remove();
        stage.append(failureBlock(context, day));
      });
  }

  previous.addEventListener("click", () => {
    if (selected > 0) {
      selected -= 1;
      teardown(stage);
      show();
    }
  });

  next.addEventListener("click", () => {
    if (selected < days.length - 1) {
      selected += 1;
      teardown(stage);
      show();
    }
  });

  show();
  return section;
}

function teardown(stage) {
  if (stage.mapInstance !== undefined && stage.mapInstance !== null) {
    try {
      stage.mapInstance.remove();
    } catch {
      // A map already torn down by its own failure path is not an error.
    }
    stage.mapInstance = null;
  }
}

function failureBlock(context, day) {
  const block = document.createElement("div");
  block.className = "banner banner-error";
  block.setAttribute("role", "status");

  const message = document.createElement("p");
  message.textContent =
    "The map cannot be shown right now (the tile provider may be unavailable). The day's fixes are listed below.";
  block.append(message);

  const list = document.createElement("ul");
  list.className = "dialog-records";

  for (const point of day.points) {
    const item = document.createElement("li");
    const when = document.createElement("p");
    const coordinates = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
    when.append(
      `${formatEventTimestamp(point.capturedAt, { locale: "en-US", timeZone: context.zone })} — `,
      createCoordinateLink(point.lat, point.lng, coordinates),
      ` (±${Math.round(point.accuracy)} m) · `,
      createGoogleMapsLink(point.lat, point.lng),
    );
    item.append(when);
    list.append(item);
  }

  block.append(list);
  return block;
}

function note(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}
