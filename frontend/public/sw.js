/// <reference lib="webworker" />

// waytovet Service Worker
// Provides offline caching, background sync, and push notification support

const CACHE_NAME = 'vetcare-v2';
const RUNTIME_CACHE = 'vetcare-runtime-v2';

// Static assets to cache on install (app shell)
const PRECACHE_URLS = [
  '/',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png'
];

// API routes that should use network-first strategy
const API_ROUTES = /^\/api\//;

// Static assets that should use cache-first strategy
const STATIC_ASSETS = /\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot)$/;

// Install: precache app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// Activate: clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME && name !== RUNTIME_CACHE)
            .map((name) => caches.delete(name))
        );
      })
      .then(() => self.clients.claim())
  );
});

// Fetch: routing strategy
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip WebSocket and chrome-extension requests
  if (url.protocol === 'ws:' || url.protocol === 'wss:' || url.protocol === 'chrome-extension:') return;

  // Only handle same-origin requests. Cross-origin third-party resources
  // (Razorpay checkout.js, CDN scripts, etc.) must go straight to the
  // network - intercepting them here re-runs their fetch inside the worker,
  // which can fail/produce a misleading synthetic response (e.g. cacheFirst's
  // 503 fallback below) instead of the real browser-level result. There's
  // also no benefit to offline-caching a third-party payment script.
  if (url.origin !== self.location.origin) return;

  // A shared batch must stop the moment the farm stops sharing it, so its answer is never kept (TRC-015).
  if (url.pathname.includes('/public/batches/')) return;

  // API routes: Network-first with fallback to cache
  if (API_ROUTES.test(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Static assets: Cache-first with network fallback
  if (STATIC_ASSETS.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Navigation requests: Network-first, fallback to cached index
  if (request.mode === 'navigate') {
    event.respondWith(navigationHandler(request));
    return;
  }

  // Default: Network-first
  event.respondWith(networkFirst(request));
});

// Cache-first strategy (for static assets)
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    // response.ok is NOT sufficient. A build rotates chunk hashes on every deploy, so a browser
    // running the previous index.html asks for a filename that no longer exists. The server's
    // SPA fallback used to answer those with index.html and HTTP 200 - ok === true - which
    // would store an HTML document in the cache under a .js URL. Because this strategy is
    // cache-first and never revalidates, that entry would then be served forever. Only cache a
    // response whose type actually matches what was asked for.
    if (response.ok && isExpectedType(request, response)) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

// Guard against caching an HTML error/fallback page under a script or style URL.
function isExpectedType(request, response) {
  const pathname = new URL(request.url).pathname;
  const type = (response.headers.get('content-type') || '').toLowerCase();
  if (!type) return true; // opaque or header-less: nothing to contradict
  if (/\.m?js$/i.test(pathname)) return type.includes('javascript') || type.includes('ecmascript');
  if (/\.css$/i.test(pathname)) return type.includes('css');
  // Everything else (images, fonts) - only reject an obvious HTML fallback.
  return !type.includes('text/html');
}

// Network-first strategy (for API and dynamic content)
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    return new Response(
      JSON.stringify({ error: 'You are offline. Please check your connection.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

// Navigation handler: try network, fallback to cached app shell
async function navigationHandler(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match('/');
    if (cached) return cached;
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/html' }
    });
  }
}

// Push notification handler
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: 'waytovet', body: event.data.text() };
  }

  const options = {
    body: data.body || 'You have a new notification',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-192x192.png',
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/',
      dateOfArrival: Date.now()
    },
    actions: data.actions || []
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'waytovet', options)
  );
});

// Notification click handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const url = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Focus existing window if found
        for (const client of clientList) {
          if (client.url.includes(url) && 'focus' in client) {
            return client.focus();
          }
        }
        // Open new window
        if (self.clients.openWindow) {
          return self.clients.openWindow(url);
        }
      })
  );
});

// Background sync for offline form submissions
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-consultations') {
    event.waitUntil(syncPendingData());
  }
});

async function syncPendingData() {
  // Placeholder for background sync implementation
  // When online, retry any failed API calls stored in IndexedDB
  console.log('[SW] Background sync triggered');
}

// Listen for messages from the app
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data?.type === 'GET_VERSION') {
    event.ports[0]?.postMessage({ version: CACHE_NAME });
  }
});
