/**
 * The Sheets-export decisions, ported from `SelectEventsToExport.kt` and `SpreadsheetReference.kt`.
 *
 * One rule above all: `error.message` from Google is **never** read. It is the one free-text field
 * in an error body and the one Google echoes rejected cell values into (a minor's numbers and
 * contact names), so only `error.status` and a machine `reason` are parsed.
 *
 * `exportTargets` is the one decision here with no Kotlin counterpart: the Android export is driven
 * from a screen that has already loaded its list, the web export has to resolve its own.
 */
import { ok, rejected } from "./outcome.js";

/**
 * The device set an export run may touch, from a `listDevices()` outcome.
 *
 * The list read is the authority: a rejection passes through unchanged (never "no devices"), and
 * `ok([])` stays an empty list so the caller can say "nothing to export" instead of requesting
 * Sheets access and appending nothing. Anything that is not an outcome, or whose value is not an
 * array, is a wiring bug, and it is reported as one rather than becoming an empty loop (or, for a
 * bare `{}`, an `undefined` sentence in the UI).
 */
export function exportTargets(listOutcome) {
  if (listOutcome === null || listOutcome === undefined) {
    return rejected("list-not-loaded", "The device list has not loaded yet.");
  }
  if (typeof listOutcome.ok !== "boolean") {
    return rejected("list-malformed", "The device list could not be read.");
  }
  if (listOutcome.ok !== true) return listOutcome;
  if (!Array.isArray(listOutcome.value)) {
    return rejected("list-malformed", "The device list could not be read.");
  }
  return ok(listOutcome.value);
}

/** Strictly greater-than: re-running an export never re-appends an already-exported row. */
export function selectEventsToExport(events, lastExportedCallTime, callTimeOf) {
  const toExport = events.filter((event) => callTimeOf(event) > lastExportedCallTime);
  const newWatermark = toExport.length === 0
    ? lastExportedCallTime
    : Math.max(lastExportedCallTime, ...toExport.map(callTimeOf));
  return { toExport, newWatermark };
}

/**
 * The seven columns the Android export appends, in order. `Instant.toString()` prints
 * `2026-10-14T12:15:00Z` (no fraction when the millis are zero), so the JS ISO string is trimmed to
 * match rather than shipping `.000`.
 */
export function callEventToRow(deviceLabel, event) {
  return [
    deviceLabel,
    event.eventId,
    event.number,
    event.direction,
    new Date(event.callTime).toISOString().replace(".000Z", "Z"),
    event.durationSec,
    event.contactName === null || event.contactName === undefined ? "" : event.contactName,
  ];
}

/** One dotted-key merge write: no read, no branch, and other sheets' entries are untouched. */
export function watermarkWrite(spreadsheetId, timestamp) {
  return { fields: { [`watermarks.${spreadsheetId}`]: timestamp }, merge: true };
}

/**
 * The per-spreadsheet watermark. A doc with no `watermarks` map but the pre-GI-102 scalar cursor
 * resolves to that cursor — without this, every older install re-appends its whole call history.
 */
export function watermarkFromFields(fields, spreadsheetId) {
  const watermarks = fields === null || fields === undefined ? null : fields.watermarks;
  if (watermarks !== null && watermarks !== undefined && typeof watermarks === "object") {
    const value = watermarks[spreadsheetId];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }

  const legacy = fields === null || fields === undefined ? undefined : fields.lastExportedCallTime;
  if (typeof legacy === "number" && Number.isFinite(legacy)) return legacy;

  return 0;
}

const BARE_ID = /^[A-Za-z0-9_-]+$/;

/**
 * A spreadsheet id from a pasted URL or a bare id. `"Publish to web"` links
 * (`/spreadsheets/d/e/{key}/pubhtml`) are rejected: `e/` is a publish key the API cannot address.
 */
export function normalizeSpreadsheetId(raw) {
  const trimmed = raw === null || raw === undefined ? "" : String(raw).trim();
  if (trimmed === "") return null;

  const marker = "/spreadsheets/d/";
  const at = trimmed.indexOf(marker);
  if (at >= 0) {
    const rest = trimmed.slice(at + marker.length);
    if (rest.startsWith("e/")) return null;
    const id = rest.split("/")[0].split("?")[0].split("#")[0];
    return id === "" ? null : id;
  }

  return BARE_ID.test(trimmed) ? trimmed : null;
}

const SERVICE_DISABLED_REASON = "SERVICE_DISABLED";
const INSUFFICIENT_SCOPE_REASON = "ACCESS_TOKEN_SCOPE_INSUFFICIENT";
const PERMISSION_DENIED_STATUS = "PERMISSION_DENIED";

export const INVALID_SPREADSHEET_ID_MESSAGE = "That doesn't look like a Google Sheets link or ID.";
export const INVALID_ID_CODE = "invalid-spreadsheet-id";
export const API_DISABLED_CODE = "sheets-api-disabled";

const SHEETS_403_HEDGE =
  "Google refused it: either this account can't edit that spreadsheet, or its Sheets quota ran out. Check the sheet's sharing, then retry.";

const API_DISABLED_HINT =
  "The Google Sheets API isn't enabled on this app's Google Cloud project — enable it in the Cloud Console (APIs & Services → Library → Google Sheets API), then retry.";
const INSUFFICIENT_SCOPE_HINT =
  "Sign-in didn't include permission to edit Sheets. Sign out and sign in again, approving the spreadsheet access when asked.";
const SPREADSHEET_SHARING_HINT =
  "This Google account doesn't have permission to edit that spreadsheet. Make sure it's shared with this account for editing, and that sign-in granted the Sheets access.";

export function sheetsErrorHint(statusCode, detail) {
  const status = Number(statusCode);

  if (status === 403) {
    const reason = detail === null || detail === undefined ? null : detail.reason;
    const detailStatus = detail === null || detail === undefined ? null : detail.status;
    if (reason === SERVICE_DISABLED_REASON) return API_DISABLED_HINT;
    if (reason === INSUFFICIENT_SCOPE_REASON) return INSUFFICIENT_SCOPE_HINT;
    if (reason === "insufficientPermissions" || reason === "forbidden" || detailStatus === PERMISSION_DENIED_STATUS) {
      return SPREADSHEET_SHARING_HINT;
    }
    return SHEETS_403_HEDGE;
  }

  switch (status) {
    case 400:
      return "The sheet rejected the request. Make sure the spreadsheet has at least one visible sheet.";
    case 401:
      return "Google authorization expired. Sign in again and retry.";
    case 404:
      return "Spreadsheet not found. Check the link or ID, and that the sheet still exists.";
    case 429:
      return "Too many requests right now. Try again in a minute.";
    default:
      return status >= 500 && status <= 599
        ? "Google Sheets had a server error. Try again shortly."
        : `The Sheets API rejected the request (HTTP ${status}).`;
  }
}

export function sheetsErrorCode(statusCode, detail) {
  const status = Number(statusCode);
  if (status === 403 && detail !== null && detail !== undefined && detail.reason === SERVICE_DISABLED_REASON) {
    return API_DISABLED_CODE;
  }
  return String(status);
}

/** Only the "this account/sheet pair is unusable" failures stop a whole run. */
export function isRunWideRejection(outcome) {
  if (outcome === null || outcome === undefined || outcome.ok !== false) return false;
  return (
    outcome.code === "401" ||
    outcome.code === "403" ||
    outcome.code === "404" ||
    outcome.code === INVALID_ID_CODE ||
    outcome.code === API_DISABLED_CODE
  );
}

/**
 * `error.status` and the first machine `reason` (`details[].reason` preferred, legacy
 * `errors[].reason` as fallback). A scanner, not a parser: null for a blank, non-JSON, truncated or
 * detail-less body, and never a throw.
 */
export function parseSheetsErrorDetail(body) {
  const text = body === null || body === undefined ? "" : String(body);
  if (text.trim() === "") return null;

  const errorAt = text.indexOf('"error"');
  if (errorAt < 0) return null;

  const status = stringAfterKey(text, text.indexOf('"status"', errorAt));
  const reason = firstReasonIn(text, "details") ?? firstReasonIn(text, "errors");
  if (status === null && reason === null) return null;

  return { status, reason };
}

function firstReasonIn(text, label) {
  const key = `"${label}"`;
  const at = text.indexOf(key);
  if (at < 0) return null;

  const array = arrayAfterKey(text, at);
  if (array === null) return null;

  const reasonKey = '"reason"';
  let from = 0;
  while (true) {
    const index = array.indexOf(reasonKey, from);
    if (index < 0) return null;
    const value = stringAfterKey(array, index);
    if (value !== null) return value;
    from = index + reasonKey.length;
  }
}

function stringAfterKey(text, keyIndex) {
  if (keyIndex < 0) return null;
  const colon = text.indexOf(":", keyIndex);
  if (colon < 0) return null;

  let open = colon + 1;
  while (open < text.length && /\s/.test(text[open])) open += 1;
  if (open >= text.length || text[open] !== '"') return null;

  const close = text.indexOf('"', open + 1);
  if (close < 0) return null;

  const value = text.slice(open + 1, close);
  return value.trim() === "" ? null : value;
}

function arrayAfterKey(text, keyIndex) {
  if (keyIndex < 0) return null;
  const colon = text.indexOf(":", keyIndex);
  if (colon < 0) return null;

  const open = text.indexOf("[", colon);
  if (open < 0) return null;

  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "[") depth += 1;
    else if (text[index] === "]") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  return null;
}
