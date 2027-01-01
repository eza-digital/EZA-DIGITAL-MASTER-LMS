/* EZA DIGITAL - MASTER LMS
 * Service Worker PWA
 * Cache hanya untuk aset statis same-origin. API, autentikasi, sesi,
 * data pengguna, Google Apps Script, Cloudflare Worker, dan manifest dinamis tidak di-cache.
 */
'use strict';

const SW_VERSION = 'master-lms-static-v3';
const STATIC_CACHE = `${SW_VERSION}-assets`;
const APP_SHELL = [
  './',
  './index.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    for (const asset of APP_SHELL) {
      try {
        await cache.add(new Request(asset, { cache: 'reload' }));
      } catch (error) {
        console.warn('[MASTER LMS SW] Aset tidak berhasil di-cache:', asset, error);
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('master-lms-') && key !== STATIC_CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/exec') || url.pathname.includes('/api/')) return;

  // Manifest sekarang berasal dari Worker (cross-origin), sehingga tidak masuk cache SW.
  if (url.pathname.endsWith('/manifest.json')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(STATIC_CACHE);
          await cache.put('./index.html', response.clone());
        }
        return response;
      } catch (error) {
        const cached = await caches.match('./index.html') || await caches.match('./');
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  const isStaticAsset = /\.(?:css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(url.pathname);
  if (!isStaticAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);

    const networkPromise = fetch(request).then(async (response) => {
      if (response && response.ok && response.type === 'basic' && !/no-store|private/i.test(response.headers.get('Cache-Control') || '')) {
        await cache.put(request, response.clone());
        const keys = await cache.keys();
        if (keys.length > 100) {
          await Promise.all(keys.slice(0, keys.length - 100).map((key) => cache.delete(key)));
        }
      }
      return response;
    });

    if (cached) {
      event.waitUntil(networkPromise.catch(() => undefined));
      return cached;
    }
    return networkPromise;
  })());
});
