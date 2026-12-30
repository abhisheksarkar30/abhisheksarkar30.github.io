const SHELL_VERSION = "35-fdbf97b606fb65bf880fab4a648f8be6deecf3de";
const CACHE_PREFIX = "family-monitor-pwa-";
const CACHE_NAME = `${CACHE_PREFIX}${SHELL_VERSION}`;
const SCOPE = self.registration.scope;
const SCOPE_ROOT = SCOPE.endsWith("/") ? SCOPE.slice(0, -1) : SCOPE;
const FIREBASE_CDN_PREFIX = "https://www.gstatic.com/firebasejs/13.5.0/";
const FIREBASE_PRECACHE_URLS = [
  `${FIREBASE_CDN_PREFIX}firebase-app.js`,
  `${FIREBASE_CDN_PREFIX}firebase-auth.js`,
  `${FIREBASE_CDN_PREFIX}firebase-firestore.js`,
];
const MAPLIBRE_CDN_PREFIX = "https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/";
const SKIP_WAITING_MESSAGE = "SKIP_WAITING";
const SHELL_PATHS = [
  "index.html",
  "styles.css",
  "manifest.webmanifest",
  "offline.html",
  "icons/icon.svg",
  "icons/favicon-32.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "src/auth.js",
  "src/data/appLock.js",
  "src/data/config.js",
  "src/data/devices.js",
  "src/data/errors.js",
  "src/data/eventCacheStore.js",
  "src/data/events.js",
  "src/data/export.js",
  "src/data/pairing.js",
  "src/data/preferences.js",
  "src/data/purge.js",
  "src/data/pwa.js",
  "src/data/updateFeed.js",
  "src/domain/appConfig.js",
  "src/domain/appLock.js",
  "src/domain/calls.js",
  "src/domain/deviceStatus.js",
  "src/domain/eventCache.js",
  "src/domain/eventSections.js",
  "src/domain/exportPlan.js",
  "src/domain/firestoreTransport.js",
  "src/domain/format.js",
  "src/domain/freshness.js",
  "src/domain/location.js",
  "src/domain/outcome.js",
  "src/domain/pairingCode.js",
  "src/domain/phone.js",
  "src/domain/preferences.js",
  "src/domain/purgePlan.js",
  "src/domain/pwa.js",
  "src/domain/qrCode.js",
  "src/domain/readDeadline.js",
  "src/domain/router.js",
  "src/domain/update.js",
  "src/firebase.js",
  "src/main.js",
  "src/shell.js",
  "src/ui/components/banners.js",
  "src/ui/components/callList.js",
  "src/ui/components/dialog.js",
  "src/ui/components/empty.js",
  "src/ui/components/mapLink.js",
  "src/ui/components/paneScroll.js",
  "src/ui/components/qr.js",
  "src/ui/components/pwaStatus.js",
  "src/ui/components/settleRender.js",
  "src/ui/components/table.js",
  "src/ui/components/updateCard.js",
  "src/ui/detail.js",
  "src/ui/devices.js",
  "src/ui/lock.js",
  "src/ui/pair.js",
  "src/ui/panes/appConfig.js",
  "src/ui/panes/dashboard.js",
  "src/ui/panes/events.js",
  "src/ui/panes/frequent.js",
  "src/ui/panes/map.js",
  "src/ui/panes/maplibre.js",
  "src/ui/panes/search.js",
  "src/ui/panes/sms.js",
  "src/ui/panes/smsFilters.js",
  "src/ui/panes/storage.js",
  "src/ui/settings.js",
  "src/ui/signin.js",
];
const SHELL_URLS = new Set(SHELL_PATHS.map((path) => SCOPE + path));
const OPTIONAL_CONFIG_URL = SCOPE + "firebase-config.js";

async function precache(cache, url) {
  const response = await fetch(url, { cache: "reload" });
  if (!response.ok) throw new Error(`precache failed: ${url}`);
  await cache.put(url, response.clone());
  return response;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached !== undefined && cached !== null) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

function isShellNavigation(url) {
  const path = url.split("?")[0];
  return path === SCOPE || path === SCOPE_ROOT || path === `${SCOPE}index.html`;
}

async function handleShellNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  const cachedIndex = await cache.match(SCOPE + "index.html");
  if (cachedIndex !== undefined && cachedIndex !== null) return cachedIndex;

  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(SCOPE + "index.html", response.clone());
    }
    return response;
  } catch {
    const offline = await cache.match(SCOPE + "offline.html");
    if (offline !== undefined && offline !== null) return offline;
    return new Response("Offline", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(SHELL_PATHS.map((path) => precache(cache, SCOPE + path)));
      await Promise.allSettled(
        [OPTIONAL_CONFIG_URL, ...FIREBASE_PRECACHE_URLS].map((url) => precache(cache, url)),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = request.url;
  if (url === `${SCOPE}latest.json`) return;

  if (request.mode === "navigate" && isShellNavigation(url)) {
    event.respondWith(handleShellNavigation(request));
    return;
  }

  if (SHELL_URLS.has(url) || url === OPTIONAL_CONFIG_URL) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (url.startsWith(FIREBASE_CDN_PREFIX) || url.startsWith(MAPLIBRE_CDN_PREFIX)) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data !== null && typeof data === "object" && data.type === SKIP_WAITING_MESSAGE) {
    const waiting = self.skipWaiting();
    if (typeof event.waitUntil === "function") event.waitUntil(waiting);
  }
});
