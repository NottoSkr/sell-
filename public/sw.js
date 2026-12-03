// Minimal service worker so coinfyi can be installed to the home screen.
// It doesn't cache anything: prices and trades should always be live.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
