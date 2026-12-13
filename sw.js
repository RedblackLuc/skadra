// SKADRA: praca bez internetu. Strona: najpierw sieć (nowe wersje), bez sieci kopia z pamięci.
const CACHE = 'skadra-aa0ae4e0a54d';
const FILES = ['./', './index.html', './privacy.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && !/-ocr$/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // do pamięci trafia tylko poprawna odpowiedź (nie strona błędu) i pod właściwą nazwą
    const app = /\/(index\.html)?$/.test(new URL(req.url).pathname), key = app ? './index.html' : req;
    e.respondWith(fetch(req).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(key, cp)); } return r; })
      .catch(() => caches.match(key).then((r) => r || caches.match('./index.html'))));
    return;
  }
  // odczyt screenów Zepp: duże pliki programu raz pobrane zostają w pamięci (działa też bez internetu)
  if (/\/ocr\/(tesseract|worker|pol\.)/.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(CACHE + '-ocr').then((c) => c.match(req).then((r) => r || fetch(req).then((n) => { if (n.ok) c.put(req, n.clone()); return n; }))));
    return;
  }
  e.respondWith(caches.match(req).then((r) => r || fetch(req)));
});
