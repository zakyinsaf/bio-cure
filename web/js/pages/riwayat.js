// web/js/pages/riwayat.js — riwayat batch + grafik. Data contoh ditandai jelas.
import { el } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, store } from '../store.js';
import { sampleBatches } from '../sample-data.js';
import { lineChart } from '../chart.js';
import { emptyState } from '../components.js';
import { fmtClock, fmtDate, fmtDuration, fmtFullDate, fmtKg, fmtNum } from '../format.js';

export const title = 'Riwayat';
export const eyebrow = 'Batch & grafik';

const SAMPLES = sampleBatches().map((b) => ({
  ...b,
  startedAt: Date.parse(b.startedAt),
  endedAt: b.endedAt ? Date.parse(b.endedAt) : null,
  reachedAt: b.reachedAt ? Date.parse(b.reachedAt) : null,
}));

const METRICS = {
  w: { label: 'Berat', key: 'w', color: 'var(--accent)', unit: 'kg', digits: 2 },
  t: { label: 'Suhu', key: 't', color: 'var(--heat)', unit: '°C', digits: 1 },
  rh: { label: 'Kelembapan', key: 'rh', color: 'var(--info)', unit: '%', digits: 0 },
};

export function render(root) {
  let selected = null;
  let metric = 'w';
  let listKey = '';
  let detailKey = '';
  let chartKey = '';

  const intro = el('p', { class: 'page-intro' },
    'Riwayat sesi pengeringan dan grafik sensor. ',
    el('strong', {}, 'Data bertanda “contoh” adalah data demo'),
    ' untuk menilai tampilan sebelum penyimpanan Supabase disambungkan. Sesi yang sedang berjalan memakai data live dari alat.');

  const list = el('div', { class: 'history-list' });
  const listCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('h2', {}, 'Daftar batch'),
      el('span', { class: 'pill plain' }, icon('list'), 'Contoh + live')),
    list);

  const detail = el('div', { class: 'card' });
  const layout = el('div', { class: 'history-layout' }, listCard, detail);
  root.append(intro, layout);

  function liveEntry(v) {
    if (!v.batch) return null;
    const target = Number(v.batch.targetWeight) || (v.batch.w0 * (1 - v.batch.kaAwal / 100)) / (1 - v.batch.kaTarget / 100);
    return {
      id: 'live',
      live: true,
      product: v.batch.product,
      status: v.targetReached ? 'done' : 'active',
      w0: v.batch.w0,
      target,
      kaAwal: v.batch.kaAwal,
      kaTarget: v.batch.kaTarget,
      startedAt: v.batch.startedAt,
      endedAt: null,
      reachedAt: v.batch.reachedAt,
      note: 'Sesi berjalan · data live dari alat',
    };
  }

  function entryFor(v) {
    if (selected === 'live') return liveEntry(v);
    return SAMPLES.find((b) => b.id === selected) ?? null;
  }

  function rowsFor(entry, v) {
    if (!entry) return [];
    if (!entry.live) return entry.series;
    return store.history
      .filter((h) => h.ts >= entry.startedAt)
      .map((h) => ({ ts: new Date(h.ts).toISOString(), w: h.w, t: h.t, rh: h.rh }));
  }

  function renderList(v) {
    const live = liveEntry(v);
    const key = `${selected}|${live?.id ?? ''}|${live?.status ?? ''}`;
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren();

    if (live) {
      list.append(rowFor(live, v));
    }
    for (const b of SAMPLES) list.append(rowFor(b, v));

    if (!selected) {
      selected = live ? 'live' : SAMPLES[0]?.id ?? null;
    }
  }

  function rowFor(entry, v) {
    const isLive = entry.live;
    const tone = isLive ? 'accent' : entry.status === 'done' ? 'good' : entry.status === 'cancelled' ? 'danger' : 'accent';
    const status = isLive ? (v.targetReached ? 'target tercapai' : 'berjalan') : entry.status === 'done' ? 'selesai' : 'dihentikan';
    const weightText = isLive ? `berat ${fmtKg(v.weight, 2)}` : fmtKg(entry.target, 2);
    return el('button', {
      class: 'history-row', type: 'button',
      'aria-current': String(entry.id === selected),
      onclick: () => { selected = entry.id; detailKey = ''; refresh(); },
    },
      el('div', { class: 'ico', 'data-tone': tone }, icon(isLive ? 'play' : 'fish')),
      el('div', { class: 'body' },
        el('div', { class: 'title' }, entry.product),
        el('div', { class: 'sub' }, `${fmtDate(entry.startedAt)} · ${status} · ${weightText}`)),
      icon('chevron'));
  }

  function buildDetail(entry, v) {
    const live = entry.live;
    const titleEl = el('div', { class: 'detail-title' }, entry.product);
    const subEl = el('div', { class: 'detail-sub' });
    const pill = el('span', { class: 'pill', 'data-tone': live ? 'accent' : 'good' });
    const badge = live ? null : el('span', { class: 'pill plain' }, icon('flask'), 'Data contoh');
    const head = el('div', { class: 'detail-head' },
      el('div', { class: 'grow' }, titleEl, subEl),
      el('div', { class: 'row wrap' }, badge, pill));

    const f0 = el('div', { class: 'v' }, '—');
    const f1 = el('div', { class: 'v' }, '—');
    const f2 = el('div', { class: 'v' }, '—');
    const f3 = el('div', { class: 'v' }, '—');
    const facts = el('div', { class: 'detail-facts' },
      fact('Berat awal', f0), fact('Target kering', f1), fact('Kadar air', f2), fact('Durasi', f3));

    const chartBox = el('div', { class: 'chart-box' });
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Pilih data grafik' });
    const metricButtons = {};
    for (const [key, m] of Object.entries(METRICS)) {
      const btn = el('button', {
        type: 'button', 'aria-pressed': String(key === metric),
        onclick: () => {
          metric = key;
          chartKey = '';
          for (const [k, b] of Object.entries(metricButtons)) b.setAttribute('aria-pressed', String(k === metric));
          updateChart(entry, v);
        },
      }, m.label);
      metricButtons[key] = btn;
      seg.append(btn);
    }
    const chartCard = el('div', { class: 'chart-card' },
      el('div', { class: 'chart-toolbar' },
        el('div', {},
          el('div', { class: 'section-title', style: 'font-size:15px' }, 'Grafik sensor'),
          el('div', { class: 'batch-sub' }, 'Suhu, kelembapan, dan berat sepanjang batch')),
        seg),
      chartBox);

    const note = el('div', { class: 'wifi-help' }, entry.note ?? '');
    const node = el('div', { class: 'stack' }, head, facts, chartCard, note);
    detail.replaceChildren(node);
    detailKey = String(entry.id);

    return { titleEl, subEl, pill, f0, f1, f2, f3, chartBox, metricButtons, entryId: entry.id };
  }

  function fact(label, valueEl) {
    return el('div', { class: 'detail-fact' }, el('div', { class: 'k' }, label), valueEl);
  }

  let refs = null;

  function updateChart(entry, v) {
    const rows = rowsFor(entry, v);
    const m = METRICS[metric];
    const key = `${entry.id}|${metric}|${rows.length}|${rows.at(-1)?.ts ?? ''}|${entry.target}`;
    if (key === chartKey) return;
    chartKey = key;
    refs?.chartBox.replaceChildren(lineChart(rows, {
      key: m.key, color: m.color, unit: m.unit, digits: m.digits,
      target: metric === 'w' ? entry.target : null,
      label: m.label, height: 230,
    }));
  }

  function refresh() {
    const v = deviceView();
    renderList(v);

    const entry = entryFor(v);
    if (!entry) {
      detail.replaceChildren(emptyState('history', 'Belum ada batch dipilih',
        'Isi rak lewat panel lab atau pilih salah satu batch contoh di samping.'));
      detailKey = '';
      refs = null;
      return;
    }

    if (!refs || refs.entryId !== entry.id || detailKey !== String(entry.id)) {
      refs = buildDetail(entry, v);
    }

    const live = entry.live;
    const weight = live ? v.weight : entry.target;
    const duration = live
      ? Math.max(0, Date.now() - entry.startedAt) / 3600e3
      : Math.max(0, (entry.endedAt ?? Date.now()) - entry.startedAt) / 3600e3;
    const status = live ? (v.targetReached ? 'Target tercapai' : 'Sedang berjalan') : entry.status === 'done' ? 'Selesai' : 'Dihentikan';

    refs.subEl.textContent = `${fmtFullDate(entry.startedAt)}${live ? ' · live' : ` · selesai ${fmtClock(entry.endedAt)}`}`;
    refs.pill.dataset.tone = live ? (v.targetReached ? 'good' : 'accent') : entry.status === 'done' ? 'good' : 'danger';
    refs.pill.replaceChildren(icon(live ? 'play' : entry.status === 'done' ? 'checkCircle' : 'x'), status);

    refs.f0.textContent = fmtKg(entry.w0, 2);
    refs.f1.textContent = fmtKg(entry.target, 2);
    refs.f2.textContent = `${fmtNum(entry.kaAwal, 0)}% → ${fmtNum(entry.kaTarget, 0)}%`;
    refs.f3.textContent = fmtDuration(duration);
    refs.f3.title = live ? `Berat sekarang ${fmtKg(weight, 2)}` : `Berat akhir ${fmtKg(weight, 2)}`;

    for (const [k, b] of Object.entries(refs.metricButtons)) b.setAttribute('aria-pressed', String(k === metric));
    updateChart(entry, v);
  }

  refresh();
  const off = onChange(refresh);
  return () => off();
}
