/* PizzaGo! service worker — shell offline + stale-while-revalidate estático.
   Nunca intercepta /api/ ni Firebase (Firestore/Auth usan sus propios
   canales); las páginas siempre intentan red primero para no servir datos
   viejos del catálogo. */
const VERSION = 'pizzago-v2';
const SHELL = [
    '/',
    '/tienda',
    '/styles.css',
    '/core.js',
    '/icons.js',
    '/menu-data.js',
    '/script.js',
    '/config.js',
    '/assets/icons/icon-192.png',
    '/assets/icons/icon-512.png'
];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(n => n !== VERSION).map(n => caches.delete(n)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET') return;
    // el API propio, Firebase y proveedores externos pasan siempre a red
    if (url.origin === location.origin && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin'))) return;
    if (url.origin !== location.origin && !/^(www\.gstatic\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com)$/.test(url.hostname)) return;

    // HTML: red primero con respaldo offline del shell
    if (event.request.mode === 'navigate' || (event.request.headers.get('accept') || '').includes('text/html')) {
        event.respondWith((async () => {
            try {
                const fresh = await fetch(event.request);
                const cache = await caches.open(VERSION);
                cache.put(event.request, fresh.clone());
                return fresh;
            } catch {
                const cached = await caches.match(event.request);
                return cached || caches.match('/tienda');
            }
        })());
        return;
    }

    // estático: stale-while-revalidate
    event.respondWith((async () => {
        const cached = await caches.match(event.request);
        const refresh = fetch(event.request).then(async response => {
            if (response && response.status === 200) {
                const cache = await caches.open(VERSION);
                cache.put(event.request, response.clone());
            }
            return response;
        }).catch(() => null);
        return cached || refresh.then(r => r || new Response('', { status: 504 }));
    })());
});
