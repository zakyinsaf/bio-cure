// app/js/format.js — angka & waktu gaya Indonesia, zona WIB
const clock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const dayClock = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

export const fmtClock = (ms) => clock.format(ms);            // 15.30
export const fmtDayClock = (ms) => dayClock.format(ms);      // Sel, 17 Nov, 15.30
export const fmtNum = (v, digits = 1) => (v == null || !Number.isFinite(+v) ? '—'
  : (+v).toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const fmtKg = (v, digits = 2) => `${fmtNum(v, digits)} kg`;            // 1,82 kg

export function fmtDuration(hours) {
  if (hours == null || !Number.isFinite(hours)) return '—';
  const m = Math.round(hours * 60), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? `${d} hari ${h} jam` : h ? `${h} jam ${mm} mnt` : `${mm} mnt`;
}

// "12 dtk lalu", "5 mnt lalu", "2 jam lalu"
export function fmtAgo(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s} dtk lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
}

// angka dari input pengguna; menerima koma desimal ("72,5")
export const parseNum = (s) => Number(String(s).trim().replace(',', '.'));

// persen ringkas: 75 → "75%", 72.5 → "72,5%"
export const fmtPct = (v) => (v == null || !Number.isFinite(+v) ? '—'
  : `${(+v).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`);

const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short' });
export const fmtDate = (ms) => day.format(ms);               // Sel, 17 Nov

// sapaan sesuai jam WIB
const hourWib = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' });
export function greeting(ms = Date.now()) {
  const h = Number(hourWib.format(ms));
  if (h >= 4 && h < 11) return 'Selamat pagi';
  if (h >= 11 && h < 15) return 'Selamat siang';
  if (h >= 15 && h < 18) return 'Selamat sore';
  return 'Selamat malam';
}
