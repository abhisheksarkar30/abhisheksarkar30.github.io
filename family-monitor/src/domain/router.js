/**
 * Hash routing: pure and total.
 *
 * The web app is published at the project root (`/family-monitor/`), so history routing would need a
 * server rewrite the static host does not provide. Hash routing needs none, and a wrong deep link
 * degrades to a route the app knows instead of a host 404 — which is what lets an earlier bead link
 * to a route a later bead finishes.
 */

/** The five analytics panes, in the Android rail's order. */
export const PANES = ["dashboard", "callers", "search", "events", "sms"];

export const DEFAULT_PANE = "dashboard";

const DEVICES_FALLBACK = { name: "devices" };

/**
 * Build a route from a `location.hash`. Total: every input, including `""`, `"#"`, an unknown
 * pane, a malformed percent-escape or a wrong shape, returns a route this app can render.
 */
export function parseRoute(hash) {
  if (typeof hash !== "string") return { ...DEVICES_FALLBACK };

  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw.startsWith("/")) return { ...DEVICES_FALLBACK };

  const parts = raw.split("/").filter((part) => part.length > 0);
  if (parts.length === 0) return { ...DEVICES_FALLBACK };

  const head = parts[0];
  const rest = parts.slice(1);

  if (head === "signin" && rest.length === 0) return { name: "signin" };

  if (head === "settings" && rest.length === 0) return { name: "settings" };

  if (head === "devices") {
    if (rest.length === 0) return { name: "devices" };

    const deviceId = decodeSegment(rest[0]);
    if (deviceId === null) return { ...DEVICES_FALLBACK };

    if (rest.length === 2 && rest[1] === "rebind") {
      return { name: "rebind", deviceId };
    }
    if (rest.length === 2) {
      const pane = PANES.includes(rest[1]) ? rest[1] : DEFAULT_PANE;
      return { name: "device", deviceId, pane };
    }
    return { ...DEVICES_FALLBACK };
  }

  if (head === "pair") {
    if (rest.length === 0) return { name: "pair" };
    if (rest.length === 2 && rest[0] === "rebind") {
      const deviceId = decodeSegment(rest[1]);
      if (deviceId === null) return { ...DEVICES_FALLBACK };
      return { name: "pairRebind", deviceId };
    }
    return { ...DEVICES_FALLBACK };
  }

  return { ...DEVICES_FALLBACK };
}

/** The inverse. Always returns a hash beginning `#/`. */
export function formatRoute(route) {
  if (route === null || typeof route !== "object") return "#/devices";

  switch (route.name) {
    case "signin":
      return "#/signin";
    case "settings":
      return "#/settings";
    case "pair":
      return "#/pair";
    case "pairRebind":
      return `#/pair/rebind/${encodeSegment(route.deviceId)}`;
    case "rebind":
      return `#/devices/${encodeSegment(route.deviceId)}/rebind`;
    case "device":
      return `#/devices/${encodeSegment(route.deviceId)}/${paneOf(route)}`;
    case "devices":
      return "#/devices";
    default:
      return "#/devices";
  }
}

function paneOf(route) {
  return PANES.includes(route.pane) ? route.pane : DEFAULT_PANE;
}

function encodeSegment(value) {
  return encodeURIComponent(value == null ? "" : String(value));
}

/**
 * `decodeURIComponent` throws on a malformed escape (`%zz`). Total parsing is a requirement here,
 * so a malformed id is a decode failure the caller treats as an unknown route — never a throw.
 */
function decodeSegment(value) {
  try {
    const decoded = decodeURIComponent(value);
    return decoded.length === 0 ? null : decoded;
  } catch {
    return null;
  }
}
