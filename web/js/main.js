// web/js/main.js — shell, navigasi, status koneksi, dan pemuatan halaman.
import { el, toast } from './ui.js';
import { icon } from './icons.js';
import { initStore, onChange, statusInfo, store, deviceView } from './store.js';
import { fmtAgo } from './format.js';
import { applyTheme, getTheme, nextTheme, setTheme, onTheme, THEMES } from './theme.js';
import { openNotifications } from './notifications.js';
import { DEVICE_ID } from './config.js';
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
const linkPill = document.getElementById('link-pill');
const linkLabel = document.getElementById('link-label');
const railPill = document.getElementById('rail-pill');
const railName = document.getElementById('rail-name');
const railMeta = document.getElementById('rail-meta');
const themeBtn = document.getElementById('theme-btn');
const notifBtn = document.getElementById('notif-btn');
const notifCount = document.getElementById('notif-count');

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

function syncThemeButton() {
  const theme = THEMES.find((t) => t.id === getTheme()) ?? THEMES[0];
  themeBtn.replaceChildren(icon(theme.icon));
  themeBtn.title = `Tema: ${theme.label}`;
  themeBtn.setAttribute('aria-label', `Tema: ${theme.label}. Klik untuk mengganti.`);
}

function updateChrome() {
  const v = deviceView();
  const st = statusInfo();
  const cssState = st.state === 'waiting' ? 'connecting' : st.state;

  linkPill.dataset.state = cssState;
  linkLabel.textContent = st.label;
  linkPill.title = st.detail;

  railPill.dataset.state = cssState;
  railPill.title = st.detail;
  railName.textContent = `BIO-CURE ${DEVICE_ID.replace(/^biocure-?/i, '') || '01'}`;
  railMeta.textContent = st.state === 'online'
    ? `Data ${fmtAgo(v.lastTelemetryAt)} · ${v.rssi == null ? 'RSSI —' : `${v.rssi} dBm`}`
    : st.detail;

  const unread = store.unread;
  notifCount.hidden = unread <= 0;
  notifCount.textContent = unread > 99 ? '99+' : String(unread);
}

// ---------- boot ----------
buildNav();
syncThemeButton();
notifBtn.prepend(icon('bell'));

themeBtn.addEventListener('click', () => {
  const next = nextTheme(getTheme());
  setTheme(next);
  syncThemeButton();
  const t = THEMES.find((x) => x.id === next);
  toast(`Tema ${t.label.toLowerCase()}`, { tone: 'neutral', timeout: 1600 });
});

notifBtn.addEventListener('click', openNotifications);

onTheme(syncThemeButton);
onChange(updateChrome);
window.addEventListener('hashchange', route);

initStore();
route();
updateChrome();
