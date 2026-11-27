// app/js/theme.js — tema gelap / terang / ikuti sistem, disimpan per HP
// Tema terang membantu saat layar dibaca di bawah terik matahari (README bagian 9.12).
const KEY = 'biocure-theme';
const media = window.matchMedia('(prefers-color-scheme: light)');

export function getThemeMode() {
  try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; }
}

const resolve = (mode) => (mode === 'auto' ? (media.matches ? 'light' : 'dark') : mode);

export function applyTheme(mode = getThemeMode()) {
  const theme = resolve(mode);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f3f6f9' : '#0a1120');
}

export function setThemeMode(mode) {
  try { localStorage.setItem(KEY, mode); } catch { /* mode privat: berlaku sampai halaman ditutup */ }
  applyTheme(mode);
  window.dispatchEvent(new Event('themechange'));     // router menggambar ulang grafik dengan warna baru
}

media.addEventListener?.('change', () => {
  if (getThemeMode() !== 'auto') return;
  applyTheme('auto');
  window.dispatchEvent(new Event('themechange'));
});
