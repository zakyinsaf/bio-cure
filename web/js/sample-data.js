// web/js/sample-data.js — data contoh untuk melihat tampilan Riwayat sebelum Supabase disambungkan.
// Semua baris di sini diberi label "contoh" di UI. Tidak dipakai untuk keputusan nyata.
const H = 3600e3;
const now = Date.now();

function rnd(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeSeries({ start, hours, w0, target, reachedFraction = 0.86, seed = 1 }) {
  const r = rnd(seed);
  const n = Math.max(18, Math.round(hours * 2));
  const rows = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const ts = start + f * hours * H;
    const wibHour = ((ts / H + 7) % 24 + 24) % 24;
    const sun = Math.max(0, Math.sin((Math.PI * (wibHour - 6.75)) / 12));
    const progress = Math.min(1, f / reachedFraction);
    const eased = 1 - (1 - progress) ** 1.7;
    const w = w0 - (w0 - target) * eased + (r() - 0.5) * 0.012;
    const t = 27 + 11 * sun + 2.5 * Math.max(0, Math.cos((2 * Math.PI * (wibHour - 14.5)) / 24)) + (r() - 0.5) * 1.2;
    const rh = Math.max(35, Math.min(92, 78 - 28 * sun + 6 * Math.sin(i / 3) + (r() - 0.5) * 4));
    rows.push({
      ts: new Date(ts).toISOString(),
      t: Math.round(t * 10) / 10,
      rh: Math.round(rh * 10) / 10,
      w: Math.max(target * 0.97, Math.round(w * 1000) / 1000),
      fan_ratio: rh > 65 ? 1 : 0.1,
      tec_ratio: t < 38 ? 0.5 : 0,
    });
  }
  return rows;
}

const batches = [
  {
    id: 104,
    product: 'Ikan Asin Teri',
    status: 'done',
    w0: 3.24,
    target: 1.35,
    kaAwal: 75,
    kaTarget: 40,
    startedAt: new Date(now - 30 * H).toISOString(),
    endedAt: new Date(now - 14 * H).toISOString(),
    reachedAt: new Date(now - 15 * H).toISOString(),
    note: 'Contoh data · TPI Lampulo',
    seed: 7,
    hours: 16,
    reachedFraction: 0.88,
  },
  {
    id: 103,
    product: 'Ikan Asin Belah',
    status: 'done',
    w0: 5.1,
    target: 2.13,
    kaAwal: 75,
    kaTarget: 40,
    startedAt: new Date(now - 4 * 24 * H).toISOString(),
    endedAt: new Date(now - 4 * 24 * H + 22 * H).toISOString(),
    reachedAt: new Date(now - 4 * 24 * H + 20.5 * H).toISOString(),
    note: 'Contoh data · pengeringan siang',
    seed: 19,
    hours: 22,
    reachedFraction: 0.9,
  },
  {
    id: 102,
    product: 'Ikan Asin Rebon',
    status: 'cancelled',
    w0: 2.05,
    target: 0.86,
    kaAwal: 75,
    kaTarget: 40,
    startedAt: new Date(now - 7 * 24 * H).toISOString(),
    endedAt: new Date(now - 7 * 24 * H + 6 * H).toISOString(),
    reachedAt: null,
    note: 'Contoh data · dihentikan karena hujan',
    seed: 31,
    hours: 6,
    reachedFraction: 0.42,
  },
];

export function sampleBatches() {
  return batches.map((b) => ({
    ...b,
    series: makeSeries({
      start: Date.parse(b.startedAt),
      hours: b.hours,
      w0: b.w0,
      target: b.target,
      reachedFraction: b.reachedFraction,
      seed: b.seed,
    }),
  }));
}
