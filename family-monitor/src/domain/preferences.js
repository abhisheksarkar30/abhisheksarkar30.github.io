/**
 * Pure web UI preferences: defaults and a total normalizer.
 *
 * The browser storage boundary (`src/data/preferences.js`) and the Settings page both hand raw
 * values here. Whatever comes back — a missing key, corrupt JSON, an old schema, a wrong type —
 * must produce exactly one of the four known keys with the web defaults, so boot never throws.
 *
 * `scrollablePanes` defaults to `true` on web (long lists scroll inside the detail pane, §3.3);
 * `collapsibleRail` defaults to `false` like the Android app's opt-in preference;
 * `keepSignedIn` defaults to `false` (session-scoped sign-in unless the parent opts in).
 */
export const PREFERENCE_DEFAULTS = {
  theme: "system",
  scrollablePanes: true,
  collapsibleRail: false,
  keepSignedIn: false,
};

export const THEME_MODES = ["system", "light", "dark"];

export function normalizePreferences(raw) {
  const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};

  const theme =
    typeof source.theme === "string" && THEME_MODES.includes(source.theme)
      ? source.theme
      : PREFERENCE_DEFAULTS.theme;

  const scrollablePanes =
    typeof source.scrollablePanes === "boolean"
      ? source.scrollablePanes
      : PREFERENCE_DEFAULTS.scrollablePanes;

  const collapsibleRail =
    typeof source.collapsibleRail === "boolean"
      ? source.collapsibleRail
      : PREFERENCE_DEFAULTS.collapsibleRail;

  const keepSignedIn =
    typeof source.keepSignedIn === "boolean"
      ? source.keepSignedIn
      : PREFERENCE_DEFAULTS.keepSignedIn;

  return { theme, scrollablePanes, collapsibleRail, keepSignedIn };
}
