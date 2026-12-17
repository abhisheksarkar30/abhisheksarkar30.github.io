/**
 * Location points and day buckets, ported from `ui/analytics/LocationDayTimeline.kt`.
 *
 * Filtering happens at this one entry point — a `LOCATION_HOURLY` row can carry no fix — so no
 * downstream caller has to re-check.
 */

const LOCATION_TYPES = new Set(["LOCATION_HOURLY", "LOCATION_ON_DEMAND"]);

/** Ascending by the fix's own capture time, never by the row's arrival time. */
export function locationPointsFrom(rows) {
  return rows
    .filter((row) => LOCATION_TYPES.has(row.type) && row.location !== null && row.location !== undefined)
    .map((row) => ({
      type: row.type,
      lat: row.location.lat,
      lng: row.location.lng,
      accuracy: row.location.accuracy,
      capturedAt: row.location.locationCapturedAt,
      note: row.note ?? null,
    }))
    .sort((a, b) => a.capturedAt - b.capturedAt);
}

/**
 * Group points into local days. The bucket zone is an **argument** — bucketing in one zone and
 * labelling in another misplaces every fix near midnight.
 */
export function groupLocationPointsByDay(points, zoneOffsetMinutes) {
  const buckets = new Map();

  for (const point of points) {
    const date = dayKey(point.capturedAt, zoneOffsetMinutes);
    const existing = buckets.get(date);
    if (existing === undefined) buckets.set(date, [point]);
    else existing.push(point);
  }

  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, dayPoints]) => ({ date, points: dayPoints }));
}

function dayKey(millis, zoneOffsetMinutes) {
  const shifted = new Date(millis + zoneOffsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
