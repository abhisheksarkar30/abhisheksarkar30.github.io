/**
 * The pure web update-approval contract, ported from Android `DeviceUpdateUi.kt` /
 * `UpdateFeed.kt` and iOS `DeviceUpdateUi.swift` / `UpdateFeed.swift`.
 *
 * No Firebase, DOM or browser globals live here: the fetch client takes its fetch/abort/timer
 * dependencies by injection (the `data/updateFeed.js` adapter supplies the browser's), and the
 * action runner takes its feed cache and device writes by injection. That keeps every parse,
 * size/timeout and in-flight race path runnable under both `jsc` and Node.
 */
import { networkError, ok, rejected } from "./outcome.js";

export const UPDATE_APK_URL_PREFIX = "https://abhisheksarkar30.github.io/family-monitor/";
export const UPDATE_FEED_URL = `${UPDATE_APK_URL_PREFIX}latest.json`;
export const UPDATE_FEED_TTL_MILLIS = 3_600_000;
export const UPDATE_FEED_MAX_BODY_BYTES = 1 << 20;
export const UPDATE_FEED_TIMEOUT_MILLIS = 10_000;
export const UP_TO_DATE_TEXT = "App is up to date";
export const UPDATE_AVAILABLE_TEXT = "Update available";
export const APPROVED_WAITING_TEXT = "Update approved — waiting for the device";
export const APPROVED_OFFLINE_TEXT = "Update approved — device offline";
export const UNAVAILABLE_TEXT = "Update check unavailable";
export const CANCEL_UPDATE_LABEL = "Cancel update request";
export const UPDATING_LABEL = "Updating…";
export const UPDATE_ACTION_FAILED_TEXT =
  "Couldn't send that to the device. Check your connection and try again.";

const UPDATE_FAILED_RETRY_LABEL = "Update failed — retry";
const UPDATE_FEED_ERROR_HINT = "Couldn't check for an update.";
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const INT32_MAX = 2_147_483_647;
const FEED_FIELDS = [
  "tag",
  "versionCode",
  "versionName",
  "apkUrl",
  "sha256",
  "size",
  "publishedAt",
];
const FAILED_DETAIL_COPY = {
  feed: "Update check failed on the device",
  mismatch: "The available version changed — approve it again",
  checksum: "The download was corrupted on the device",
  signature: "The download failed the signature check on the device",
  disk: "Not enough space on the device",
  denied: "The install was declined on the device",
  blocked: "The install was blocked on the device",
};

function nonBlankString(value) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function positiveInt32(value) {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= INT32_MAX
    ? value
    : null;
}

function positiveSafeInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1
    ? value
    : null;
}

/**
 * Parse the public `latest.json` body. Never throws, logs or echoes the input: malformed JSON,
 * non-object/array roots and every shape violation are just "no feed known" (`null`).
 */
export function parseUpdateFeed(jsonText) {
  if (typeof jsonText !== "string") return null;

  let root;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (root === null || typeof root !== "object" || Array.isArray(root)) return null;

  const tag = nonBlankString(root.tag);
  const versionCode = positiveInt32(root.versionCode);
  const versionName = nonBlankString(root.versionName);
  const apkUrl = nonBlankString(root.apkUrl);
  const sha256 = nonBlankString(root.sha256);
  const size = positiveSafeInt(root.size);
  const publishedAt = nonBlankString(root.publishedAt);

  if (
    tag === null ||
    versionCode === null ||
    versionName === null ||
    apkUrl === null ||
    sha256 === null ||
    size === null ||
    publishedAt === null
  ) {
    return null;
  }
  if (!SHA256_PATTERN.test(sha256)) return null;
  if (!apkUrl.startsWith(UPDATE_APK_URL_PREFIX)) return null;

  return { tag, versionCode, versionName, apkUrl, sha256, size, publishedAt };
}

/** Newer means strictly newer; null/non-numeric feed codes are never newer. */
export function isNewerFeed(installedCode, feedVersionCode) {
  return (
    typeof installedCode === "number" &&
    Number.isFinite(installedCode) &&
    typeof feedVersionCode === "number" &&
    Number.isFinite(feedVersionCode) &&
    feedVersionCode > installedCode
  );
}

/**
 * The update card's whole vocabulary. Returns null when the child never reported its app version
 * (an older child build). `online` is three-state: false is the only value that renders the
 * offline copy; true or null (config read failed) renders the waiting copy.
 */
export function computeDeviceUpdateUi({
  installedVersion,
  installedCode,
  feed,
  approvedCode,
  state,
  detail,
  online,
  approvedAt = null,
  stateAt = null,
  requestPending = false,
}) {
  if (installedVersion === null || installedVersion === undefined) return null;

  function model(
    stateText,
    actionLabel = null,
    actionEnabled = false,
    secondaryActionLabel = null,
  ) {
    return { installedVersion, stateText, actionLabel, actionEnabled, secondaryActionLabel };
  }

  function waitingOrOffline() {
    return model(
      online === false ? APPROVED_OFFLINE_TEXT : APPROVED_WAITING_TEXT,
      CANCEL_UPDATE_LABEL,
      true,
    );
  }

  function available() {
    if (feed === null || feed === undefined || installedCode === null || installedCode === undefined) {
      return model(UNAVAILABLE_TEXT);
    }
    if (approvedCode !== null && approvedCode !== undefined && approvedCode > installedCode) {
      return waitingOrOffline();
    }
    if (!isNewerFeed(installedCode, feed.versionCode)) return model(UP_TO_DATE_TEXT);
    return model(UPDATE_AVAILABLE_TEXT, `Allow update to ${feed.tag}`, true);
  }

  if (requestPending) return waitingOrOffline();

  const approvalPending =
    installedCode !== null &&
    installedCode !== undefined &&
    approvedCode !== null &&
    approvedCode !== undefined &&
    approvedCode > installedCode;
  if (!approvalPending || state === null || state === undefined) return available();

  const answered = approvedAt === null || stateAt === null || approvedAt <= stateAt;
  if (!answered) return waitingOrOffline();

  switch (state) {
    case "downloading":
      return model("Downloading update", UPDATING_LABEL, false);
    case "ready":
      return model("Update ready - open the app on the device to install");
    case "installing":
      return model("Installing update", UPDATING_LABEL, false);
    case "installed":
      return model("Update installed");
    case "failed": {
      const text = FAILED_DETAIL_COPY[detail];
      if (text !== undefined) {
        return model(text, UPDATE_FAILED_RETRY_LABEL, true, CANCEL_UPDATE_LABEL);
      }
      return model(UNAVAILABLE_TEXT, null, false, CANCEL_UPDATE_LABEL);
    }
    default:
      return model(UNAVAILABLE_TEXT);
  }
}

/** One-hour in-memory feed cache; failures never advance the TTL and return the last feed. */
export function createUpdateFeedCache({
  client,
  nowMillis = () => Date.now(),
  ttlMillis = UPDATE_FEED_TTL_MILLIS,
}) {
  let cachedFeed = null;
  let fetchedAt = 0;

  return {
    cached() {
      return cachedFeed;
    },
    async latest(force = false) {
      if (!force && cachedFeed !== null && nowMillis() - fetchedAt <= ttlMillis) {
        return cachedFeed;
      }
      let outcome;
      try {
        outcome = await client.fetch();
      } catch {
        outcome = { ok: false };
      }
      if (
        outcome !== null &&
        outcome !== undefined &&
        outcome.ok === true &&
        outcome.value !== null &&
        typeof outcome.value === "object"
      ) {
        cachedFeed = outcome.value;
        fetchedAt = nowMillis();
        return cachedFeed;
      }
      return cachedFeed;
    },
    clear() {
      cachedFeed = null;
      fetchedAt = 0;
    },
  };
}

/**
 * Fetch the pinned feed with injected browser primitives. Outcome mapping:
 * non-2xx -> rejected("http_<status>"), oversized -> rejected("response_too_large"),
 * parse/shape -> rejected("invalid_feed"), transport/abort/body-read -> networkError.
 */
export function createUpdateFeedClient({
  fetchImpl,
  createAbortController,
  setTimeoutImpl,
  clearTimeoutImpl,
  timeoutMillis = UPDATE_FEED_TIMEOUT_MILLIS,
  maxBodyBytes = UPDATE_FEED_MAX_BODY_BYTES,
}) {
  return {
    async fetch() {
      const controller = createAbortController();
      const timerId = setTimeoutImpl(() => controller.abort(), timeoutMillis);
      try {
        let response;
        try {
          response = await fetchImpl(UPDATE_FEED_URL, {
            method: "GET",
            headers: { Accept: "application/json" },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            cache: "no-store",
            signal: controller.signal,
          });
        } catch {
          return networkError(UPDATE_FEED_ERROR_HINT);
        }

        if (response === null || response === undefined || response.ok !== true) {
          const status =
            response !== null && response !== undefined && response.status !== undefined
              ? response.status
              : "unknown";
          return rejected(`http_${status}`, UPDATE_FEED_ERROR_HINT);
        }

        const header =
          response.headers !== null &&
          response.headers !== undefined &&
          typeof response.headers.get === "function"
            ? response.headers.get("content-length")
            : null;
        const contentLength =
          header === null || header === undefined || header === "" ? NaN : Number(header);
        if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
          return rejected("response_too_large", UPDATE_FEED_ERROR_HINT);
        }

        let bodyText;
        try {
          bodyText = await response.text();
        } catch {
          return networkError(UPDATE_FEED_ERROR_HINT);
        }
        if (typeof bodyText !== "string") {
          return rejected("invalid_feed", UPDATE_FEED_ERROR_HINT);
        }
        if (bodyText.length > maxBodyBytes) {
          return rejected("response_too_large", UPDATE_FEED_ERROR_HINT);
        }
        const feed = parseUpdateFeed(bodyText);
        if (feed === null) return rejected("invalid_feed", UPDATE_FEED_ERROR_HINT);
        return ok(feed);
      } finally {
        clearTimeoutImpl(timerId);
      }
    },
  };
}

/**
 * Copy a successful non-null object outcome onto the bound device record. Returns whether a copy
 * happened; a rejected/null/non-object outcome leaves every field untouched.
 */
export function applyDeviceOutcome(device, outcome) {
  if (
    outcome === null ||
    outcome === undefined ||
    outcome.ok !== true ||
    outcome.value === null ||
    typeof outcome.value !== "object"
  ) {
    return false;
  }
  Object.assign(device, outcome.value);
  return true;
}

function sameFeed(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  for (const field of FEED_FIELDS) {
    if (a[field] !== b[field]) return false;
  }
  return true;
}

/**
 * Attempt-token action runner for the update card. The device object and its id are bound once at
 * construction; approve()/cancel() take no arguments. Every await is followed by an attempt guard
 * before any write, state/device mutation or notification.
 */
export function createUpdateActionRunner({
  feedCache,
  approveUpdate,
  cancelUpdate,
  getDevice,
  onChange,
  device,
}) {
  const deviceId = device.deviceId;
  let attemptToken = 0;
  let requestPending = false;
  let cancelBusy = false;
  let actionFailed = false;
  let feed = feedCache.cached();

  function notify() {
    if (typeof onChange === "function") onChange();
  }

  function state() {
    return { requestPending, cancelBusy, actionFailed, feed };
  }

  async function finish(attempt, failed, fallbackFeed) {
    requestPending = false;
    cancelBusy = false;
    actionFailed = failed;
    feed = feedCache.cached() ?? fallbackFeed;
    notify();

    let deviceOutcome;
    try {
      deviceOutcome = await getDevice(deviceId);
    } catch {
      if (attempt !== attemptToken) return;
      actionFailed = true;
      notify();
      return;
    }
    if (attempt !== attemptToken) return;
    applyDeviceOutcome(device, deviceOutcome);
    notify();
  }

  async function refreshFeed() {
    const savedAttempt = attemptToken;
    let refreshed;
    try {
      refreshed = await feedCache.latest(false);
    } catch {
      return;
    }
    if (savedAttempt !== attemptToken) return;
    if (sameFeed(feed, refreshed)) return;
    feed = refreshed;
    notify();
  }

  async function approve() {
    const attempt = ++attemptToken;
    actionFailed = false;
    requestPending = true;
    cancelBusy = false;
    notify();

    let freshFeed;
    try {
      freshFeed = await feedCache.latest(true);
    } catch {
      if (attempt !== attemptToken) return;
      requestPending = false;
      cancelBusy = false;
      actionFailed = true;
      notify();
      return;
    }
    if (attempt !== attemptToken) return;

    const target = freshFeed ?? feed;
    if (target === null || target === undefined) {
      await finish(attempt, true, feed);
      return;
    }

    try {
      const outcome = await approveUpdate(deviceId, target.versionCode, target.sha256);
      if (attempt !== attemptToken) return;
      await finish(attempt, !(outcome !== null && outcome !== undefined && outcome.ok === true), target);
    } catch {
      if (attempt !== attemptToken) return;
      requestPending = false;
      cancelBusy = false;
      actionFailed = true;
      notify();
    }
  }

  async function cancel() {
    if (cancelBusy) return;
    const attempt = ++attemptToken;
    actionFailed = false;
    requestPending = false;
    cancelBusy = true;
    notify();

    try {
      const outcome = await cancelUpdate(deviceId);
      if (attempt !== attemptToken) return;
      await finish(attempt, !(outcome !== null && outcome !== undefined && outcome.ok === true), feed);
    } catch {
      if (attempt !== attemptToken) return;
      requestPending = false;
      cancelBusy = false;
      actionFailed = true;
      notify();
    }
  }

  return { state, refreshFeed, approve, cancel };
}
