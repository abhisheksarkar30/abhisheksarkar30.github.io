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
