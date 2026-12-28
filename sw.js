/* مطعم الأصيل - service worker: offline-first app shell */
const CACHE = 'matam-v1';
const CORE = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './vendor/three.module.js',
  './vendor/jsm/loaders/GLTFLoader.js', './vendor/jsm/utils/SkeletonUtils.js',
  './vendor/jsm/utils/BufferGeometryUtils.js', './vendor/jsm/environments/RoomEnvironment.js',
  './src/main.js',
  './assets/icon-192.png', './assets/icon-512.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // fonts go to the network normally
  e.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
