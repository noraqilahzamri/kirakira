/* Split Receipt – service worker: install to home screen and work offline.
 *
 * App files (same origin): network first, so updates show up right away; the cached copy is
 * used when offline.
 * CDN files (Tesseract library, reader engine, English data, HEIC converter): cache first.
 * Their URLs contain a fixed version, so a cached copy never goes stale.
 *
 * Bump VERSION when the list of app files changes.
 */
var VERSION = 'v1';
var APP_CACHE = 'split-receipt-app-' + VERSION;
var CDN_CACHE = 'split-receipt-cdn-v1';

var APP_FILES = [
  './',
  './index.html',
  './styles.css',
  './db.js',
  './calc.js',
  './parse.js',
  './ocr.js',
  './app.js',
  './friends.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

var CDN_HOSTS = ['cdn.jsdelivr.net'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(function (cache) { return cache.addAll(APP_FILES); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf('split-receipt-app-') === 0 && k !== APP_CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  if (CDN_HOSTS.indexOf(url.hostname) >= 0) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req));
  }
});

function cacheFirst(req) {
  return caches.open(CDN_CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        // "opaque" = a no-cors response we can't inspect; still fine to keep for a versioned URL.
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      });
    });
  });
}

function networkFirst(req) {
  return caches.open(APP_CACHE).then(function (cache) {
    return fetch(req).then(function (res) {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }).catch(function () {
      return cache.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return cache.match('./index.html');
        return Response.error();
      });
    });
  });
}
