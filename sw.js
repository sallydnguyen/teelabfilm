const CACHE_NAME = 'teelabfilm-shell-v11';
const CORE_FILES = [
  './', './index.html', './about.html', './vietqr.html', './manifest.json', './logo.jpg', './version.json',
  './assets/vietqr-timo.jpg',
  './assets/samples/coffee.jpg',
  './assets/fonts/Caveat-TeeLab.woff2'
];
const WARM_FILES = [
  './assets/gear/films/fuji-c200.webp',
  './assets/gear/films/fuji-classic-chrome.webp',
  './assets/gear/films/fuji-fujicolor-100.webp',
  './assets/gear/films/fuji-industrial-100.webp',
  './assets/gear/films/fuji-natura-1600.webp',
  './assets/gear/films/fuji-pro-400h.webp',
  './assets/gear/films/fuji-provia-100f.webp',
  './assets/gear/films/fuji-superia-400.webp',
  './assets/gear/films/fuji-superia-premium-400.webp',
  './assets/gear/films/fuji-velvia-50.webp',
  './assets/gear/films/fuji-venus-800.webp',
  './assets/gear/films/kodak-colorplus-200.webp',
  './assets/gear/films/kodak-ektachrome-e100.webp',
  './assets/gear/films/kodak-ektar-100.webp',
  './assets/gear/films/kodak-gold-200.webp',
  './assets/gear/films/kodak-portra-160.webp',
  './assets/gear/films/kodak-portra-400.webp',
  './assets/gear/films/kodak-portra-800.webp',
  './assets/gear/films/kodak-pro-image-100.webp',
  './assets/gear/films/kodak-tri-x-400.webp',
  './assets/gear/films/kodak-ultramax-400.webp',
  './assets/gear/films/kodak-vision3-200t.webp',
  './assets/gear/films/kodak-vision3-250d.webp',
  './assets/gear/films/kodak-vision3-500t.webp',
  './assets/gear/films/adox-color-mission.webp',
  './assets/gear/films/agfa-apx-400.webp',
  './assets/gear/films/agfa-vista-200.webp',
  './assets/gear/films/amber-t800.webp',
  './assets/gear/films/cinestill-50d.webp',
  './assets/gear/films/cinestill-400d.webp',
  './assets/gear/films/cinestill-800t.webp',
  './assets/gear/films/harman-phoenix-200.webp',
  './assets/gear/films/harman-red-125.webp',
  './assets/gear/films/ilford-delta-100.webp',
  './assets/gear/films/ilford-delta-3200.webp',
  './assets/gear/films/ilford-hp5.webp',
  './assets/gear/films/lomo-100.webp',
  './assets/gear/films/lomo-400.webp',
  './assets/gear/films/lomo-800.webp',
  './assets/gear/films/lomochrome-metropolis.webp',
  './assets/gear/films/lomochrome-purple.webp',
  './assets/gear/films/lomochrome-turquoise.webp',
  './assets/gear/films/lomocolor-92.webp',
  './assets/gear/films/lucky-color-200.webp',
  './assets/gear/films/orwo-nc400.webp',
  './assets/gear/films/orwo-nc500.webp',
  './assets/gear/films/popho-luminar-100.webp'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(CORE_FILES.map(url => cache.add(new Request(url, { cache: 'no-cache' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => (key.startsWith('teelabfilm-shell-') || key.startsWith('tees-lab-shell-')) && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
      .then(() => {
        caches.open(CACHE_NAME).then(async cache => {
          for (const url of WARM_FILES) {
            try {
              const hit = await cache.match(url);
              if (!hit) await cache.add(new Request(url, { cache: 'no-cache' }));
            } catch (e) {}
          }
        }).catch(() => {});
      })
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const reqUrl = new URL(request.url);
  if (request.method !== 'GET' || reqUrl.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(new Request(request, { cache: 'reload' })).then(async response => {
      if (response.ok) await caches.open(CACHE_NAME).then(cache => cache.put('./index.html', response.clone()));
      return response;
    }).catch(async () => (await caches.match('./index.html')) || (await caches.match('./')) || Response.error()));
    return;
  }

  if (reqUrl.pathname.endsWith('/version.json')) {
    event.respondWith(fetch(new Request(request, { cache: 'no-cache' })).catch(() => caches.match(request)));
    return;
  }

  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(async response => {
    if (response.ok) await caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
    return response;
  })));
});
