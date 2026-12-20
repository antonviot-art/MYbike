const cacheName = 'mybike-startup-v10';
const fallbackPath = '/mybike-startup.html';
const routes = new Set(['/', '/discussion', '/vehicules', '/map', '/parcours', '/rasso', '/medias']);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(fallbackPath, { cache: 'reload' });
    if (!response.ok || !(await response.clone().text()).includes('id="mybike-startup-screen"')) {
      throw new Error('MYbike startup screen unavailable');
    }
    await (await caches.open(cacheName)).put(fallbackPath, response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('mybike-startup-') && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET' ||
      url.origin !== self.location.origin || !(routes.has(url.pathname) || /^\/(?:pilotes|vehicules|parcours)\/[^/]+$/.test(url.pathname))) return;

  const network = fetch(event.request).catch(() => null);
  event.waitUntil(network.then(() => {}));
  event.respondWith((async () => {
    let deadline;
    const timeout = new Promise(resolve => { deadline = setTimeout(() => resolve(null), url.searchParams.has('_mybike_open') ? 5000 : 650); });
    const response = await Promise.race([network, timeout]);
    clearTimeout(deadline);
    if (response && ![502, 503, 504].includes(response.status)) return response;

    const startup = await caches.match(fallbackPath, { cacheName });
    if (startup) return new Response(startup.body, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
    return (await network) ?? Response.error();
  })());
});


self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { /* Use the generic message. */ }
  event.waitUntil(self.registration.showNotification('MYbike', {
    body: payload?.type === 'test' ? 'Les notifications MYbike fonctionnent sur cet appareil.' : 'Nouveau message dans Discussion',
    tag: typeof payload?.tag === 'string' ? payload.tag : 'mybike-discussion',
    icon: '/favicon.ico',
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/discussion', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const discussion = windows.find(client => client.url === target);
    if (discussion) await discussion.focus();
    else await self.clients.openWindow(target);
  })());
});