// Only the disconnected screen is stored. Never replay dashboard state or API responses.
const cacheName = "anteikunet-offline-v1"
const offline = "/offline.html"
self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll([offline, "/icons/app-192.png"])))
})

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith("anteikunet-offline-") && key !== cacheName)
      .map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener("fetch", event => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match(offline, { cacheName })) || Response.error()))
  } else if (request.destination === "image" && url.pathname === "/icons/app-192.png") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match(request, { cacheName })) || Response.error()))
  }
})
