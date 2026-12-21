/**
 * Call-history analysis, ported from the Dashboard / Frequent Callers / Search screens.
 *
 * The grouping key is the canonical number, never the raw string — otherwise one person becomes
 * four Frequent Callers rows.
 */
import { UNKNOWN, nationalPart, normalizeIndianNumber } from "./phone.js";

/**
 * Calls per local day, ascending by date. An empty input is an empty array, not a zero-filled week.
 *
 * [zoneOffsetMinutes] is an argument, never the runtime's zone (IST is +330).
 */
export function callsPerDay(rows, zoneOffsetMinutes) {
  const counts = new Map();
  for (const row of rows) {
    const key = dayKey(row.callTime, zoneOffsetMinutes);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, count]) => ({ date, count }));
}

/**
 * Seven zero-filled trailing local days ending at `nowMillis` in the supplied offset, ascending.
 * Each bucket carries its `MM/dd` label, count, and newest-first calls (a copy; input untouched).
 */
export function callsByDayWindow(rows, zoneOffsetMinutes, nowMillis) {
  const days = 7;
  const keys = trailingDayKeys(nowMillis, zoneOffsetMinutes, days);
  const buckets = new Map(keys.map((key) => [key, []]));
  for (const row of rows) {
    const key = dayKey(row.callTime, zoneOffsetMinutes);
    const bucket = buckets.get(key);
    if (bucket !== undefined) bucket.push(row);
  }
  return keys.map((key) => {
    const calls = buckets.get(key).slice().sort((a, b) => b.callTime - a.callTime);
    return {
      date: key,
      label: `${key.slice(5, 7)}/${key.slice(8, 10)}`,
      count: calls.length,
      calls,
    };
  });
}

function trailingDayKeys(nowMillis, zoneOffsetMinutes, days) {
  const shifted = new Date(nowMillis + zoneOffsetMinutes * 60_000);
  const todayUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const keys = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(todayUtc - offset * 86_400_000);
    const month = String(day.getUTCMonth() + 1).padStart(2, "0");
    const date = String(day.getUTCDate()).padStart(2, "0");
    keys.push(`${day.getUTCFullYear()}-${month}-${date}`);
  }
  return keys;
}

/**
 * Callers grouped by canonical number, ranked by count descending then canonical number ascending —
 * a stable order, so the list cannot reshuffle between refreshes.
 *
 * `contactName` is the most recent non-empty name among that caller's rows.
 *
 * `metric` is `"count"` (default) or `"duration"` — the two orderings the Frequent Callers
 * toggle offers (Android `FrequentCallersScreen.kt:99-101`). Both apply the limit after ranking.
 */
export function topCallers(rows, limit, metric = "count") {
  const byNumber = new Map();

  for (const row of rows) {
    const key = normalizeIndianNumber(row.number);
    let entry = byNumber.get(key);
    if (entry === undefined) {
      entry = { number: key, contactName: null, count: 0, totalDurationSec: 0, contactAt: -Infinity };
      byNumber.set(key, entry);
    }

    entry.count += 1;
    entry.totalDurationSec += Number.isFinite(row.durationSec) ? row.durationSec : 0;

    const name = typeof row.contactName === "string" ? row.contactName : "";
    if (name !== "" && row.callTime >= entry.contactAt) {
      entry.contactName = name;
      entry.contactAt = row.callTime;
    }
  }

  const ranked = [...byNumber.values()].sort((a, b) => {
    if (metric === "duration" && a.totalDurationSec !== b.totalDurationSec) {
      return b.totalDurationSec - a.totalDurationSec;
    }
    if (metric !== "duration" && a.count !== b.count) return b.count - a.count;
    return a.number < b.number ? -1 : a.number > b.number ? 1 : 0;
  });

  const kept = limit === undefined || limit === null ? ranked : ranked.slice(0, limit);
  return kept.map((entry) => ({
    number: entry.number,
    contactName: entry.contactName,
    count: entry.count,
    totalDurationSec: entry.totalDurationSec,
  }));
}

/**
 * Contact-grouped day-detail summaries, porting Android's GI-163 `summarizeCallsByContact`:
 * canonical-number grouping, newest non-empty name, newest raw spelling (or `Unknown` for the
 * withheld bucket), total duration, and latest-call-end descending order. `calls` is newest-first.
 */
export function summarizeCallsByContact(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = normalizeIndianNumber(row.number);
    let calls = grouped.get(key);
    if (calls === undefined) {
      calls = [];
      grouped.set(key, calls);
    }
    calls.push(row);
  }
  return [...grouped.entries()]
    .map(([key, groupCalls]) => {
      const newestFirst = groupCalls.slice().sort((a, b) => b.callTime - a.callTime);
      const newest = newestFirst[0];
      const named = newestFirst.find(
        (call) => typeof call.contactName === "string" && call.contactName !== "",
      );
      const totalDurationSec = newestFirst.reduce(
        (total, call) => total + (Number.isFinite(call.durationSec) ? call.durationSec : 0),
        0,
      );
      return {
        key,
        displayName: named === undefined ? null : named.contactName,
        number: key === UNKNOWN ? UNKNOWN : newest.number,
        count: newestFirst.length,
        totalDurationSec,
        lastCallAt: newest.callTime,
        lastCallEndAt:
          newest.callTime + (Number.isFinite(newest.durationSec) ? newest.durationSec : 0) * 1000,
        calls: newestFirst,
      };
    })
    .sort((a, b) => b.lastCallEndAt - a.lastCallEndAt);
}

/**
 * In-memory phone filter, mirroring `SearchScreen.filterSearchEvents`' phone dimension: a `contains`
 * over the national digits on both sides, so a query and a stored number that differ only by
 * `+91`/`91`/`0` still match, and trailing digits match too.
 *
 * A `+91`-prefixed partial query is not stripped by the normalizer (the country code is only
 * stripped when more than ten digits follow), so its country-code-stripped form is also tried —
 * three digits is the floor, below which "the country code" is indistinguishable from a real prefix.
 *
 * Input order is preserved.
 */
export function searchCalls(rows, query) {
  const text = query === null || query === undefined ? "" : String(query).trim();
  const canonical = normalizeIndianNumber(text);

  if (canonical === UNKNOWN) {
    const needle = text.toLowerCase();
    if (needle === "") return [];
    return rows.filter((row) => String(row.number ?? "").toLowerCase().includes(needle));
  }

  const national = nationalPart(canonical);
  const altNeedle =
    national.startsWith("91") && national.length > 2 && national.slice(2).length >= 3
      ? national.slice(2)
      : null;

  return rows.filter((row) => {
    const storedCanonical = normalizeIndianNumber(row.number);
    if (storedCanonical === UNKNOWN) return false;
    const stored = nationalPart(storedCanonical);
    return stored.includes(national) || (altNeedle !== null && stored.includes(altNeedle));
  });
}

function dayKey(millis, zoneOffsetMinutes) {
  const shifted = new Date(millis + zoneOffsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
