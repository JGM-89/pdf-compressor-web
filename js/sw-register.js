// Registers the service worker for offline use. Kept in its own file so the
// pages can use a Content Security Policy that blocks all inline scripts.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(function () {});
}
