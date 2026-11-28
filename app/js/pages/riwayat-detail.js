// app/js/pages/riwayat-detail.js — detail satu pengeringan: ringkasan, satu grafik (pilih Berat/Suhu/Kelembapan), lainnya
import { batches as batchData } from '../data.js';
import { tb } from '../tb.js';
import { store, refreshMeta, toKg } from '../store.js';
import { el, toast, confirmDialog, formDialog, downloadCsv } from '../ui.js';
import { icon } from '../icons.js';
import { moistureNow } from '../drying.js';
import { fmtKg, fmtNum, fmtPct, fmtDayClock, fmtDuration } from '../format.js';
import { timeChart, setSeries, setRange, COLORS } from '../charts.js';
import { stageOf } from '../condition.js';

// interval rata-rata supaya ≤ ±600 titik per grafik
function bucketMinutes(hours) {
  const m = Math.ceil((hours * 60) / 600);
  return Math.max(5, Math.ceil(m / 5) * 5);
}

export async function renderBatchDetail(root, { id }) {
  let chart = null;
  const loading = el('section', { class: 'card' }, el('p', { class: 'meta' }, 'Memuat…'));
  root.append(loading);

  const b = await batchData.get(id).catch(() => null);
  if (!b) {
    loading.replaceChildren(el('p', { class: 'lead' }, 'Data pengeringan tidak ditemukan.'), el('a', { class: 'btn', href: '#/riwayat' }, 'Ke Riwayat'));
    return () => chart?.destroy();
  }
  if (b.status === 'planned') { location.hash = `#/rencana/${b.id}`; return; }

  const start = Date.parse(b.started_at);
  const end = b.ended_at ? Date.parse(b.ended_at) : Date.now();
  const hours = (end - start) / 3600e3;
  const bucket = bucketMinutes(hours);
  let rows = [];
  try {
    const h = await tb.history(['temperature', 'humidity', 'weight', 'fan', 'tec'], start, end, { interval: bucket * 60e3, agg: 'AVG', limit: 10000 });
    const byTs = new Map();
    for (const [k, arr] of Object.entries(h ?? {})) {
      for (const p of arr ?? []) {
        if (p.value == null) continue;
        const o = byTs.get(p.ts) ?? {};
        o[k] = k === 'weight' ? toKg(p.value) : Number(p.value);
        byTs.set(p.ts, o);
      }
    }
    rows = [...byTs.entries()].sort((x, y) => x[0] - y[0]).map(([ts, v]) => ({
      ts: new Date(ts).toISOString(), t: v.temperature ?? null, rh: v.humidity ?? null, w: v.weight ?? null, fan_ratio: v.fan ?? null, tec_ratio: v.tec ?? null,
    }));
  } catch (e) {
    toast('Gagal memuat data: ' + e.message);
  }

  // ---------- ringkasan ----------
  const ws = rows.filter((r) => r.w != null);
  const wEnd = ws.length ? ws.at(-1).w : null;
  const kaEnd = wEnd != null ? moistureNow(+b.w0, +b.ka_awal, wEnd) : null;
  const stage = stageOf(kaEnd, +b.ka_target);
  const [tone, label] = b.status === 'running' ? ['accent', 'Sedang dikeringkan']
    : b.reached_at ? ['good', 'Kering'] : b.status === 'cancelled' ? ['neutral', 'Dibatalkan'] : ['warn', 'Selesai sebelum target'];
  const fact = (k, v, s) => el('div', { class: 'fact' }, el('p', { class: 'k' }, k), el('p', { class: 'v' }, v), s ? el('p', { class: 's' }, s) : null);
  const summary = el('section', { class: 'card main-card' },
    el('div', { class: 'mc-head' },
      el('div', { class: 'fish', 'data-stage': stage?.code ?? 'wet' }, icon('fish')),
      el('div', { class: 'grow' }, el('p', { class: 'hero-name' }, b.product_name),
        el('p', { class: 'meta' }, `${fmtDayClock(start)} → ${b.ended_at ? fmtDayClock(end) : 'sekarang'}`)),
      el('span', { class: 'badge', 'data-tone': tone }, label)),
    el('div', { class: 'facts' },
      fact('Lama', fmtDuration(hours), null),
      fact('Kadar air akhir', kaEnd != null ? `±${fmtPct(Math.round(kaEnd))}` : '—', `target ${fmtPct(+b.ka_target)}`),
      fact('Berat', wEnd != null ? fmtKg(wEnd) : '—', `awal ${fmtKg(+b.w0)}`),
      fact('Susut', wEnd != null ? `${fmtNum((1 - wEnd / b.w0) * 100, 0)}%` : '—', `target ${fmtKg(+b.w_target)}`)));

  // ---------- satu grafik, pilih yang ditampilkan ----------
  const KINDS = {
    w: { label: 'Berat', color: COLORS.w, unit: 'kg', digits: 3, target: +b.w_target, note: 'garis putus-putus = berat target' },
    t: { label: 'Suhu', color: COLORS.t, unit: '°C', digits: 1, note: 'suhu ruang pengering' },
    rh: { label: 'Kelembapan', color: COLORS.rh, unit: '%', digits: 0, note: 'kelembapan ruang pengering' },
  };
  const seg = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Pilih grafik' });
  for (const [k, v] of Object.entries(KINDS)) seg.append(el('label', {}, el('input', { type: 'radio', name: 'kind', value: k, checked: k === 'w' }), v.label));
  const note = el('p', { class: 'meta' });
  const box = el('div', { class: 'chart-box' }, el('canvas', { 'aria-label': 'Grafik pengeringan' }));
  const chartCard = el('section', { class: 'card' }, seg, box, note);
  function draw(kind) {
    const k = KINDS[kind];
    chart?.destroy();
    box.replaceChildren(el('canvas', { 'aria-label': `Grafik ${k.label.toLowerCase()}` }));
    chart = timeChart(box.querySelector('canvas'), { color: k.color, unit: k.unit, digits: k.digits });
    setSeries(chart, rows, kind, k.target ?? null);
    const x0 = Date.parse(rows[0].ts), x1 = Date.parse(rows.at(-1).ts);
    if (x1 > x0) setRange(chart, x0, x1);
    note.textContent = `${k.note} · rata-rata per ${bucket} menit`;
  }
  seg.addEventListener('change', (e) => draw(e.target.value));

  // ---------- lainnya ----------
  const noteText = el('p', { class: b.note ? 'lead' : 'meta' }, b.note || 'Belum ada catatan.');
  const tableWrap = el('div', { class: 'table-wrap', hidden: true });
  const more = el('details', { class: 'card' },
    el('summary', { class: 'card-head' }, el('span', { class: 'ico', 'data-tone': 'neutral' }, icon('dots')), el('h2', {}, 'Lainnya'), icon('chevron')),
    el('div', { class: 'stack-tight' }, el('p', { class: 'k' }, 'Catatan'), noteText),
    el('div', { class: 'row start' },
      el('button', { class: 'btn small', type: 'button', onclick: editNote }, icon('edit'), 'Ubah catatan'),
      el('button', { class: 'btn small', type: 'button', onclick: () => downloadCsv(`biocure-${b.id}.csv`, rows), disabled: !rows.length }, icon('download'), 'Unduh CSV'),
      el('button', { class: 'btn small', type: 'button', onclick: toggleTable, disabled: !rows.length }, icon('table'), 'Tabel data')),
    tableWrap,
    b.status === 'running' ? null
      : el('button', { class: 'btn small danger', type: 'button', onclick: remove }, icon('trash'), 'Hapus dari riwayat'));

  loading.remove();
  root.append(summary, rows.length ? chartCard : el('section', { class: 'card' }, el('p', { class: 'meta' }, 'Belum ada data sensor untuk pengeringan ini.')), more);
  if (rows.length) draw('w');

  async function editNote() {
    const v = await formDialog('Catatan', [{ name: 'note', label: 'Catatan', type: 'textarea', value: b.note ?? '' }]);
    if (!v) return;
    const text = v.note.trim() || null;
    try { await batchData.setNote(b.id, text); } catch (e) { toast('Gagal: ' + e.message); return; }
    b.note = text;
    noteText.className = text ? 'lead' : 'meta';
    noteText.textContent = text || 'Belum ada catatan.';
    toast('Catatan disimpan');
  }
  function toggleTable() {
    if (!tableWrap.firstChild) tableWrap.append(buildTable(rows));
    tableWrap.hidden = !tableWrap.hidden;
  }
  async function remove() {
    if (!(await confirmDialog(`Hapus pengeringan ${b.product_name} (${fmtDayClock(start)}) dari riwayat? Data grafik di ThingsBoard tetap ada.`, 'Hapus'))) return;
    try { await batchData.remove(b.id); } catch (e) { toast('Gagal: ' + e.message); return; }
    await refreshMeta();
    toast('Dihapus dari riwayat');
    location.hash = '#/riwayat';
  }

  return () => chart?.destroy();
}

function buildTable(rows) {
  const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  return el('table', {},
    el('thead', {}, el('tr', {}, ['Waktu (WIB)', 'Berat kg', 'Suhu °C', 'RH %', 'Kipas', 'Pemanas'].map((h) => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, rows.map((r) => el('tr', {},
      el('td', {}, fmtDayClock(Date.parse(r.ts))),
      el('td', {}, fmtNum(r.w, 3)), el('td', {}, fmtNum(r.t)), el('td', {}, fmtNum(r.rh, 0)), el('td', {}, pct(r.fan_ratio)), el('td', {}, pct(r.tec_ratio))))));
}
