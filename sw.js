/* Service worker for The Old Forge Nursery price list.
 *
 * Strategy:
 *  - HTML / navigations : network first, cache as the offline fallback, so a
 *    price-list update shows up on the next load.
 *  - Everything else    : stale-while-revalidate (instant paint from cache,
 *    silently refreshed in the background) which matters on a slow tablet.
 *  - /api/* and cross-origin requests are never cached.
 *
 * IMPORTANT: bump CACHE_VERSION whenever you deploy, so the new files are
 * precached immediately instead of waiting for the second visit.
 */
const CACHE_VERSION = 'v19';
const CACHE_NAME = 'forge-nursery-' + CACHE_VERSION;

const PRECACHE = [
    './',
    './index.html',
    './management.html',
    './style.css',
    './config.js',
    './shared.js',
    './app.js',
    './admin.js',
    './vendor/supabase.js',
    './manifest.json',
    './logo.png',
    './icon-192.png',
    './icon-512.png',
    './icon-maskable-512.png'
];

const OFFLINE_URL = './index.html';

function cachePut(request, response) {
    if (!response || !response.ok) return;
    const copy = response.clone();
    caches.open(CACHE_NAME)
        .then(function (cache) { return cache.put(request, copy); })
        .catch(function () { /* quota errors are not fatal */ });
}

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(function (cache) { return cache.addAll(PRECACHE); })
            .then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys.map(function (key) {
                    return key === CACHE_NAME ? null : caches.delete(key);
                }));
            })
            .then(function () { return self.clients.claim(); })
    );
});

self.addEventListener('fetch', function (event) {
    const request = event.request;

    // Never interfere with writes (the admin API) or non-GET requests.
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;      // Supabase, CDNs
    if (url.pathname.indexOf('/api/') !== -1) return;     // always live

    const isHtml = request.mode === 'navigate' ||
        (request.headers.get('accept') || '').indexOf('text/html') !== -1;

    if (isHtml) {
        event.respondWith(
            fetch(request)
                .then(function (response) {
                    cachePut(request, response);
                    return response;
                })
                .catch(function () {
                    return caches.match(request).then(function (hit) {
                        return hit || caches.match(OFFLINE_URL);
                    });
                })
        );
        return;
    }

    event.respondWith(
        caches.match(request).then(function (cached) {
            const network = fetch(request)
                .then(function (response) {
                    cachePut(request, response);
                    return response;
                })
                .catch(function () { return cached; });

            return cached || network;
        })
    );
});
