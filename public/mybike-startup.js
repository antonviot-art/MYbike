const cacheName = 'mybike-startup-v13';
const homeSnapshot = '/__mybike_cached_home';
let preparingHome;

function startupAssets(source) {
  return [...new Set([...source.matchAll(/["'](?:\/assets\/|\.\/|assets\/)([\w.-]+-[\w-]+\.(?:js|css))["']/g)]
    .map(match => '/assets/' + match[1]))];
}

async function prepareHome() {
  const cache = await caches.open(cacheName);
  const document = await fetch('/', { cache: 'no-store', credentials: 'omit' });
  if (!document.ok) return;
  const html = await document.clone().text();
  if (!html.includes('mybike-boot-mark')) return;
  const entries = startupAssets(html);
  if (!entries.length) return;
  const previous = await cache.match(homeSnapshot);
  if (previous?.headers.get('X-MYbike-Assets') === entries.join(',')) return;

  const seen = new Set(entries);
  let pending = entries;
  while (pending.length) {
    const fetched = await Promise.all(pending.map(async path => {
      const response = await cache.match(path) ?? await fetch(path);
      if (!response.ok) throw new Error('Startup asset unavailable');
      const dependencies = path.endsWith('.js') ? startupAssets(await response.clone().text()) : [];
      await cache.put(path, response);
      return dependencies;
    }));
    pending = [...new Set(fetched.flat())].filter(path => !seen.has(path));
    for (const path of pending) seen.add(path);
    if (seen.size > 100) return;
  }
  await cache.put(homeSnapshot, new Response(document.body, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-MYbike-Assets': entries.join(',') },
  }));
  const obsolete = (await cache.keys()).filter(request => {
    const path = new URL(request.url).pathname;
    return path.startsWith('/assets/') && !seen.has(path);
  });
  await Promise.all(obsolete.map(request => cache.delete(request)));
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'prepare-home') return;
  preparingHome ??= prepareHome().catch(() => {}).finally(() => { preparingHome = undefined; });
  event.waitUntil(preparingHome);
});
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
  if (url.origin === self.location.origin && event.request.method === 'GET' &&
      (event.request.destination === 'script' || event.request.destination === 'style') &&
      /^\/assets\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName }).then(response => response ?? fetch(event.request)));
    return;
  }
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

    if (url.pathname === '/' && (!url.search || url.searchParams.has('_mybike_open'))) {
      const snapshot = await caches.match(homeSnapshot, { cacheName });
      if (snapshot) return new Response(snapshot.body, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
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
  const isWeather = payload?.type === 'weather' && typeof payload.body === 'string';
  const isTest = payload?.type === 'test';
  const title = isWeather ? 'Conseil météo' : isTest ? 'Test des notifications' : 'Nouveau message';
  event.waitUntil(self.registration.showNotification(title, {
    body: isWeather ? payload.body : isTest ? 'Les notifications fonctionnent sur cet appareil.' : 'Un message t’attend dans Discussion',
    tag: typeof payload?.tag === 'string' ? payload.tag : 'mybike-discussion',
    icon: '/mybike-icon-192.png',
    data: { path: isWeather || isTest ? '/' : '/discussion' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(event.notification.data?.path === '/' ? '/' : '/discussion', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const discussion = windows.find(client => client.url === target);
    if (discussion) await discussion.focus();
    else await self.clients.openWindow(target);
  })());
});