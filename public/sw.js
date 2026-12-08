/* PolyChat – Service Worker
 *
 * Caches only the app shell (HTML, hashed Next.js assets, icons, manifest).
 * NEVER cached: /api/* (translations, tokens) and any cross-origin traffic
 * (Firebase Realtime Database, Google APIs) → live messages are never stale.
 *
 * Push: shows a notification for every push message (required on iOS) and hands the
 * translated text to the app via Cache Storage, so it isn't translated a second time.
 */
const VERSION = "v5"; // bump → old caches (incl. old icons) are dropped on activate
const SHELL_CACHE = `polyglot-shell-${VERSION}`;
const ASSET_CACHE = `polyglot-assets-${VERSION}`;
const TRANSLATION_CACHE = "polyglot-tr"; // read by the app (lib/swTranslations.ts); kept across versions
const MAX_TRANSLATIONS = 300;
const SHELL_URLS = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];
const MAX_ASSET_ENTRIES = 120;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL_URLS.map((url) => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) => k.startsWith("polyglot-") && k !== SHELL_CACHE && k !== ASSET_CACHE && k !== TRANSLATION_CACHE,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

// HTML: network-first so deployments arrive immediately; cached shell when offline.
async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") cache.put("/", response.clone());
    return response;
  } catch {
    return (await cache.match("/")) || Response.error();
  }
}

// Hashed build assets are immutable → cache-first.
async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    cache.put(request, response.clone());
    trimCache(ASSET_CACHE, MAX_ASSET_ENTRIES);
  }
  return response;
}

// Icons / manifest: serve cached, refresh in background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok && response.type === "basic") cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  return hit || (await network) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin (Firebase, googleapis, …): never intercept.
  if (url.origin !== self.location.origin) return;
  // API routes: never cache.
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (/\.(png|ico|svg|webmanifest)$/.test(url.pathname) || url.pathname === "/manifest.webmanifest") {
    event.respondWith(staleWhileRevalidate(request));
  }
  // Everything else (RSC payloads, etc.) goes straight to the network.
});

// ---- Push notifications ------------------------------------------------------

function str(v, max) {
  return typeof v === "string" ? v.slice(0, max) : "";
}

async function showPush(data) {
  let msg = {};
  try {
    msg = data ? data.json() : {};
  } catch {
    msg = { body: data ? data.text() : "" };
  }
  const id = str(msg.id, 40);
  const lang = /^[a-z]{2}$/.test(msg.lang) ? msg.lang : "";
  const body = str(msg.body, 4000);
  const title = str(msg.title, 60) || "PolyChat";

  if (msg.full === true && id && lang && body) {
    try {
      const cache = await caches.open(TRANSLATION_CACHE);
      await cache.put(
        `/__push-tr/${encodeURIComponent(id)}/${lang}`,
        new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } }),
      );
      trimCache(TRANSLATION_CACHE, MAX_TRANSLATIONS);
    } catch {
      /* optional optimisation only */
    }
  }

  await self.registration.showNotification(title, {
    body: body.length > 300 ? `${body.slice(0, 299)}…` : body,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    tag: id || undefined,
    timestamp: typeof msg.ts === "number" ? msg.ts : Date.now(),
    data: { url: "/", room: str(msg.room, 16) || null },
  });

  if (self.navigator && "setAppBadge" in self.navigator) {
    try {
      const open = await self.registration.getNotifications();
      await self.navigator.setAppBadge(open.length);
    } catch {
      /* badge is optional */
    }
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPush(event.data));
});

// Tapping a notification opens its chat: the running app gets a message, a cold start ?open=<tag>.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const room = typeof data.room === "string" && /^[A-Za-z0-9]{16}$/.test(data.room) ? data.room : null;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          if (room) client.postMessage({ type: "open-chat", room });
          return client.focus();
        }
      }
      return self.clients.openWindow(room ? `/?open=${room}` : "/");
    })(),
  );
});
