// web/js/pages/riwayat.js — riwayat batch dari ThingsBoard + grafik.
import { el } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, loadBatchHistory } from '../store.js';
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

const STATUS = {
  running: { label: 'Berjalan', icon: 'play', tone: 'accent' },
  done: { label: 'Selesai', icon: 'checkCircle', tone: 'good' },
  cancelled: { label: 'Dibatalkan', icon: 'alert', tone: 'neutral' },
  planned: { label: 'Antre', icon: 'list', tone: 'neutral' },
};

export function render(root) {
  let metric = 'w';
  let selectedId = null;
  let listKey = '';
  let detailKey = '';
  let chartKey = '';
  let refs = null;
  let loadingKey = null;
  const cache = new Map();

  const intro = el('p', { class: 'page-intro' },
    'Batch disimpan di atribut server ThingsBoard. Sesi yang sedang berjalan tampil langsung; ',
    el('strong', {}, 'grafik batch selesai dimuat dari riwayat telemetri alat'),
    '.');

  const list = el('div', { class: 'history-list' });
  const listCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('h2', {}, 'Sesi pengeringan'),
      el('span', { class: 'pill plain' }, icon('list'), 'ThingsBoard')),
    list);

  const detail = el('div', { class: 'card' });
  const layout = el('div', { class: 'history-layout' }, listCard, detail);
  root.append(intro, layout);

  function entries(v) {
    const list = [...(v.batches ?? [])];
    if (v.batch && !list.some((b) => b.id === v.batch.id)) list.push(v.batch);
    return list
      .filter((b) => b && b.id != null)
      .sort((a, b) => {
        const ar = a.status === 'running' ? 0 : 1;
        const br = b.status === 'running' ? 0 : 1;
        return ar - br || (b.startedAt ?? 0) - (a.startedAt ?? 0);
      });
  }

  function selected(v, list) {
    return list.find((b) => String(b.id) === String(selectedId))
      ?? list.find((b) => b.status === 'running')
      ?? list[0]
      ?? null;
  }

  function rowsFor(entry, v) {
    if (!entry) return [];
    if (entry.status === 'running') {
      const start = entry.startedAt ?? 0;
      return (v.history ?? []).filter((h) => Date.parse(h.ts) >= start);
    }
    return cache.get(String(entry.id)) ?? [];
  }

  function renderList(v, items, active) {
    const key = `${v.id}|${items.map((b) => `${b.id}:${b.status}`).join(',')}|${active?.id ?? ''}`;
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren();

    if (!items.length) {
      list.append(el('div', { class: 'empty-mini' },
        icon('history', 'art'),
        el('div', { class: 'batch-name' }, 'Belum ada sesi'),
        el('div', { class: 'batch-sub' }, v.online
          ? 'Sesi muncul setelah batch dibuat dan dijalankan dari ThingsBoard.'
          : 'Sambungkan alat untuk memuat daftar sesi.')));
      return;
    }

    for (const entry of items) {
      const meta = STATUS[entry.status] ?? STATUS.planned;
      const isActive = String(entry.id) === String(active?.id);
      list.append(el('button', {
        class: 'history-row', type: 'button', 'aria-current': String(isActive),
        onclick: () => { selectedId = entry.id; listKey = ''; detailKey = ''; refresh(); },
      },
        el('div', { class: 'ico', 'data-tone': meta.tone }, icon(meta.icon)),
        el('div', { class: 'body' },
          el('div', { class: 'title' }, entry.product),
          el('div', { class: 'sub' },
            `${entry.startedAt ? fmtDate(entry.startedAt) : 'Belum mulai'} · ${meta.label}`
            + (entry.w0 != null ? ` · awal ${fmtKg(entry.w0, 2)}` : ''))),
        icon('chevron')));
    }
  }

  function fact(label, valueEl) {
    return el('div', { class: 'detail-fact' }, el('div', { class: 'k' }, label), valueEl);
  }

  function buildDetail(v, entry) {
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
          el('div', { class: 'batch-sub' }, entry.status === 'running'
            ? 'Data live selama batch berjalan'
            : 'Data telemetri tersimpan di ThingsBoard')),
        seg),
      chartBox);

    const note = el('div', { class: 'wifi-help' },
      entry.status === 'running'
        ? 'Grafik diperbarui dari telemetri live alat.'
        : 'Grafik batch selesai dimuat dari riwayat telemetri ThingsBoard.');
    const node = el('div', { class: 'stack' }, head, facts, chartCard, note);
    detail.replaceChildren(node);
    detailKey = String(entry.id);

    return { titleEl, subEl, pill, f0, f1, f2, f3, chartBox, metricButtons, entryKey: String(entry.id) };
  }

  function updateChart(entry, v) {
    const rows = rowsFor(entry, v);
    const m = METRICS[metric];
    const key = `${entry.id}|${metric}|${rows.length}|${rows.at(-1)?.ts ?? ''}|${entry.targetWeight}`;
    if (key === chartKey) return;
    chartKey = key;
    refs?.chartBox.replaceChildren(lineChart(rows, {
      key: m.key, color: m.color, unit: m.unit, digits: m.digits,
      target: metric === 'w' ? entry.targetWeight : null,
      label: m.label, height: 230,
    }));
  }

  function maybeLoadHistory(v, entry) {
    if (!entry || entry.status === 'running' || entry.status === 'planned') return;
    const key = String(entry.id);
    if (cache.has(key) || loadingKey === key) return;
    loadingKey = key;
    loadBatchHistory(v.id, entry)
      .then((rows) => { cache.set(key, rows); })
      .catch(() => { cache.set(key, []); })
      .finally(() => { loadingKey = null; detailKey = ''; refresh(); });
  }

  function refresh() {
    const v = deviceView();
    const items = entries(v);
    const entry = selected(v, items);
    if (entry && String(entry.id) !== String(selectedId)) selectedId = entry.id;

    renderList(v, items, entry);
    maybeLoadHistory(v, entry);

    if (!entry) {
      detail.replaceChildren(emptyState(
        v.online ? 'history' : 'wifiOff',
        v.online ? 'Belum ada sesi' : 'Alat tidak terhubung',
        v.online
          ? 'Sesi pengeringan dari ThingsBoard akan tampil di sini.'
          : 'Riwayat dimuat setelah alat terhubung ke ThingsBoard.'));
      detailKey = '';
      refs = null;
      return;
    }

    if (!refs || refs.entryKey !== String(entry.id) || detailKey !== String(entry.id)) {
      refs = buildDetail(v, entry);
    }

    const duration = entry.startedAt ? Math.max(0, (entry.endedAt ?? Date.now()) - entry.startedAt) / 3600e3 : null;
    const meta = STATUS[entry.status] ?? STATUS.planned;
    const done = entry.status === 'done' || (entry.status === 'running' && v.targetReached);

    refs.subEl.textContent = entry.startedAt
      ? `${fmtFullDate(entry.startedAt)} · ${done ? 'target tercapai' : meta.label.toLowerCase()}`
      : 'Batch belum dimulai';
    refs.pill.dataset.tone = entry.status === 'running' && !done ? 'accent' : meta.tone;
    refs.pill.replaceChildren(icon(done ? 'checkCircle' : meta.icon), done ? 'Target tercapai' : meta.label);

    refs.f0.textContent = entry.w0 != null ? fmtKg(entry.w0, 2) : '—';
    refs.f1.textContent = entry.targetWeight != null ? fmtKg(entry.targetWeight, 2) : '—';
    refs.f2.textContent = entry.kaAwal != null && entry.kaTarget != null
      ? `${fmtNum(entry.kaAwal, 0)}% → ${fmtNum(entry.kaTarget, 0)}%` : '—';
    refs.f3.textContent = duration == null ? '—' : fmtDuration(duration);

    for (const [k, b] of Object.entries(refs.metricButtons)) b.setAttribute('aria-pressed', String(k === metric));
    updateChart(entry, v);
  }

  refresh();
  const off = onChange(refresh);
  const tick = setInterval(() => { chartKey = ''; refresh(); }, 30000);
  return () => { off(); clearInterval(tick); };
}
