// app/js/drying.js — perhitungan kadar air, target, status, dan perkiraan selesai
export function targetWeight(w0, kaAwal, kaTarget) {
  return (w0 * (1 - kaAwal / 100)) / (1 - kaTarget / 100);
}

export function moistureNow(w0, kaAwal, w) {
  const dry = w0 * (1 - kaAwal / 100);          // massa padatan, tetap selama pengeringan
  return w > dry ? (1 - dry / w) * 100 : 0;     // % basis basah
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// kemiringan regresi linear berat terhadap waktu (kg per jam)
function slopePerHour(rows) {
  const t0 = rows[0].ts;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const r of rows) {
    const x = (r.ts - t0) / 3.6e6;
    sx += x; sy += r.w; sxx += x * x; sxy += x * r.w;
  }
  const n = rows.length, den = n * sxx - sx * sx;
  return den ? (n * sxy - sx * sy) / den : 0;
}

/**
 * batch: { w0, wTarget, kaAwal, reachedAt }       (kg, kg, %, tanggal|null)
 * rows : data batch terurut waktu: { ts (ms), t (°C), rh (%), w (kg) }
 * th   : ambang perangkat, minimal { tec_on }
 */
export function assessBatch(batch, rows, th) {
  const out = { status: 'collecting', wNow: null, kaNow: null, progress: 0, rateKgH: null, etaH: null };
  if (!rows.length) return out;

  const last = rows[rows.length - 1];
  const wNow = median(rows.slice(-5).map((r) => r.w));
  out.wNow = wNow;
  out.kaNow = moistureNow(batch.w0, batch.kaAwal, wNow);
  out.progress = Math.min(1, Math.max(0, (batch.w0 - wNow) / (batch.w0 - batch.wTarget)));
  if (batch.reachedAt) return { ...out, status: 'done', etaH: 0 };

  const win = rows.filter((r) => r.ts >= last.ts - 60 * 60e3);     // 60 menit terakhir
  if (win.length < 8 || last.ts - win[0].ts < 25 * 60e3) return out; // data belum cukup

  const rate = slopePerHour(win);
  const rel = rate / batch.w0;                                      // fraksi berat awal per jam
  out.rateKgH = rate;

  if (rel < -0.002) {
    out.status = 'drying';
    const dry = batch.w0 * (1 - batch.kaAwal / 100);
    const X = wNow / dry - 1, Xt = batch.wTarget / dry - 1, Xe = 0.1;
    if (X <= Xt) out.etaH = 0;
    else if (Xt - Xe > 0) {
      const k = -(rate / dry) / (X - Xe);                            // model Lewis
      out.etaH = Math.log((X - Xe) / (Xt - Xe)) / k;
    } else out.etaH = (wNow - batch.wTarget) / -rate;               // cadangan: linear
  } else if (rel > 0.0015) {
    out.status = 'absorbing';
  } else {
    const poor = last.t < th.tec_on + 3 || last.rh > 70;
    out.status = poor ? 'paused' : 'slow';
  }
  return out;
}
