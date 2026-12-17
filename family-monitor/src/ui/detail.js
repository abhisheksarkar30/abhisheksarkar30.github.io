/**
 * The device-detail host.
 *
 * It owns the three-state decision (§3.3) for every pane at once: loading, error (banner + retry,
 * never an empty pane), data. A pane that renders itself on a rejection would be exactly the "a
 * failed read looks like no data" bug this host exists to prevent.
 */
import { readAppConfig } from "../data/config.js";
import { getDevice } from "../data/devices.js";
import { deviceStatus } from "../domain/deviceStatus.js";
import { formatEventTimestamp } from "../domain/format.js";
import { banner } from "./components/banners.js";
import { empty } from "./components/empty.js";
import { settleRender } from "./components/settleRender.js";
import { dashboardPane } from "./panes/dashboard.js";
import { renderFrequent } from "./panes/frequent.js";
import { renderSearch } from "./panes/search.js";
import { renderEvents } from "./panes/events.js";
import { renderSms } from "./panes/sms.js";
import { renderSmsFilters } from "./panes/smsFilters.js";
import { renderAppConfig } from "./panes/appConfig.js";
import { renderStorage } from "./panes/storage.js";

/**
 * The final order each later bead splices into — `dashboard, callers, search, events, sms` — and,
 * for `OVERFLOW`, `storage, smsFilters, appConfig` with the labels `Data & storage`, `SMS filters`,
 * `Polling intervals`.
 *
 * Later beads insert with `Array.prototype.splice(index, 0, entry)` at that entry's position in the
 * final order — never index-assignment and never `push`. Those beads are independent of each other,
 * so one may land before the slots ahead of its index are filled; `splice` clamps to the current
 * length and keeps the final order correct in any landing order.
 */
export const PANES = [
  { key: "dashboard", label: "Dashboard", render: dashboardPane },
  { key: "callers", label: "Frequent Callers", render: renderFrequent },
  { key: "search", label: "Search", render: renderSearch },
  { key: "events", label: "Events", render: renderEvents },
  { key: "sms", label: "SMS", render: renderSms },
];

export const OVERFLOW = [
  { key: "storage", label: "Data & storage", render: renderStorage },
  { key: "smsFilters", label: "SMS filters", render: renderSmsFilters },
  { key: "appConfig", label: "Polling intervals", render: renderAppConfig },
];

export async function renderDetail(route) {
  const root = document.createElement("section");
  root.className = "route detail";

  const content = document.createElement("div");
  content.className = "detail-content";
  root.append(content);

  const backdrop = document.createElement("div");
  backdrop.className = "rail-backdrop";
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
  root.append(backdrop);

  let railToggle = null;

  function onKey(event) {
    if (!root.isConnected) {
      setRailOpen(false);
      return;
    }
    if (event.key === "Escape") setRailOpen(false);
  }

  function onHashChange() {
    setRailOpen(false);
  }

  function onBackdropClick() {
    setRailOpen(false);
  }

  function setRailOpen(open) {
    root.classList.toggle("rail-open", open);
    if (railToggle !== null) {
      railToggle.setAttribute("aria-expanded", open ? "true" : "false");
    }
    backdrop.hidden = !open;
    if (open) {
      document.addEventListener("keydown", onKey);
      window.addEventListener("hashchange", onHashChange);
    } else {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onHashChange);
    }
  }

  backdrop.addEventListener("click", onBackdropClick);

  /**
   * The retry path for this host. `load` renders into `content` itself, so a rejection has to be
   * settled here or a thrown render bug would leave "Loading device…" on screen for ever.
   */
  function loadInto() {
    settleRender(content, load(), {
      message: "The device page could not be shown.",
      onRetry: () => loadInto(),
    });
  }

  async function load() {
    content.replaceChildren(message("Loading device…"));

    const [deviceOutcome, configOutcome] = await Promise.all([
      getDevice(route.deviceId),
      readAppConfig(route.deviceId),
    ]);

    const now = Date.now();
    const state = deviceStatus(deviceOutcome, configOutcome, now);
    if (state.kind === "error") {
      content.replaceChildren(
        banner({ kind: "error", message: state.message, onRetry: () => loadInto() }),
      );
      return;
    }
    if (state.kind === "empty") {
      content.replaceChildren(empty("This device is not available — it may have been unpaired."));
      return;
    }
    if (state.kind !== "data") return;

    const { device, online, monitoringDown, thresholdMillis } = state;

    const header = document.createElement("header");
    header.className = "detail-header";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "rail-toggle";
    toggle.textContent = "☰";
    toggle.setAttribute("aria-controls", "detail-rail");
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => setRailOpen(!root.classList.contains("rail-open")));
    railToggle = toggle;

    const back = document.createElement("a");
    back.href = "#/devices";
    back.textContent = "← Devices";

    const title = document.createElement("h2");
    title.textContent = device.deviceLabel === "" ? device.deviceId : device.deviceLabel;

    const status = document.createElement("p");
    status.className = "device-status";
    status.textContent = online === null ? "Online status unknown" : online ? "Online" : "Offline";

    header.append(toggle, back, title, status);

    // The header may not inherit a guessed 30-minute window either: when the interval read failed,
    // Online/Offline is unstated rather than false (R5).
    if (online === null) {
      header.append(
        banner({
          kind: "warn",
          message:
            "This device's check-in interval could not be read, so whether it is online is unknown.",
          onRetry: () => loadInto(),
        }),
      );
    }

    if (monitoringDown) {
      header.append(
        banner({
          kind: "error",
          message:
            "Monitoring has stopped on this device — the service reported it is not running.",
        }),
      );
    }

    const body = document.createElement("div");
    body.className = "detail-body";

    const rail = document.createElement("nav");
    rail.className = "detail-rail";
    rail.id = "detail-rail";
    const paneHost = document.createElement("div");
    paneHost.className = "detail-pane";

    const destinations = PANES.concat(OVERFLOW);
    const requestedKey = destinations.some((pane) => pane.key === route.pane) ? route.pane : "dashboard";

    function mount(key) {
      setRailOpen(false);
      const pane = destinations.find((candidate) => candidate.key === key) ?? PANES[0];
      for (const button of rail.querySelectorAll("button")) {
        button.classList.toggle("selected", button.dataset.key === pane.key);
      }
      paneHost.replaceChildren(message("Loading…"));
      settleRender(
        paneHost,
        pane.render({
          device,
          threshold: thresholdMillis,
          now,
          zone: localTimeZone(),
          offset: localOffsetMinutes(),
          online,
          monitoringDown,
        }),
        { message: `The ${pane.label} pane could not be shown.`, onRetry: () => mount(pane.key) },
      );
    }

    for (const pane of PANES) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.key = pane.key;
      button.textContent = pane.label;
      button.addEventListener("click", () => {
        window.location.hash = `#/devices/${encodeURIComponent(route.deviceId)}/${pane.key}`;
        mount(pane.key);
      });
      rail.append(button);
    }

    // Overflow destinations are mounted in place rather than by route: `parseRoute`'s pane
    // vocabulary is the five rail panes (br-GI-194-01's contract), so these are not deep-linkable.
    for (const pane of OVERFLOW) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.key = pane.key;
      button.textContent = pane.label;
      button.className = "overflow-entry";
      button.addEventListener("click", () => mount(pane.key));
      rail.append(button);
    }

    body.append(rail, paneHost);
    content.replaceChildren(header, body);
    mount(requestedKey);
  }

  await load();
  return root;
}

function message(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}

/** The parent's own zone, read once per mount — never re-read inside a format call. */
function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function localOffsetMinutes() {
  return -new Date().getTimezoneOffset();
}

export { formatEventTimestamp };
