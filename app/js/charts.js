// app/js/charts.js — grafik garis berbasis waktu dengan Chart.js (window.Chart dari CDN)
import { fmtClock } from './format.js';

// warna sumbu & garis bantu diambil dari tema aktif (gelap/terang)
const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const HOUR = 3600e3;
const WIB = 7 * HOUR;
export const COLORS = { w: '#14b8a6', t: '#e0663a', rh: '#3f8ce8', fan: '#9085e9', tec: '#d55181' };

// tick di jam bulat WIB (tiap 1/2/3/6/12/24 jam, maksimal ±6 tick); tengah malam diberi nama hari
const dayName = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric' });
function wibTicks(min, max) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const range = max - min;
  // rentang > 6 hari → kelipatan hari, supaya tick tidak pernah lebih dari ±6
  const step = [1, 2, 3, 6, 12, 24].map((h) => h * HOUR).find((s) => range / s <= 6)
    ?? Math.ceil(range / 6 / (24 * HOUR)) * 24 * HOUR;
  const ticks = [];
  for (let v = Math.ceil((min + WIB) / step) * step - WIB; v <= max; v += step) ticks.push({ value: v });
  return ticks;
}
const tickLabel = (v) => ((v + WIB) % (24 * HOUR) === 0 ? dayName.format(v) : fmtClock(v));

export function timeChart(canvas, { color, unit, digits = 1 }) {
  const GRID = css('--line', '#22324b');
  const INK2 = css('--ink-3', '#74859d');
  window.Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  return new window.Chart(canvas, {
    type: 'line',
    data: { datasets: [{ data: [], borderColor: color, backgroundColor: color + '1a', fill: true,
      borderWidth: 2, pointRadius: 0, tension: 0.2 }] },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.datasetIndex === 0,
          callbacks: {
            title: (items) => fmtClock(items[0].parsed.x),
            label: (item) => `${item.parsed.y.toLocaleString('id-ID', { maximumFractionDigits: digits })} ${unit}`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear', bounds: 'data', grid: { color: GRID },
          afterBuildTicks: (axis) => { axis.ticks = wibTicks(axis.min, axis.max); },
          ticks: { color: INK2, callback: tickLabel },
        },
        y: { grid: { color: GRID }, ticks: { color: INK2 } },
      },
    },
  });
}

// rows: [{ ts, ... }] dari Supabase; key: 'w' | 't' | 'rh'; target: garis putus-putus (opsional)
export function setSeries(chart, rows, key, target = null) {
  const pts = rows.map((r) => ({ x: Date.parse(r.ts), y: r[key] })).filter((p) => p.y != null);
  chart.data.datasets[0].data = pts;
  chart.data.datasets.length = 1;
  // data < 1 jam (mis. batch baru): tampilkan jendela 1 jam penuh, data tumbuh dari kiri
  const x = chart.options.scales.x;
  if (pts.length && pts.at(-1).x - pts[0].x < HOUR) { x.min = pts[0].x; x.max = pts[0].x + HOUR; }
  else { delete x.min; delete x.max; }
  if (target != null && pts.length) {
    chart.data.datasets.push({
      data: [{ x: x.min ?? pts[0].x, y: target }, { x: x.max ?? pts.at(-1).x, y: target }],
      borderColor: css('--ink-3', '#74859d'), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, fill: false,
    });
  }
  chart.update('none');
}

// samakan rentang sumbu X beberapa grafik (riwayat batch)
export function setRange(chart, min, max) {
  chart.options.scales.x.min = min;
  chart.options.scales.x.max = max;
  chart.update('none');
}
