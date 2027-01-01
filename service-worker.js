```javascript
/* EZA DIGITAL - MASTER LMS
 * Service Worker PWA
 * Cache hanya untuk aset statis same-origin.
 */
'use strict';

const SW_VERSION = 'master-lms-static-v1';
const STATIC_CACHE = `${SW_VERSION}-assets`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json'
];

// INSTALL
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);

    for (const asset of APP_SHELL) {
      try {
        await cache.add(
          new Request(asset, { cache: 'reload' })
        );
      } catch (error) {
        console.warn(
          '[MASTER LMS SW] Gagal cache:',
          asset,
          error
        );
      }
    }

    await self.skipWaiting();
  })());
});

// ACTIVATE
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(
          (key) =>
            key.startsWith('master-lms-') &&
            key !== STATIC_CACHE
        )
        .map((key) => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

// FETCH
self.addEventListener('fetch', (event) => {
  const request = event.request;

  if (request.method !== 'GET') return;

  let url;

  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  // Jangan cache request lintas domain atau API.
  if (url.origin !== self.location.origin) return;

  if (
    url.pathname.includes('/exec') ||
    url.pathname.includes('/api/')
  ) return;

  // NAVIGATION: NETWORK FIRST
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);

        if (response && response.ok) {
          const cache = await caches.open(STATIC_CACHE);
          cache.put('./index.html', response.clone());
        }

        return response;

      } catch (error) {
        const cached =
          await caches.match('./index.html') ||
          await caches.match('./');

        if (cached) return cached;

        throw error;
      }
    })());

    return;
  }

  // STATIC ASSETS: STALE WHILE REVALIDATE
  const isStaticAsset =
    /\.(css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i
      .test(url.pathname) ||
    url.pathname.endsWith('/manifest.json');

  if (!isStaticAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);

    const networkPromise = fetch(request).then((response) => {
      if (
        response &&
        response.ok &&
        response.type === 'basic'
      ) {
        cache.put(request, response.clone());
      }

      return response;
    });

    if (cached) {
      event.waitUntil(
        networkPromise.catch(() => undefined)
      );

      return cached;
    }

    return networkPromise;
  })());
});
```
