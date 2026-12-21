/**
 * Timestamp formatting, ported from `EventSections.kt`'s `formatEventTimestamp`.
 *
 * The Java pattern is `d MMM yyyy, h:mm a` — `14 Oct 2026, 5:45 PM`. `toLocaleString()` does not
 * reproduce that layout in any runtime, so the string is assembled from `formatToParts`. Both the
 * locale and the zone are arguments; the machine's own zone and locale are never read.
 */
export function formatEventTimestamp(millis, { locale = "en-US", timeZone } = {}) {
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  const parts = formatter.formatToParts(new Date(millis));
  const value = (type) => {
    const part = parts.find((candidate) => candidate.type === type);
    return part === undefined ? "" : part.value;
  };

  return `${value("day")} ${value("month")} ${value("year")}, ${value("hour")}:${value("minute")} ${value("dayPeriod")}`;
}

/** Per-call day-detail duration, matching Android's `formatCallDuration` (`m s` always). */
export function formatCallDuration(durationSec) {
  const seconds = Math.max(0, Math.round(Number(durationSec) || 0));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/**
 * Contact-total duration, matching Android's `formatAggregateDurationMinutesOnly`: 1..59 seconds
 * render as `${n}s`, otherwise whole minutes (0 stays `0 min`).
 */
export function formatContactDuration(totalDurationSec) {
  const seconds = Math.max(0, Math.round(Number(totalDurationSec) || 0));
  if (seconds >= 1 && seconds <= 59) return `${seconds}s`;
  return `${Math.floor(seconds / 60)} min`;
}
