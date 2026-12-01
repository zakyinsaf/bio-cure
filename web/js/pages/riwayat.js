// web/js/pages/riwayat.js — riwayat sesi live + grafik. Tanpa data contoh.
import { el } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange } from '../store.js';
import { lineChart } from '../chart.js';
import { emptyState } from '../components.js';
import { fmtClock, fmtDate, fmtDuration, fmtFullDate, fmtKg, fmtNum } from '../format.js';

export const title = 'Riwayat';
export const eyebrow = 'Batch & grafik';

const METRICS = {
  w: { label: 'Berat', key: 'w', color: 'var(--accent)', unit: 'kg', digits: 2 },
  t: { label: 'Suhu', key: 't', color: 'var(--heat)', unit: '°C', digits: 1 },
  rh: { label: 'Kelembapan', key: 'rh', color: 'var(--info)', unit: '%', digits: 0 },
};

export function render(root) {
  let metric = 'w';
  let listKey = '';
  let detailKey = '';
  let chartKey = '';
  let refs = null;

  const intro = el('p', { class: 'page-intro' },
    'Sesi pengeringan yang sedang berjalan tampil langsung dari alat. ',
    el('strong', {}, 'Riwayat tersimpan akan muncul setelah penyimpanan disambungkan'),
    ' — panel ini tidak memakai data contoh.');

  const list = el('div', { class: 'history-list' });
  const listCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('h2', {}, 'Sesi pengeringan'),
      el('span', { class: 'pill plain' }, icon('list'), 'Live')),
    list);

  const detail = el('div', { class: 'card' });
  const layout = el('div', { class: 'history-layout' }, listCard, detail);
  root.append(intro, layout);

  function liveEntry(v) {
    if (!v.online || !v.batch) return null;
    const target = Number(v.batch.targetWeight) || (v.batch.w0 * (1 - v.batch.kaAwal / 100)) / (1 - v.batch.kaTarget / 100);
    return {
      id: 'live',
      key: `live|${v.batch.id}|${v.batch.product}|${v.batch.startedAt}`,
      product: v.batch.product || 'Batch pengeringan',
      status: v.targetReached ? 'done' : 'active',
      w0: v.batch.w0,
      target,
      kaAwal: v.batch.kaAwal,
      kaTarget: v.batch.kaTarget,
      startedAt: v.batch.startedAt,
    };
  }

  function rowsFor(entry, v) {
    return (v.history ?? [])
      .filter((h) => h.ts >= entry.startedAt)
      .map((h) => ({ ts: new Date(h.ts).toISOString(), w: h.w, t: h.t, rh: h.rh }));
  }

  function renderList(v, entry) {
    const key = entry ? entry.key : 'none';
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren();

    if (!entry) {
      list.append(el('div', { class: 'empty-mini' },
        icon('history', 'art'),
        el('div', { class: 'batch-name' }, 'Belum ada sesi'),
        el('div', { class: 'batch-sub' }, 'Sesi muncul saat alat mulai mengeringkan ikan.')));
      return;
    }
    list.append(rowFor(entry, v));
  }

  function rowFor(entry, v) {
    const done = entry.status === 'done';
    return el('div', {
      class: 'history-row', 'aria-current': 'true',
    },
      el('div', { class: 'ico', 'data-tone': done ? 'good' : 'accent' }, icon(done ? 'checkCircle' : 'play')),
      el('div', { class: 'body' },
        el('div', { class: 'title' }, entry.product),
        el('div', { class: 'sub' }, `${fmtDate(entry.startedAt)} · ${done ? 'target tercapai' : 'berjalan'} · berat ${fmtKg(v.weight, 2)}`)),
      icon('dot'));
  }

  function buildDetail(entry, v) {
    const titleEl = el('div', { class: 'detail-title' }, entry.product);
    const subEl = el('div', { class: 'detail-sub' });
    const pill = el('span', { class: 'pill', 'data-tone': 'accent' });
    const head = el('div', { class: 'detail-head' },
      el('div', { class: 'grow' }, titleEl, subEl),
      el('div', { class: 'row wrap' }, pill));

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
          el('div', { class: 'section-title', style: 'font-size:14.5px' }, 'Grafik sensor'),
          el('div', { class: 'batch-sub' }, 'Suhu, kelembapan, dan berat selama batch berjalan')),
        seg),
      chartBox);

    const note = el('div', { class: 'wifi-help' },
      'Data grafik dikumpulkan dari telemetri live alat selama panel ini terbuka.');
    const node = el('div', { class: 'stack' }, head, facts, chartCard, note);
    detail.replaceChildren(node);
    detailKey = entry.key;

    return { titleEl, subEl, pill, f0, f1, f2, f3, chartBox, metricButtons, entryKey: entry.key };
  }

  function fact(label, valueEl) {
    return el('div', { class: 'detail-fact' }, el('div', { class: 'k' }, label), valueEl);
  }

  function updateChart(entry, v) {
    const rows = rowsFor(entry, v);
    const m = METRICS[metric];
    const key = `${entry.key}|${metric}|${rows.length}|${rows.at(-1)?.ts ?? ''}|${entry.target}`;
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
    const entry = liveEntry(v);
    renderList(v, entry);

    if (!entry) {
      detail.replaceChildren(emptyState(
        v.online ? 'history' : 'wifiOff',
        v.online ? 'Belum ada sesi berjalan' : 'Alat tidak terhubung',
        v.online
          ? 'Saat alat mulai mengeringkan ikan, sesi dan grafiknya akan tampil di sini secara langsung.'
          : 'Riwayat live baru tampil setelah alat mengirim data ke broker MQTT.'));
      detailKey = '';
      refs = null;
      return;
    }

    if (!refs || refs.entryKey !== entry.key || detailKey !== entry.key) {
      refs = buildDetail(entry, v);
    }

    const duration = Math.max(0, Date.now() - entry.startedAt) / 3600e3;
    const done = Boolean(v.targetReached);

    refs.subEl.textContent = `${fmtFullDate(entry.startedAt)} · ${done ? 'target tercapai' : 'sedang berjalan'}`;
    refs.pill.dataset.tone = done ? 'good' : 'accent';
    refs.pill.replaceChildren(icon(done ? 'checkCircle' : 'play'), done ? 'Target tercapai' : 'Berjalan');

    refs.f0.textContent = fmtKg(entry.w0, 2);
    refs.f1.textContent = fmtKg(entry.target, 2);
    refs.f2.textContent = `${fmtNum(entry.kaAwal, 0)}% → ${fmtNum(entry.kaTarget, 0)}%`;
    refs.f3.textContent = fmtDuration(duration);

    for (const [k, b] of Object.entries(refs.metricButtons)) b.setAttribute('aria-pressed', String(k === metric));
    updateChart(entry, v);
  }

  refresh();
  const off = onChange(refresh);
  return () => off();
}
