// Offline režim: hra se hraje i bez internetu (třeba v autě).
// Soubory se podávají hned z uložené kopie a na pozadí se stáhnou nové verze,
// takže úprava webu se projeví při dalším spuštění hry.
const CACHE = 'mlsne-cicinky'
const FILES = ['./', 'game.js', 'world.js', 'manifest.webmanifest', 'assets/sprites.json', 'assets/sky.jpg',
  'assets/icon.png', 'assets/icon-192.png', 'assets/icon-512.png',
  ...['green', 'yellow', 'orange', 'red', 'white'].map(c => `assets/btn_${c}.png`)]

self.addEventListener('install', e => e.waitUntil((async () => {
  const sprites = await (await fetch('assets/sprites.json', { cache: 'no-cache' })).json()
  const pngs = Object.keys(sprites).filter(n => sprites[n].w).map(n => `assets/${n}.png`)   // stejně jako game.js
  await (await caches.open(CACHE)).addAll([...FILES, ...pngs])
  await self.skipWaiting()
})()))

self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const hit = await cache.match(e.request, { ignoreSearch: true })
    const fresh = fetch(e.request.url, { cache: 'no-cache' }).then(r => {
      if (r.ok) cache.put(e.request, r.clone())
      return r
    })
    if (!hit) return fresh
    e.waitUntil(fresh.catch(() => {}))     // bez internetu se nová verze prostě nestáhne
    return hit
  })())
})
