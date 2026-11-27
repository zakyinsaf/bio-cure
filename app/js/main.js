// app/js/main.js — titik awal aplikasi
import { configured, isLoggedIn, onAuthChange } from './tb.js';
import { route, startRouter } from './router.js';
import { initStore, stopStore, onChange, store } from './store.js';
import { el } from './ui.js';
import { icon, art } from './icons.js';
import { applyTheme } from './theme.js';
import { fmtClock } from './format.js';
import { renderLogin } from './pages/login.js';
import { renderHome } from './pages/beranda.js';
import { renderStart } from './pages/mulai.js';
import { renderCalibration } from './pages/kalibrasi.js';
import { renderQueue, renderPlan } from './pages/antrean.js';
import { renderProducts } from './pages/jenis-ikan.js';
import { renderHistory } from './pages/riwayat.js';
import { renderBatchDetail } from './pages/riwayat-detail.js';
import { renderSettings, renderThresholds, renderTestMode, renderDeviceInfo, renderHeater } from './pages/pengaturan.js';
import { renderNotifications } from './pages/notifikasi.js';
import { greeting } from './format.js';

applyTheme();
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));

if ('serviceWorker' in navigator && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
  navigator.serviceWorker.register('./sw.js');
}

if (!configured) {
  document.body.dataset.route = 'login';
  document.getElementById('page-title').textContent = 'Pengaturan awal';
  document.getElementById('app').append(el('section', { class: 'card empty-state' },
    art('rack'),
    el('h2', { class: 'hero-title' }, 'Aplikasi belum diatur'),
    el('p', { class: 'lead' }, 'Isi TB_URL dan DEVICE_ID di app/js/config.js, lalu muat ulang halaman ini.'),
    el('p', { class: 'meta' }, 'Langkah lengkap ada di PANDUAN-SINGKAT.md.')));
} else {
  const sub = (back, tab, extra = {}) => ({ back, tab, ...extra });
  const wizard = (back, tab) => ({ back, tab, focus: true, backIcon: 'close' });
  route('/login', 'Masuk', renderLogin);
  route('/dashboard', () => greeting(), renderHome);
  route('/mulai', 'Mulai pengeringan', renderStart, wizard('/dashboard', '/dashboard'));
  route('/mulai/:id', 'Mulai pengeringan', renderStart, wizard('/dashboard', '/dashboard'));
  route('/antrean', 'Antrean', renderQueue, sub('/dashboard', '/dashboard', { focus: true }));
  route('/rencana', 'Rencana baru', renderPlan, wizard('/antrean', '/dashboard'));
  route('/rencana/:id', 'Ubah rencana', renderPlan, wizard('/antrean', '/dashboard'));
  route('/riwayat', 'Riwayat', renderHistory);
  route('/riwayat/:id', 'Detail pengeringan', renderBatchDetail, sub('/riwayat', '/riwayat'));
  route('/pengaturan', 'Pengaturan', renderSettings);
  route('/pengaturan/batas', 'Batas suhu & kelembapan', renderThresholds, sub('/pengaturan', '/pengaturan', { focus: true }));
  route('/pengaturan/uji', 'Mode uji kipas', renderTestMode, sub('/pengaturan', '/pengaturan', { focus: true }));
  route('/pengaturan/pemanas', 'Pengaturan pemanas', renderHeater, sub('/pengaturan', '/pengaturan', { focus: true }));
  route('/pengaturan/info', 'Info alat', renderDeviceInfo, sub('/pengaturan', '/pengaturan'));
  route('/kalibrasi', 'Kalibrasi timbangan', renderCalibration, wizard('/pengaturan', '/pengaturan'));
  route('/jenis-ikan', 'Jenis ikan', renderProducts, sub('/pengaturan', '/pengaturan', { focus: true }));
  route('/notifikasi', 'Notifikasi', renderNotifications, sub('/dashboard'));
  // tautan versi lama → halaman baru
  const go = (to) => (_, p) => { location.hash = '#' + to.replace(':id', p.id); };
  route('/batch', 'Antrean', go('/antrean'));
  route('/batch/baru', 'Rencana baru', go('/rencana'));
  route('/batch-baru', 'Rencana baru', go('/rencana'));
  route('/batch/:id/mulai', 'Mulai pengeringan', go('/mulai/:id'));
  route('/batch/:id/ubah', 'Ubah rencana', go('/rencana/:id'));
  route('/perangkat', 'Pengaturan', go('/pengaturan'));

  // chip header diperbarui di semua halaman
  onChange(({ device, unread }) => {
    const esp = document.getElementById('chip-esp');
    esp.dataset.online = String(Boolean(device?.online));
    esp.querySelector('.label').textContent = device?.online ? 'Online' : 'Offline';
    esp.title = device?.lastSeen && !device.online ? `Alat terakhir aktif ${fmtClock(device.lastSeen)} WIB` : 'Alat tersambung';
    const count = document.querySelector('#chip-notif .count');
    count.hidden = !unread;
    count.textContent = unread > 99 ? '99+' : String(unread);
    document.getElementById('chip-notif').setAttribute('aria-label', unread ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi');
  });

  // sesi habis / keluar → kembali ke halaman masuk
  onAuthChange((loggedIn) => {
    if (!loggedIn) { stopStore(); location.hash = '#/login'; }
  });

  // semua halaman kecuali login wajib masuk dulu
  startRouter(document.getElementById('app'), async (path) => {
    if (!isLoggedIn() && path !== '/login') return '/login';
    if (isLoggedIn() && path === '/login') return '/dashboard';
    if (isLoggedIn() && !store.loaded) await initStore();
    return null;
  });
}
