// web/js/main.js — shell, navigasi, status koneksi, dan pemuatan halaman.
import { el, toast } from './ui.js';
import { icon } from './icons.js';
import { initStore, onChange, statusInfo, stopStore, store, deviceView } from './store.js';
import { isLoggedIn, onAuthChange } from './tb.js';
import { fmtAgo } from './format.js';
import { openNotifications } from './notifications.js';
import { openDevices } from './devices.js';
import { renderLogin } from './login.js';
import { IS_LOCAL } from './config.js';
import * as beranda from './pages/beranda.js';
import * as kontrol from './pages/kontrol.js';
import * as riwayat from './pages/riwayat.js';
import * as pengaturan from './pages/pengaturan.js';

const NAV = [
  { id: 'beranda', label: 'Beranda', icon: 'gauge', page: beranda },
  { id: 'kontrol', label: 'Kontrol', icon: 'sliders', page: kontrol },
  { id: 'riwayat', label: 'Riwayat', icon: 'history', page: riwayat },
  { id: 'pengaturan', label: 'Pengaturan', icon: 'settings', page: pengaturan },
];

const view = document.getElementById('view');
const railNav = document.getElementById('rail-nav');
const tabbar = document.getElementById('tabbar');
const pageTitle = document.getElementById('page-title');
const pageEyebrow = document.getElementById('page-eyebrow');
const banner = document.getElementById('app-banner');
const deviceBtn = document.getElementById('device-btn');
const deviceDot = document.getElementById('device-dot');
const deviceName = document.getElementById('device-name');
const deviceSub = document.getElementById('device-sub');
const railDot = document.getElementById('rail-dot');
const railName = document.getElementById('rail-name');
const railMeta = document.getElementById('rail-meta');
const railBadge = document.getElementById('rail-badge');
const notifBtn = document.getElementById('notif-btn');
const notifCount = document.getElementById('notif-count');
const authGate = document.getElementById('auth-gate');

let cleanup = null;
let currentId = null;

function buildNav() {
  for (const item of NAV) {
    railNav.append(el('a', {
      class: 'rail-link', href: `#/${item.id}`, 'data-route': item.id,
    }, icon(item.icon), el('span', {}, item.label)));

    tabbar.append(el('a', {
      href: `#/${item.id}`, 'data-route': item.id,
    }, icon(item.icon), el('span', {}, item.label)));
  }
}

function route() {
  if (!isLoggedIn()) return;
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  const item = NAV.find((n) => n.id === raw) ?? NAV[0];
  if (currentId === item.id) return;
  currentId = item.id;

  cleanup?.();
  cleanup = null;
  view.replaceChildren();
  window.scrollTo({ top: 0, behavior: 'auto' });

  pageTitle.textContent = item.page.title;
  pageEyebrow.textContent = item.page.eyebrow;
  document.title = `BIO-CURE · ${item.page.title}`;

  for (const a of document.querySelectorAll('[data-route]')) {
    if (a.dataset.route === item.id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }

  cleanup = item.page.render(view) ?? null;
}

function cssState(st) {
  if (st.state === 'online') return 'online';
  if (st.state === 'connecting') return 'connecting';
  if (st.state === 'empty') return 'empty';
  if (st.state === 'waiting') return 'offline';
  return 'offline';
}

function updateBanner(v, st) {
  let tone = null;
  let title = '';
  let detail = '';

  if (store.transport.state === 'offline') {
    tone = 'danger';
    title = 'Tidak terhubung';
    detail = st.detail || 'ThingsBoard tidak terjangkau.';
  } else if (store.transport.state === 'connecting' || store.transport.state === 'starting') {
    tone = 'warn';
    title = 'Menyambung';
    detail = 'Menghubungkan ke ThingsBoard…';
  } else if (!store.activeId) {
    tone = 'neutral';
    title = 'Belum ada alat';
    detail = 'Tidak ada perangkat BIO-CURE di akun ThingsBoard ini.';
  } else if (!v.online) {
    tone = 'warn';
    title = `${v.name} offline`;
    detail = 'Kontrol dinonaktifkan sampai alat kembali mengirim data.';
  }

  if (!title) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.dataset.tone = tone;
  banner.replaceChildren(
    icon(tone === 'danger' ? 'wifiOff' : tone === 'warn' ? 'alert' : 'cpu'),
    el('span', {}, el('strong', {}, title), ` — ${detail}`),
  );
}

function updateChrome() {
  const v = deviceView();
  const st = statusInfo();
  const state = cssState(st);

  deviceDot.dataset.state = state;
  deviceName.textContent = v.id ? v.name : 'Menunggu alat';
  deviceSub.textContent = st.label;

  railDot.dataset.state = state;
  railName.textContent = v.id ? v.name : 'Menunggu alat';
  railMeta.textContent = v.online
    ? `Data ${fmtAgo(v.lastTelemetryAt)}${v.rssi == null ? '' : ` · ${v.rssi} dBm`}`
    : st.detail;

  railBadge.textContent = IS_LOCAL ? 'Lokal · ThingsBoard' : 'ThingsBoard Cloud';

  const unread = store.unread;
  notifCount.hidden = unread <= 0;
  notifCount.textContent = unread > 99 ? '99+' : String(unread);

  updateBanner(v, st);
}

// ---------- login / logout ----------
function hideLogin() {
  document.body.dataset.auth = 'in';
  authGate.hidden = true;
  authGate.replaceChildren();
}

function showLogin() {
  document.body.dataset.auth = 'out';
  authGate.hidden = false;
  authGate.replaceChildren();
  // Setelah login, listener onAuthChange di bawah yang memuat data & merutekan.
  renderLogin(authGate, async () => { hideLogin(); });
  authGate.querySelector('input')?.focus();
}

// ---------- boot ----------
buildNav();
notifBtn.prepend(icon('bell'));

deviceBtn.addEventListener('click', openDevices);
notifBtn.addEventListener('click', openNotifications);

onChange(updateChrome);
window.addEventListener('hashchange', route);

onAuthChange((logged) => {
  if (logged) {
    hideLogin();
    initStore().then(() => {
      currentId = null;
      route();
      updateChrome();
    });
  } else {
    cleanup?.();
    cleanup = null;
    currentId = null;
    stopStore();
    showLogin();
  }
});

if (isLoggedIn()) {
  hideLogin();
  initStore().then(() => {
    route();
    updateChrome();
  });
  route();
  updateChrome();
} else {
  showLogin();
}

// toast kecil saat perangkat pertama kali terdeteksi (sekali per sesi).
let greeted = false;
onChange(() => {
  if (greeted) return;
  if (store.activeId) {
    greeted = true;
    toast(`${deviceView().name} terdeteksi`, { tone: 'good', timeout: 2200 });
  }
});
