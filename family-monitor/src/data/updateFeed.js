/**
 * Thin browser adapter for the pure update-feed client/cache.
 *
 * The fetch options, timeout, size caps, parsing and outcome mapping live in
 * `domain/update.js`; this module only injects the browser primitives and registers the per-tab
 * in-memory cache for sign-out clearing. No persistence and no body logging live here.
 */
import { createUpdateFeedClient, createUpdateFeedCache } from "../domain/update.js";
import { registerCacheClearer } from "../auth.js";

const client = createUpdateFeedClient({
  fetchImpl: (...args) => globalThis.fetch(...args),
  createAbortController: () => new globalThis.AbortController(),
  setTimeoutImpl: (callback, millis) => globalThis.setTimeout(callback, millis),
  clearTimeoutImpl: (timerId) => globalThis.clearTimeout(timerId),
});

export const updateFeedCache = createUpdateFeedCache({ client, nowMillis: () => Date.now() });
registerCacheClearer(() => updateFeedCache.clear());
