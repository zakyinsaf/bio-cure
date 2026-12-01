// web/js/theme.js — preferensi tema gelap / terang / ikut sistem.
const KEY = 'biocure-theme';
const media = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set();

export const THEMES = [
  { id: 'dark', label: 'Gelap', icon: 'moon' },
  { id: 'light', label: 'Terang', icon: 'sun' },
  { id: 'auto', label: 'Sistem', icon: 'auto' },
];

export function getTheme() {
  const saved = localStorage.getItem(KEY);
  return THEMES.some((t) => t.id === saved) ? saved : 'dark';
}

function resolved(theme) {
  if (theme === 'auto') return media.matches ? 'light' : 'dark';
  return theme;
}

export function applyTheme(theme = getTheme()) {
  const value = resolved(theme);
  document.documentElement.dataset.theme = value;
  const color = value === 'light' ? '#eef2ec' : '#08110e';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  return value;
}

export function setTheme(theme) {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
  for (const fn of listeners) fn(theme, resolved(theme));
}

export function onTheme(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

media.addEventListener('change', () => {
  if (getTheme() === 'auto') {
    applyTheme('auto');
    for (const fn of listeners) fn('auto', resolved('auto'));
  }
});

export function nextTheme(theme = getTheme()) {
  const i = THEMES.findIndex((t) => t.id === theme);
  return THEMES[(i + 1) % THEMES.length].id;
}

applyTheme();
