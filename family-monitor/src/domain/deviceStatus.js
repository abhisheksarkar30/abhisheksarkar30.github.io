/**
 * The non-DOM half of the device-state decision the device list and the detail host share.
 *
 * Both hosts read the same two documents — `devices/{id}` and `devices/{id}/appConfig/config` — and
 * either read can fail on its own. §3.3/R5: a failed read renders as a failure, never as data and
 * never as a guessed default; only a successful read may produce a status sentence.
 *
 * The subtlety this module exists for: a **missing** config document is `ok(null)`, not a rejection
 * — the child is on the compiled-in cadences, so the default threshold is the truth there. A
 * **rejected** config read is the case that must never become 30 minutes: that would show a device
 * on a 60-minute cadence as "Offline" after 31 minutes of silence because the parent's read failed,
 * which is exactly the R5 lie. In that case the threshold is `null` and the caller must state that
 * the online status is unknown rather than pick either answer.
 */
import { DEFAULT_ON_DEMAND_CHECK_MINUTES } from "./appConfig.js";
import {
  computeDeviceOnlineStatus,
  computeLocationFreshness,
  computeMonitoringDown,
  onlineThresholdMillis,
} from "./freshness.js";
import { listState } from "./outcome.js";

/**
 * `{kind: "loading"}` before the reads resolve, `{kind: "error", message}` when the device read
 * failed, `{kind: "empty"}` when the device document is gone, and otherwise
 *
 *   `{kind: "data", device, thresholdMillis, online, monitoringDown, freshness}`
 *
 * where `thresholdMillis` and `online` are `null` exactly when the config read failed — "unknown",
 * which is a state the caller has to render, not a value it may print as Offline. `freshness` is
 * independent: the location-staleness window is its own rule (`Freshness.kt:34-42`), not the
 * check-in interval.
 */
export function deviceStatus(deviceOutcome, configOutcome, nowMillis) {
  const deviceState = listState(deviceOutcome);
  if (deviceState.kind === "loading") return { kind: "loading" };
  if (deviceState.kind === "error") {
    return { kind: "error", message: messageOf(deviceOutcome, "Could not read this device.") };
  }

  const device = deviceOutcome.value;
  if (device === null || device === undefined) return { kind: "empty" };

  const configState = listState(configOutcome);
  if (configState.kind === "loading") return { kind: "loading" };

  let thresholdMillis = null;
  if (configState.kind === "data") {
    const config = configOutcome.value;
    thresholdMillis = config === null || config === undefined
      // No config document: the child runs the defaults, so the default window is a fact.
      ? onlineThresholdMillis(DEFAULT_ON_DEMAND_CHECK_MINUTES)
      : onlineThresholdMillis(config.onDemandCheckMinutes);
  }

  const lastSeenAt = device.lastSeenAt === undefined ? null : device.lastSeenAt;
  const location = device.lastKnownLocation === undefined ? null : device.lastKnownLocation;

  return {
    kind: "data",
    device,
    thresholdMillis,
    online: thresholdMillis === null
      ? null
      : computeDeviceOnlineStatus(lastSeenAt, nowMillis, thresholdMillis),
    monitoringDown: thresholdMillis === null
      ? false
      : computeMonitoringDown(device.monitoringServiceRunning, lastSeenAt, nowMillis, thresholdMillis),
    freshness: computeLocationFreshness(
      location === null ? null : location.locationCapturedAt,
      nowMillis,
    ),
  };
}

/**
 * Normalize a stored `batteryLevel` reading to an integer 0–100, or `null` when absent/unusable.
 *
 * `null` stays distinct from `0`: a child that never reported a battery must render the plain
 * Online/Offline word, never a fake flat-battery 0% (Android `BatteryStatus.kt:43-48`).
 */
export function batteryPercentOrNull(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * The status sentence shared by the device row, detail header and Dashboard state card.
 *
 * Mirrors Android's `deviceStatusLabel` (`BatteryStatus.kt:50-55`): no battery reading returns the
 * base word unchanged; a reading appends `· N%` and `· charging` only when charging is truly true.
 * Web has a third online state — "Online status unknown" when the config read failed — and the
 * battery reading is independent of that read, so it appends there too.
 */
export function deviceStatusLabel(online, batteryPercent, charging) {
  const base =
    online === null || online === undefined
      ? "Online status unknown"
      : online
        ? "Online"
        : "Offline";
  const percent = batteryPercentOrNull(batteryPercent);
  if (percent === null) return base;
  const withBattery = `${base} · ${percent}%`;
  return charging === true ? `${withBattery} · charging` : withBattery;
}

function messageOf(outcome, fallback) {
  const message = outcome === null || outcome === undefined ? "" : outcome.message;
  return typeof message === "string" && message !== "" ? message : fallback;
}
