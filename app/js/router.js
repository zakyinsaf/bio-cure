// app/js/router.js — routing berbasis hash: #/dashboard, #/mulai/12, #/riwayat/3, …
import { icon } from './icons.js';

const routes = [];
let cleanup = null;
let seq = 0;
const visited = [];            // jejak halaman, untuk tombol kembali di header

// opts.tab    : menu bawah yang ditandai aktif (bawaan: segmen pertama path)
// opts.back   : halaman tujuan tombol kembali bila tidak ada halaman sebelumnya (membuat header punya tombol kembali)
// opts.focus  : sembunyikan menu bawah (langkah-langkah panduan, layar penuh)
// opts.backIcon: 'back' (panah) atau 'close' (×)
export function route(pattern, title, render, opts = {}) {
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
  routes.push({ re, title, render, ...opts });
}

export function startRouter(root, guard = async () => null) {
  const backBtn = document.getElementById('back');
  let current = null;

  backBtn.addEventListener('click', () => {
    if (visited.length > 1) history.back();
    else location.hash = '#' + (current?.back ?? '/dashboard');
  });

  async function go(event) {
    const my = ++seq;
    const keepScroll = event?.type === 'themechange' ? window.scrollY : 0;   // ganti tema: tetap di posisi
    const path = location.hash.slice(1) || '/dashboard';
    const redirect = await guard(path);
    if (my !== seq) return;                       // sudah ada navigasi yang lebih baru
    if (redirect) { location.hash = '#' + redirect; return; }
    const hit = routes.find((r) => r.re.test(path));
    if (!hit) { location.hash = '#/dashboard'; return; }

    // jejak halaman: kembali ke halaman sebelumnya = pop, selain itu push
    if (event?.type !== 'themechange') {
      if (visited.length > 1 && visited.at(-2) === path) visited.pop();
      else if (visited.at(-1) !== path) visited.push(path);
      if (!hit.back) visited.splice(0, visited.length - 1);   // halaman utama (menu bawah) memulai jejak baru
    }

    if (cleanup) cleanup();                       // lepas langganan & grafik halaman lama
    cleanup = null;
    current = hit;
    // tiap halaman dirender ke wadahnya sendiri (display: contents). Halaman async yang
    // masih memuat data saat pengguna pindah halaman hanya mengisi wadah lama yang sudah dilepas.
    const view = document.createElement('div');
    view.className = 'view';
    root.replaceChildren(view);
    const params = path.match(hit.re).groups ?? {};
    const title = typeof hit.title === 'function' ? hit.title(params) : hit.title;
    document.body.dataset.route = path.split('/')[1];
    document.body.dataset.sub = String(Boolean(hit.back));
    document.body.dataset.focus = String(Boolean(hit.focus));
    backBtn.replaceChildren(icon(hit.backIcon ?? 'back'));
    backBtn.setAttribute('aria-label', hit.backIcon === 'close' ? 'Tutup' : 'Kembali');
    document.getElementById('page-title').textContent = title;
    document.title = `${title} · BIO-CURE`;
    const tab = hit.tab ?? '/' + path.split('/')[1];
    for (const a of document.querySelectorAll('.tabs a')) {
      if (a.getAttribute('href').slice(1) === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    window.scrollTo(0, keepScroll);
    const done = (await hit.render(view, params)) ?? null;
    if (my !== seq) { done?.(); return; }         // sudah pindah halaman → langsung bersihkan
    cleanup = done;
    if (keepScroll) window.scrollTo(0, keepScroll);
  }
  window.addEventListener('hashchange', go);
  window.addEventListener('themechange', go);     // gambar ulang halaman (warna grafik ikut tema)
  go();
}
