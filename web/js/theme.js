// web/js/theme.js — pilihan tema (Catppuccin, GitHub, macOS) disimpan di browser.
const KEY = 'biocure-theme';
const media = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set();

export const THEMES = [
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', scheme: 'dark', swatch: ['#1e1e2e', '#313244', '#94e2d5', '#fab387'] },
  { id: 'catppuccin-macchiato', name: 'Catppuccin Macchiato', scheme: 'dark', swatch: ['#24273a', '#363a4f', '#8bd5ca', '#f5a97f'] },
  { id: 'catppuccin-frappe', name: 'Catppuccin Frappé', scheme: 'dark', swatch: ['#303446', '#414559', '#81c8be', '#ef9f76'] },
  { id: 'catppuccin-latte', name: 'Catppuccin Latte', scheme: 'light', swatch: ['#eff1f5', '#dce0e8', '#179299', '#d96a1c'] },
  { id: 'github-dark', name: 'GitHub Dark', scheme: 'dark', swatch: ['#0d1117', '#30363d', '#3fb950', '#db6d28'] },
  { id: 'github-light', name: 'GitHub Light', scheme: 'light', swatch: ['#f6f8fa', '#d0d7de', '#1a7f37', '#bc4c00'] },
  { id: 'macos-dark', name: 'macOS Dark', scheme: 'dark', swatch: ['#1c1c1e', '#38383a', '#0a84ff', '#ff9f0a'] },
  { id: 'macos-light', name: 'macOS Light', scheme: 'light', swatch: ['#f5f5f7', '#dcdce0', '#007aff', '#c26a00'] },
  { id: 'auto', name: 'Ikut sistem', scheme: 'auto', swatch: ['#1e1e2e', '#eff1f5', '#94e2d5', '#0a84ff'] },
];

export const DEFAULT_THEME = 'auto';

const PALETTES = new Set(THEMES.filter((t) => t.id !== 'auto').map((t) => t.id));

export function resolveTheme(pref) {
  if (pref === 'auto') return media.matches ? 'catppuccin-latte' : 'catppuccin-mocha';
  return PALETTES.has(pref) ? pref : resolveTheme(DEFAULT_THEME);
}

export function getTheme() {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* mode privat */ }
  return THEMES.some((t) => t.id === saved) ? saved : DEFAULT_THEME;
}

export function applyTheme(pref = getTheme()) {
  const resolved = resolveTheme(pref);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = pref;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  return resolved;
}

export function setTheme(pref) {
  try { localStorage.setItem(KEY, pref); } catch { /* abaikan */ }
  applyTheme(pref);
  for (const fn of listeners) fn(pref, resolveTheme(pref));
}

export function onTheme(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

media.addEventListener('change', () => {
  if (getTheme() === 'auto') {
    applyTheme('auto');
    for (const fn of listeners) fn('auto', resolveTheme('auto'));
  }
});

applyTheme();
