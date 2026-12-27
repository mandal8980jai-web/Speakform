const CACHE_NAME = "speakform-static-v19";
const APP_FILES = [
  "./",
  "./index.html",
  "./speakform-icon.svg",
  "./speakform-ambient.svg",
  "./styles.css",
  "./vendor/pdf-lib.min.js",
  "./locales.js",
  "./privacy-guardian.js",
  "./pdf-engine.js",
  "./speech-normalizer.js",
  "./speech-providers.js",
  "./app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    requestUrl.origin !== self.location.origin ||
    requestUrl.pathname.startsWith("/api/")
  ) {
    return;
  }
  event.respondWith(
    fetch(new Request(event.request, { cache: "no-store" }))
      .then((response) => {
        if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()));
        return response;
      })
      .catch(async () => (await caches.match(event.request)) || Response.error())
  );
});
