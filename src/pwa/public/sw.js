// Claude Remote — Service Worker
// Specs: 05P + feature-spec.md Stories 5.1–5.5

const SW_VERSION = '0.3.0';

self.addEventListener('install', (event) => {
  console.log(`[sw] install v${SW_VERSION}`);
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  console.log(`[sw] activate v${SW_VERSION}`);
  event.waitUntil(self.clients.claim());
});

// ─── PUSH ─────────────────────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    console.warn('[sw] push payload not JSON; ignoring');
    return;
  }

  const {
    title = 'Claude Remote',
    body = '',
    icon = '/icons/icon-192.png',
    badge = '/icons/badge-72.png',
    tag,
    data: payloadData = {},
  } = data;

  // Add a "source" prefix to the title if the payload includes it.
  const sourcedTitle = payloadData.source === 'vscode' ? `${title} · VS Code` : title;

  event.waitUntil(
    self.registration.showNotification(sourcedTitle, {
      body,
      icon,
      badge,
      tag,
      data: payloadData,
      requireInteraction: false,
      vibrate: [200, 100, 200],
    }),
  );
});

// ─── NOTIFICATION CLICK ───────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((all) => {
        // Focus existing window if one is open
        for (const client of all) {
          if (client.url.includes(target) && 'focus' in client) {
            return client.focus();
          }
        }
        // Or focus any open window then navigate
        for (const client of all) {
          if ('focus' in client && 'navigate' in client) {
            return client.focus().then(() => client.navigate(target));
          }
        }
        // Or open a new window
        if (self.clients.openWindow) {
          return self.clients.openWindow(target);
        }
      }),
  );
});

// ─── PUSH SUBSCRIPTION CHANGE ─────────────────────────────────────────────────
self.addEventListener('pushsubscriptionchange', (event) => {
  console.log('[sw] pushsubscriptionchange — subscription was renewed by the browser');
  // Production behavior: re-subscribe and POST to server. Deferred to v0.4.
});
