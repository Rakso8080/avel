/* Avel service worker.
   Keeps the installed app shell and static assets available offline, and shows
   Web Push notifications for price and paper-order alerts when the app is closed.
   API calls and WebSocket traffic are never cached. */

const VERSION = "avel-v3";
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const OFFLINE_URL = "/offline.html";
const PRECACHE = [
  OFFLINE_URL,
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/art/") ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/textures/") ||
    pathname === "/favicon.ico"
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/ws")) return;
  if (request.headers.has("range")) return;

  // Pages: network first. When the network is down, use the cached page or the offline page.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request, { ignoreVary: true });
          if (cached) return cached;
          const offline = await caches.match(OFFLINE_URL);
          if (offline) return offline;
          return new Response("You are offline.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }),
    );
    return;
  }

  // Hashed build files and art: serve from cache and refresh in the background.
  if (!isStaticAsset(url.pathname)) return;
  event.respondWith(
    caches.open(ASSET_CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreVary: true });
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => null);
      if (cached) {
        network.catch(() => {});
        return cached;
      }
      const fresh = await network;
      if (fresh) return fresh;
      return new Response("", { status: 504, statusText: "Offline" });
    }),
  );
});

// ── Web Push ────────────────────────────────────────────────────────────────
// The backend sends a JSON payload: { title, body, url, tag, kind, severity }.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Avel alert";
  const critical = data.severity === "critical";
  const options = {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    data: { url: data.url || "/", kind: data.kind || "alert", severity: data.severity || "info" },
    vibrate: critical ? [180, 80, 180] : [120],
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target;
  try {
    const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
    target = url.origin === self.location.origin ? url : new URL("/", self.location.origin);
  } catch {
    target = new URL("/", self.location.origin);
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        let onTarget = client.url === target.href;
        if (!onTarget && "navigate" in client) {
          try {
            await client.navigate(target.href);
            onTarget = true;
          } catch {
            onTarget = false;
          }
        }
        if (!onTarget) continue;
        try {
          await client.focus();
          return;
        } catch {
          /* try the next window */
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target.href);
    })(),
  );
});
