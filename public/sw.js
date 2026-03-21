// Skip ngrok browser warning for same-origin requests (free ngrok)
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const headers = new Headers(event.request.headers);
  headers.set("ngrok-skip-browser-warning", "true");

  event.respondWith(
    fetch(new Request(event.request, { headers }))
  );
});
