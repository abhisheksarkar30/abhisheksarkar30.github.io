/**
 * The Events pane's per-type sections, ported from `ui/analytics/EventSections.kt`.
 *
 * [SYSTEM_EVENT_TYPES]'s **order is the contract**: it is the parent's section order, and
 * `groupEventsByType` sorts by it, so an accidental reorder reshuffles every parent's timeline.
 * `web/tools/lint.py` asserts this array equals `SystemEventType` in `SystemEventEntity.kt`, in
 * order, by reading the Kotlin **as text**.
 */

export const SYSTEM_EVENT_TYPES = [
  "BOOT",
  "SHUTDOWN_BEST_EFFORT",
  "ADMIN_DEACTIVATION_REQUESTED",
  "ADMIN_DEACTIVATED",
  "FORCE_STOP_SUSPECTED",
  "CONSENT_ACKNOWLEDGED",
  "OTT_CALL_WHATSAPP",
  "OTT_CALL_SIGNAL",
  "LOCATION_HOURLY",
  "LOCATION_ON_DEMAND",
  "LOCATION_OFF",
  "LOCATION_ON",
  "SERVICE_STARTED",
  "SERVICE_STOPPED",
];

/** The location-event types, shared by the location filters and the Received-at detail line. */
const LOCATION_EVENT_TYPES = new Set(["LOCATION_HOURLY", "LOCATION_ON_DEMAND"]);

export function isLocationEventType(type) {
  return LOCATION_EVENT_TYPES.has(type);
}

/** `LOCATION_HOURLY` keeps its stored name while its label is "Periodic location" (GI-192). */
const LABELS = {
  BOOT: "Device boots",
  SHUTDOWN_BEST_EFFORT: "Device shutdowns",
  ADMIN_DEACTIVATION_REQUESTED: "Device-admin removal requested",
  ADMIN_DEACTIVATED: "Device admin deactivated",
  FORCE_STOP_SUSPECTED: "Possible force stop",
  CONSENT_ACKNOWLEDGED: "Consent acknowledged",
  OTT_CALL_WHATSAPP: "WhatsApp calls",
  OTT_CALL_SIGNAL: "Signal calls",
  LOCATION_HOURLY: "Periodic location",
  LOCATION_ON_DEMAND: "On-demand location",
  LOCATION_OFF: "Location turned off",
  LOCATION_ON: "Location turned on",
  SERVICE_STARTED: "Monitoring started",
  SERVICE_STOPPED: "Monitoring stopped",
};

const STOP_REASON_LABELS = {
  external: "Stopped outside the app",
  guard_failed: "Monitoring checks failed",
  foreground_failed: "Android refused to start monitoring",
  fgs_timeout: "Android stopped monitoring after a timeout",
  notification_hidden: "Monitoring paused because notifications are hidden",
  revoked: "Stopped because this device was unpaired",
};

/**
 * Friendly section text for a stored type name. An unrecognised string is **prettified and kept**
 * (`LOCATION_FOO` -> `Location foo`): a newer child build can emit a type this parent build has
 * never heard of, and it must still render.
 */
export function eventTypeLabel(type) {
  if (Object.prototype.hasOwnProperty.call(LABELS, type)) return LABELS[type];
  const prettified = String(type).toLowerCase().replace(/_/g, " ").trim();
  if (prettified === "") return String(type);
  return prettified.charAt(0).toUpperCase() + prettified.slice(1);
}

/** The `SERVICE_STOPPED` note is a fixed token; an unrecognised one is returned verbatim. */
export function stopReasonLabel(token) {
  if (Object.prototype.hasOwnProperty.call(STOP_REASON_LABELS, token)) return STOP_REASON_LABELS[token];
  return String(token);
}

/** A record has details beyond its timestamp when it carries a fix or a non-blank note. */
export function hasDetails(row) {
  return (row.location !== null && row.location !== undefined) || (row.note ?? "").trim() !== "";
}

/**
 * One section per type present, in declaration order, unknowns last and alphabetical.
 *
 * Only non-empty sections are emitted: fourteen mostly-empty cards would bury the three that matter.
 */
export function groupEventsByType(rows) {
  const groups = new Map();
  for (const row of rows) {
    const existing = groups.get(row.type);
    if (existing === undefined) groups.set(row.type, [row]);
    else existing.push(row);
  }

  const sections = [];
  for (const [type, group] of groups) {
    const newestFirst = [...group].sort((a, b) => b.timestamp - a.timestamp);
    sections.push({
      type,
      label: eventTypeLabel(type),
      rows: newestFirst,
      latest: newestFirst[0].timestamp,
      hasDetails: group.some((row) => hasDetails(row)),
    });
  }

  const order = new Map(SYSTEM_EVENT_TYPES.map((type, index) => [type, index]));
  const rank = (type) => (order.has(type) ? order.get(type) : Number.MAX_SAFE_INTEGER);

  sections.sort((a, b) => {
    const left = rank(a.type);
    const right = rank(b.type);
    if (left !== right) return left - right;
    if (a.type === b.type) return 0;
    return a.type < b.type ? -1 : 1;
  });

  return sections;
}
