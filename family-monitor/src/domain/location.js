/**
 * Location points, day buckets and the Google Maps URL builder, ported from
 * `ui/analytics/LocationDayTimeline.kt` plus the web coordinate-link contract (GI-218).
 *
 * Filtering happens at this one entry point — a `LOCATION_HOURLY` row can carry no fix — so no
 * downstream caller has to re-check.
 */

const LOCATION_TYPES = new Set(["LOCATION_HOURLY", "LOCATION_ON_DEMAND"]);

export function googleMapsUrl(lat, lng) {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    throw new TypeError("googleMapsUrl requires finite numeric coordinates");
  }
  return `https://www.google.com/maps/search/?api=1&query=${plainCoordinate(lat)},${plainCoordinate(lng)}`;
}

/** `String(value)` is exponential below 1e-6 (`1e-7`); expand it to plain decimal for the URL. */
function plainCoordinate(value) {
  const text = String(value);
  if (!/e/i.test(text)) return text;
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [mantissa, exponentText] = unsigned.split(/e/i);
  const [whole, fraction = ""] = mantissa.split(".");
  const digits = whole + fraction;
  const point = whole.length + Number(exponentText);
  const plain =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? `${digits}${"0".repeat(point - digits.length)}`
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return negative ? `-${plain}` : plain;
}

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
