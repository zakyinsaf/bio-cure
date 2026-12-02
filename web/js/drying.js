// web/js/drying.js — hitungan kadar air, target, dan perkiraan selesai.
export const targetWeight = (w0, kaAwal, kaTarget) => (w0 * (1 - kaAwal / 100)) / (1 - kaTarget / 100);

export function moistureNow(w0, kaAwal, w) {
  if (!(w0 > 0) || !Number.isFinite(w)) return null;
  const dry = w0 * (1 - kaAwal / 100);
  return w > dry ? (1 - dry / w) * 100 : 0;
}

export function median(values) {
  const s = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function batchProgress(batch, weight) {
  if (!batch || !(batch.w0 > 0) || !Number.isFinite(weight)) return 0;
  return Math.min(1, Math.max(0, (batch.w0 - weight) / (batch.w0 - batch.targetWeight)));
}

// Perkiraan sederhana dari laju 10 menit terakhir. Untuk lab yang dipercepat,
// angka ini adalah perkiraan waktu nyata, bukan jam simulasi.
const ms = (v) => (typeof v === 'number' ? v : Date.parse(v));

export function estimateEta(batch, history) {
  if (!batch || !history?.length) return null;
  const now = Date.now();
  const since = Math.max(now - 10 * 60e3, Number(batch.startedAt) || 0);
  const win = history.filter((p) => ms(p.ts) >= since && Number.isFinite(p.w));
  if (win.length < 6 || ms(win.at(-1).ts) - ms(win[0].ts) < 30e3) return null;
  const t0 = ms(win[0].ts);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of win) {
    const x = (ms(p.ts) - t0) / 3.6e6;
    sx += x; sy += p.w; sxx += x * x; sxy += x * p.w;
  }
  const n = win.length, den = n * sxx - sx * sx;
  if (!den) return null;
  const slope = (n * sxy - sx * sy) / den; // kg per jam nyata
  const last = win.at(-1).w;
  if (!(slope < -0.0001) || last <= batch.targetWeight) return null;
  return (last - batch.targetWeight) / -slope; // jam nyata
}
