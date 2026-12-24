const CACHE_NAME = 'blosser-board-v1.5.1';
const STATIC_ASSETS = [
    '/',
    '/style.css',
    '/script.js',
    '/customboards.js',
    '/climber.js',
    '/tictactoe.js',
    '/flashcard.js',
    '/presetwordlists.js',
    '/logo.png',
    '/manifest.json'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(STATIC_ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Never cache live sockets, health checks, or changelog
    if (
        url.pathname.startsWith('/socket.io/') ||
        url.pathname === '/health' ||
        url.pathname === '/changelog.txt'
    ) {
        return;
    }

    // Network-first so tutors always receive updates when online, with cache fallback
    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.status === 200) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req))
    );
});
