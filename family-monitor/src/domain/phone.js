/**
 * The Indian-phone-number canonicalizer, ported from `PhoneNumberNormalizer.kt`.
 *
 * The point is a stable grouping key: one person stored as `+91 98765 43210`, `919876543210`,
 * `09876543210` or `9876543210` must collapse to ONE string, or Frequent Callers splits them into
 * four phantom callers.
 *
 * Withheld/unknown inputs collapse to one [UNKNOWN] sentinel, so they form a single "Unknown" row
 * rather than one row per withheld literal.
 */

/** Canonical grouping sentinel for withheld/unknown/blank numbers. */
export const UNKNOWN = "Unknown";

const COUNTRY_CODE = "91";

/** Matched case-insensitively. `-1`/`-2` must be checked before digit stripping, which would turn
 * `-1` into a bare `1`. */
const WITHHELD_TOKENS = new Set([
  "-1",
  "-2",
  "unknown",
  "private",
  "withheld",
  "restricted",
  "unavailable",
  "anonymous",
]);

export function normalizeIndianNumber(raw) {
  const trimmed = raw === null || raw === undefined ? "" : String(raw).trim();
  if (trimmed === "") return UNKNOWN;
  if (WITHHELD_TOKENS.has(trimmed.toLowerCase())) return UNKNOWN;

  // Keep digits only: this also drops the leading `+` of `+91...` and any formatting.
  const digits = trimmed.replace(/[^0-9]/g, "");
  if (digits === "") return UNKNOWN;

  const national = stripCountryCodeAndTrunk(digits);
  return national === "" ? UNKNOWN : `+${COUNTRY_CODE}${national}`;
}

/**
 * Reduce a digit string to its national significant number (no country code, no domestic trunk
 * `0`), in prefix order: `00` international prefix → `91` country code → `0` trunk.
 *
 * The country code is stripped only when **more than ten digits follow**, so a bare 10-digit
 * number that merely begins with `91` is not misread as carrying one.
 */
function stripCountryCodeAndTrunk(digits) {
  let value = digits;
  if (value.startsWith("00")) value = value.slice(2);
  if (value.startsWith(COUNTRY_CODE) && value.length > 10) value = value.slice(2);
  if (value.startsWith("0")) value = value.slice(1);
  return value;
}

/** The canonical string without its `+91`, which is what phone search compares on both sides. */
export function nationalPart(canonical) {
  return canonical.startsWith("+91") ? canonical.slice(3) : canonical;
}
