/* LOCALMATCH’S — service worker: app shell offline + atualização em segundo plano.
 * Chamadas à API (POST no Apps Script) nunca passam pelo cache. */
const VERSION = 'lm-v0.7.6';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest', 'icons/favicon-64.png', 'img/logo-emblema.webp', 'img/logo-nome.webp', 'icons/icon-192.png', 'icons/icon-512.png', 'img/onb1.webp', 'img/onb2.webp', 'img/onb3.webp', 'img/match.webp', 'img/drinks.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return;
  // Navegação: rede primeiro (pega versão nova), cache se estiver offline.
  if (req.mode === 'navigate') {
    // Páginas institucionais (privacidade, termos, contato, a página "sobre") não podem virar o "index" guardado do app.
    if (/\/(privacidade|termos|contato)(\.html)?$/.test(url.pathname) || /^\/sobre(\/|\/index\.html)?$/.test(url.pathname)) { e.respondWith(fetch(req).catch(() => caches.match(req))); return; }
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put('index.html', copy)); return r; }).catch(() => caches.match('index.html')));
    return;
  }
  // config.js: rede primeiro, para uma URL de API nova valer já na próxima abertura.
  if (sameOrigin && url.pathname.endsWith('/config.js')) {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return r; }).catch(() => caches.match(req)));
    return;
  }
  // Fontes: cache primeiro (não mudam).
  if (isFont) {
    e.respondWith(caches.open(VERSION).then(async cache => { const hit = await cache.match(req); return hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') cache.put(req, r.clone()); return r; }); }));
    return;
  }
  // Arquivos do app: rede primeiro (sempre a versão nova), cache só quando estiver sem internet.
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return r; }).catch(() => caches.match(req)));
});
