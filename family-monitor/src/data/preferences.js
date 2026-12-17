/**
 * Browser-local preference storage and DOM application.
 *
 * Device-local, the browser equivalent of the Android app's SharedPreferences-backed
 * ThemePreferenceStore / UiPreferenceStore: nothing here is written to Firestore. Every storage
 * access is try/catch-guarded so private mode, a security error or a quota failure still lets the
 * app boot on defaults.
 */
import { normalizePreferences } from "../domain/preferences.js";

const STORAGE_KEY = "family-monitor-web-preferences";

function storage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function readPreferences() {
  try {
    const store = storage();
    if (store === null || store === undefined) return normalizePreferences({});
    const raw = store.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined || raw === "") return normalizePreferences({});
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return normalizePreferences({});
  }
}

export function savePreferences(patch) {
  const next = normalizePreferences({ ...readPreferences(), ...patch });
  try {
    const store = storage();
    if (store !== null && store !== undefined) store.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be unavailable or full; the returned preferences still apply for this session.
  }
  return next;
}

export function applyPreferences(prefs) {
  const normalized = normalizePreferences(prefs);
  const root = globalThis.document === undefined ? null : globalThis.document.documentElement;
  if (root === null || root === undefined) return;
  root.dataset.theme = normalized.theme;
  root.dataset.scrollablePanes = String(normalized.scrollablePanes);
  root.dataset.collapsibleRail = String(normalized.collapsibleRail);
}
