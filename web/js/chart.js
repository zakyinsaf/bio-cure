// web/js/chart.js — grafik garis SVG ringan, tanpa pustaka luar.
import { fmtClock, fmtNum } from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 640;
const H = 210;
const PAD = { l: 44, r: 14, t: 16, b: 28 };

function node(tag, attrs = {}, text = null) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

export function lineChart(rows, {
  key = 'w', color = 'var(--accent)', unit = 'kg', digits = 2,
  target = null, label = 'Berat', height = 210,
} = {}) {
  const pts = rows
    .map((r) => ({ x: Date.parse(r.ts), y: r[key] }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const svg = node('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'line-chart',
    role: 'img',
    'aria-label': `Grafik ${label}`,
    preserveAspectRatio: 'none',
  });
  svg.style.height = `${height}px`;

  const defs = node('defs');
  const gid = `g-${key}-${Math.random().toString(36).slice(2, 7)}`;
  const grad = node('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.append(node('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '.28' }));
  grad.append(node('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0' }));
  defs.append(grad);
  svg.append(defs);

  if (pts.length < 2) {
    svg.append(node('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'chart-empty' }, 'Belum ada data'));
    return svg;
  }

  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  let y0 = Math.min(...pts.map((p) => p.y));
  let y1 = Math.max(...pts.map((p) => p.y));
  if (target != null) { y0 = Math.min(y0, target); y1 = Math.max(y1, target); }
  if (y1 - y0 < 0.0001) { y0 -= 0.5; y1 += 0.5; }
  const padY = (y1 - y0) * 0.12;
  y0 -= padY; y1 += padY;

  const sx = (x) => PAD.l + ((x - x0) / (x1 - x0 || 1)) * (W - PAD.l - PAD.r);
  const sy = (y) => PAD.t + (1 - (y - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b);

  // grid horizontal + label nilai
  for (let i = 0; i <= 3; i++) {
    const y = PAD.t + (i / 3) * (H - PAD.t - PAD.b);
    const value = y1 - (i / 3) * (y1 - y0);
    svg.append(node('line', { x1: PAD.l, x2: W - PAD.r, y1: y, y2: y, class: 'chart-grid' }));
    svg.append(node('text', { x: PAD.l - 8, y: y + 4, 'text-anchor': 'end', class: 'chart-label' }, fmtNum(value, digits)));
  }

  // area + garis
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(2)},${sy(p.y).toFixed(2)}`).join(' ');
  const area = `${line} L${sx(pts.at(-1).x).toFixed(2)},${H - PAD.b} L${sx(pts[0].x).toFixed(2)},${H - PAD.b} Z`;
  svg.append(node('path', { d: area, fill: `url(#${gid})`, stroke: 'none' }));
  svg.append(node('path', { d: line, fill: 'none', stroke: color, 'stroke-width': '2.4', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

  // garis target
  if (target != null) {
    const ty = sy(target);
    svg.append(node('line', { x1: PAD.l, x2: W - PAD.r, y1: ty, y2: ty, class: 'chart-target' }));
    svg.append(node('text', { x: W - PAD.r, y: ty - 6, 'text-anchor': 'end', class: 'chart-target-label' }, `target ${fmtNum(target, digits)} ${unit}`));
  }

  // label waktu kiri & kanan
  svg.append(node('text', { x: PAD.l, y: H - 8, class: 'chart-label' }, fmtClock(x0)));
  svg.append(node('text', { x: W - PAD.r, y: H - 8, 'text-anchor': 'end', class: 'chart-label' }, fmtClock(x1)));

  // titik terakhir
  const last = pts.at(-1);
  svg.append(node('circle', { cx: sx(last.x), cy: sy(last.y), r: '4', fill: color, class: 'chart-last' }));

  return svg;
}
