// Service Worker: hält die App offline bereit und erkennt neue Versionen auf dem Server.
const C = 'einkauf-v11';
const FILES = ['./', './index.html', './sync.js', './fb.js', './firebase-config.js', './manifest.webmanifest', './icon-180.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => Promise.all(FILES.map(f =>
    fetch(new Request(f, { cache: 'reload' })).then(r => { if (r.ok) return c.put(f, r); }).catch(() => {})
  ))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x))))
    .then(() => self.clients.claim()));
});

// Eigene Dateien kommen aus dem Speicher (schnell und offline). Anfragen an Firebase/Google werden nicht angefasst.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(C).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      return (e.request.mode === 'navigate' && await c.match('./')) || Response.error();
    }
  }));
});

async function same(a, b) {
  const x = new Uint8Array(await a.arrayBuffer()), y = new Uint8Array(await b.arrayBuffer());
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

// Lädt alle App-Dateien neu vom Server und meldet, ob sich etwas geändert hat.
async function check() {
  const c = await caches.open(C);
  let changed = false;
  await Promise.all(FILES.map(async f => {
    try {
      const net = await fetch(new Request(f, { cache: 'no-cache' }));
      if (!net.ok) return;
      const old = await c.match(f);
      if (!old || !(await same(net.clone(), old))) {
        await c.put(f, net);
        if (old) changed = true;
      }
    } catch (e) { /* offline: nichts zu tun */ }
  }));
  return changed;
}

self.addEventListener('message', e => {
  if (e.data !== 'check') return;
  e.waitUntil(check().then(changed => {
    if (changed) return self.clients.matchAll({ type: 'window' }).then(cs => cs.forEach(cl => cl.postMessage('updated')));
  }));
});
