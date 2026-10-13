/* global self */
/**
 * Phase 10 M4: the push-only service worker. It shows booking notifications and opens the
 * booking on click. Deliberately nothing else: no fetch handler, no caching, no install-time
 * precache, no web app manifest (no install prompt, no offline mode). Plain JS, no build step.
 * Registered with scope /app/ only after the owner turns browser notifications on.
 */

/** The app page a notification opens: same-origin paths only, the app otherwise. */
function targetOf(data) {
  var fallback = self.location.origin + '/app';
  var url = data && typeof data.url === 'string' ? data.url : '';
  if (url.charAt(0) !== '/' || url.charAt(1) === '/' || url.charAt(1) === '\\') return fallback;
  return self.location.origin + url;
}

self.addEventListener('push', function (event) {
  var payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch (error) {
    payload = null;
  }
  if (!payload || typeof payload.title !== 'string') return;
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: typeof payload.body === 'string' ? payload.body : '',
      // The same tag replaces an older notification about the same booking.
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = targetOf(event.notification.data);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      for (var i = 0; i < windows.length; i += 1) {
        var client = windows[i];
        if (client.url.indexOf(self.location.origin + '/app') === 0 && 'focus' in client) {
          var navigation = 'navigate' in client ? client.navigate(target) : Promise.resolve();
          return navigation.then(function () {
            return client.focus();
          });
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

/** The browser replaced the subscription: open app tabs send the new one to the API. */
self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      for (var i = 0; i < windows.length; i += 1) {
        if (typeof windows[i].postMessage === 'function') {
          windows[i].postMessage({ type: 'push-subscription-change' });
        }
      }
    }),
  );
});
