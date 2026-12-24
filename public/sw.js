// Saves pages as they are read, so the board still opens with no signal.
const SHELL = __SHELL__;
const STATIC = 'static-v1';
const PAGES = 'pages-v1';
const PHOTOS = 'photos-v1';
const PATIENCE = 5000; // how long to wait on a slow network before showing the saved copy

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(STATIC);
    await cache.addAll([...SHELL, '/offline']);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Saved pages may still point at the previous version's files, so keep a few.
    await trim(STATIC, (SHELL.length + 1) * 4);
    await self.clients.claim();
  })());
});

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

async function savePage(req, res) {
  if (!res.ok || res.redirected || res.type !== 'basic' || res.headers.has('x-no-save')) return;
  const cache = await caches.open(PAGES);
  const headers = new Headers(res.headers);
  headers.set('x-saved', Date.now());
  headers.delete('content-encoding');
  await cache.delete(req.url);
  await cache.put(req.url, new Response(await res.text(), { headers }));
  await trim(PAGES, 60);
}

async function savedPage(url) {
  const cache = await caches.open(PAGES);
  const hit = await cache.match(url) || (new URL(url).pathname === '/new' && await cache.match('/new', { ignoreSearch: true }));
  if (!hit) return null;
  // Mark the page so app.js can say that it is a saved copy, and how old.
  const text = (await hit.text()).replace('<html ', `<html data-saved="${hit.headers.get('x-saved')}" `);
  return new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': hit.headers.get('content-security-policy') || '' } });
}

const PRIVATE = /^\/(mod|login|join|reset|report|data-saver|me\/settings)(\/|$)/;

function page(e) {
  const { request } = e;
  const network = fetch(request);
  const saving = network.then((res) => (PRIVATE.test(new URL(request.url).pathname) ? null : savePage(request, res.clone())));
  e.waitUntil(saving.catch(() => {}));
  e.respondWith((async () => {
    const slow = new Promise((r) => { setTimeout(r, PATIENCE, 'slow'); });
    const first = await Promise.race([network.catch(() => 'down'), slow]);
    if (first instanceof Response) return first;
    const copy = await savedPage(request.url);
    if (copy) {
      if (first === 'slow') {
        e.waitUntil(saving.then(async () => {
          for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ fresh: c.url });
        }).catch(() => {}));
      }
      return copy;
    }
    if (first === 'slow') return network.catch(() => caches.match('/offline'));
    return caches.match('/offline');
  })());
}

async function fromCache(request, name, max) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    const copy = res.clone();
    cache.put(request, copy).then(() => max && trim(name, max)).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.method === 'POST') {
    // Somebody is signing in or out: do not leave the last person's pages on a shared phone.
    if (/^\/(login|logout|join|me\/delete)$/.test(url.pathname)) e.waitUntil(caches.delete(PAGES).then(() => caches.delete(PHOTOS)));
    return;
  }
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') page(e);
  else if (url.pathname.startsWith('/assets/')) e.respondWith(fromCache(request, STATIC));
  else if (url.pathname.startsWith('/img/')) e.respondWith(fromCache(request, PHOTOS, 80));
});

self.addEventListener('message', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(PAGES);
    for (const path of e.data.keep.filter((k) => ['/new', '/me'].includes(k))) {
      const have = await cache.match(path);
      if (have && Date.now() - Number(have.headers.get('x-saved')) < 86400000) continue;
      const req = new Request(path);
      await savePage(req, await fetch(req));
    }
  })().catch(() => {}));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* shown with the plain text below */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Community Notice', {
    body: d.body || 'There is something new on the board.',
    tag: d.tag, data: { url: d.url || '/alerts' },
    icon: '/assets/icon-192.png', badge: '/assets/badge.png',
    requireInteraction: Boolean(d.urgent),
    vibrate: d.urgent ? [400, 150, 400, 150, 400] : [150],
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin).href;
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window' })) {
      if ('navigate' in c) { await c.focus(); return c.navigate(url); }
    }
    return self.clients.openWindow(url);
  })());
});
