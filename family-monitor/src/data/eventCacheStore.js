/**
 * The browser storage adapter for the event cache: per-tab session storage under one key.
 *
 * Access is guarded because a blocked storage provider throws on lookup; the domain store treats
 * a null provider as "no cache" (reads absent, writes throw, removals no-op) and clears
 * best-effort on sign-out. Nothing persistent is used; the per-tab cache is cleared on tab close and
 * sign-out regardless of the opt-in auth-persistence choice.
 */
import { EVENT_CACHE_STORAGE_KEY, createEventCacheStore } from "../domain/eventCache.js";

function sessionStorageOrNull() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export const sessionEventCacheStore = createEventCacheStore(
  sessionStorageOrNull,
  EVENT_CACHE_STORAGE_KEY,
);
