// app/sw.js — simpan file aplikasi di cache supaya tetap terbuka saat offline / sinyal lemah
const CACHE = 'biocure-v7';                 // naikkan (v3, v4, …) bila daftar ASSETS berubah
const ASSETS = [
  './', './index.html', './manifest.json', './css/style.css',
  './js/charts.js', './js/condition.js', './js/config.js', './js/data.js', './js/drying.js',
  './js/format.js', './js/icons.js', './js/main.js', './js/reasons.js', './js/router.js', './js/store.js',
  './js/tb.js', './js/theme.js', './js/ui.js', './js/pages/antrean.js', './js/pages/beranda.js',
  './js/pages/jenis-ikan.js', './js/pages/kalibrasi.js', './js/pages/login.js', './js/pages/mulai.js',
  './js/pages/notifikasi.js', './js/pages/pengaturan.js', './js/pages/riwayat-detail.js',
  './js/pages/riwayat.js',
  './icons/icon-192.png', './icons/icon-512.png',
];
// file pihak ketiga yang tidak pernah berubah isinya (versi dikunci) → cache dulu
const STATIC_ORIGINS = ['https://cdn.jsdelivr.net', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
const SLOW_MS = 4000;                       // lebih lama dari ini → pakai salinan cache

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// simpan salinan respons yang berhasil (respons CDN tanpa CORS bertipe "opaque", tetap disimpan)
function put(req, res) {
  if (res.ok || res.type === 'opaque') {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
}

// File aplikasi: jaringan dulu, supaya versi terbaru langsung tampil setelah deploy ulang.
// Dulu cache dulu → HP terus memakai versi lama bila nama CACHE lupa dinaikkan.
// Offline atau sinyal lemah (> 4 detik) → pakai salinan di cache.
function networkFirst(req) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (res) => { if (!done && res) { done = true; resolve(res); } };
    const fromCache = () => caches.match(req, { ignoreSearch: true });
    fetch(req).then((res) => finish(put(req, res)),
      async () => finish((await fromCache()) ?? Response.error()));
    setTimeout(async () => finish(await fromCache()), SLOW_MS);
  });
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (STATIC_ORIGINS.includes(url.origin)) {
    // library berversi tetap (Chart.js) dan font
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => put(e.request, res))));
  } else if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(e.request));
  }
  // selain itu (API ThingsBoard) selalu lewat jaringan
});
