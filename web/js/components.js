// web/js/components.js — potongan UI yang dipakai di beberapa halaman.
import { el } from './ui.js';
import { icon } from './icons.js';
import { fmtAgo, fmtDayClock, fmtDuration, fmtKg, fmtLatency, fmtNum, fmtPct } from './format.js';
import { fanReasonText, store, tecReasonText } from './store.js';
import { batchProgress, estimateEta, moistureNow } from './drying.js';

// ---------- metrik kecil ----------
export function createMetric({ iconName, label, tone = 'accent', value = '—', unit = '', sub = '' }) {
  const v = el('span', {}, value);
  const u = el('small', {}, unit ? ` ${unit}` : '');
  const valueEl = el('div', { class: 'metric-value' }, v, u);
  const subEl = el('div', { class: 'metric-sub' }, sub);
  const node = el('div', { class: 'metric', 'data-tone': tone },
    el('div', { class: 'metric-top' }, icon(iconName), el('span', {}, label)),
    valueEl, subEl);
  return {
    node,
    update({ value: nextValue = '—', unit: nextUnit = '', sub: nextSub = '' } = {}) {
      v.textContent = nextValue;
      u.textContent = nextUnit ? ` ${nextUnit}` : '';
      u.hidden = !nextUnit;
      subEl.textContent = nextSub;
    },
  };
}

// ---------- aktuator kipas / TEC ----------
export function createActuator({ kind, onSet, onPower }) {
  const isTec = kind === 'tec';
  const label = isTec ? 'TEC' : 'Kipas';
  const hint = isTec ? 'Pemanas ruang pengering' : 'Exhaust pembuang lembap';

  const big = el('span', { class: 'big' }, '—');
  const small = el('span', { class: 'small' }, 'Menunggu alat');
  const reason = el('p', { class: 'act-reason' }, 'Menunggu data dari alat…');
  const spinner = el('span', { class: 'spinner' });
  spinner.hidden = true;
  const noteText = el('span', {}, '');
  const feedback = el('div', { class: 'cmd-feedback' }, spinner, noteText);

  const buttons = {};
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': `Mode ${label}` });
  for (const [key, text, iconName] of [['AUTO', 'Auto', 'auto'], ['ON', 'Nyala', 'power'], ['OFF', 'Mati', 'pause']]) {
    const btn = el('button', {
      type: 'button',
      'aria-pressed': 'false',
      title: key === 'AUTO' ? `Kembalikan ${label} ke otomatis` : `${text}kan ${label} sekarang`,
      onclick: () => {
        if (pending || !online) return;
        onSet?.(key === 'AUTO' ? 'AUTO' : 'MANUAL', key === 'ON' ? true : key === 'OFF' ? false : null);
      },
    }, icon(iconName), text);
    buttons[key] = btn;
    seg.append(btn);
  }

  const range = el('input', {
    class: 'range', type: 'range', min: '0', max: '100', step: '5', value: '50',
    'aria-label': 'Daya TEC', title: 'Daya TEC',
  });
  const read = el('span', { class: 'power-read' }, '50%');
  const setFill = (v) => range.style.setProperty('--fill', `${v}%`);
  range.addEventListener('input', () => {
    read.textContent = `${range.value}%`;
    setFill(Number(range.value));
  });
  range.addEventListener('change', () => {
    if (pending || !online) return;
    onPower?.(Number(range.value));
  });
  const powerBlock = el('div', { class: 'stack-tight' },
    el('span', { class: 'k' }, 'Daya pemanas'),
    el('div', { class: 'power-row' }, range, read));

  const node = el('article', {
    class: 'actuator', 'data-kind': kind, 'data-on': 'false', 'data-busy': 'false',
  },
    el('div', { class: 'act-head' },
      el('div', { class: 'act-icon' }, icon(isTec ? 'flame' : 'fan')),
      el('div', { class: 'grow' },
        el('div', { class: 'act-name' }, label),
        el('div', { class: 'act-desc' }, hint))),
    el('div', { class: 'act-state' }, big, small),
    reason,
    el('div', { class: 'act-controls' }, seg, isTec ? powerBlock : null, feedback));

  let pending = false;
  let online = false;

  function paintNote(note) {
    spinner.hidden = !note?.busy;
    noteText.textContent = note?.text ?? '';
    feedback.dataset.tone = note?.tone ?? 'neutral';
  }

  function update(v, note = null) {
    pending = Boolean(note?.busy);
    online = Boolean(v.online);
    const on = isTec ? v.tec : v.fan;
    const mode = isTec ? v.tecMode : v.fanMode;
    const reasonCode = isTec ? v.tecReason : v.fanReason;

    node.dataset.on = String(Boolean(on));
    node.dataset.busy = String(pending);

    big.textContent = on == null ? '—' : on ? 'Nyala' : 'Mati';
    if (isTec) {
      small.textContent = mode === 'MANUAL'
        ? `Manual${on ? ` · PWM ${fmtPct(v.tecPWM)}` : ''}`
        : `Otomatis${on ? ` · PWM ${fmtPct(v.tecPWM)}` : ''}`;
    } else {
      small.textContent = mode === 'MANUAL' ? 'Manual' : 'Otomatis';
    }

    reason.textContent = isTec
      ? tecReasonText(reasonCode, store.config)
      : fanReasonText(reasonCode, store.config);

    const pressed = mode === 'AUTO' ? 'AUTO' : on ? 'ON' : 'OFF';
    for (const [key, btn] of Object.entries(buttons)) {
      btn.setAttribute('aria-pressed', String(key === pressed));
      btn.disabled = !online || pending;
    }

    if (isTec) {
      if (document.activeElement !== range) {
        range.value = String(v.tecPower ?? 50);
        read.textContent = `${range.value}%`;
      }
      setFill(Number(range.value));
      range.disabled = !online || pending;
    }

    if (note) paintNote(note);
    else if (pending) paintNote({ busy: true, tone: 'warn', text: 'Menunggu balasan alat…' });
    else paintNote({
      tone: online ? 'neutral' : 'danger',
      text: online ? 'Status diambil dari balasan alat.' : 'Alat sedang offline.',
    });
  }

  return { node, update };
}

// ---------- kartu batch ----------
export function createBatchCard({ onOpenControl } = {}) {
  const name = el('div', { class: 'batch-name' }, 'Rak kosong');
  const sub = el('div', { class: 'batch-sub' }, 'Belum ada ikan yang dikeringkan');
  const pill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const bar = el('span', {});
  const progress = el('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, bar);
  const pct = el('span', { class: 'mono', style: 'font-size:12px;color:var(--ink-3)' }, '0%');
  const weightV = el('div', { class: 'v' }, '—');
  const waterV = el('div', { class: 'v' }, '—');
  const targetV = el('div', { class: 'v' }, '—');
  const eta = el('span', { class: 'mono', style: 'font-size:12px;color:var(--ink-3)' }, 'ETA —');
  const foot = el('div', { class: 'row between' },
    el('span', { class: 'batch-sub' }, 'Perkiraan dari laju 10 menit terakhir'), eta);

  const active = el('div', { class: 'batch-card' },
    el('div', { class: 'batch-top' },
      el('div', { class: 'batch-icon' }, icon('fish')),
      el('div', { class: 'grow' }, name, sub),
      pill),
    el('div', { class: 'stack-tight' },
      el('div', { class: 'row between' }, el('span', { class: 'k' }, 'Progres pengeringan'), pct),
      progress),
    el('div', { class: 'batch-facts' },
      el('div', { class: 'batch-fact' }, weightV, el('div', { class: 's' }, 'Berat sekarang')),
      el('div', { class: 'batch-fact' }, waterV, el('div', { class: 's' }, 'Kadar air')),
      el('div', { class: 'batch-fact' }, targetV, el('div', { class: 's' }, 'Target kering'))),
    foot);

  const empty = el('div', { class: 'empty-mini' },
    icon('fish', 'art'),
    el('div', { class: 'batch-name' }, 'Rak masih kosong'),
    el('div', { class: 'batch-sub' }, 'Isi rak lewat panel lab di halaman Kontrol untuk mencoba alur pengeringan.'),
    el('button', { class: 'btn small', type: 'button', onclick: onOpenControl }, icon('sliders'), 'Buka Kontrol'));

  const node = el('section', { class: 'card batch-card' },
    el('div', { class: 'card-head' }, el('h2', {}, 'Batch pengeringan')),
    active, empty);

  function update(v) {
    const b = v.batch;
    if (!b) {
      active.hidden = true;
      empty.hidden = false;
      return;
    }
    active.hidden = false;
    empty.hidden = true;

    const target = Number(b.targetWeight) || (b.w0 * (1 - b.kaAwal / 100)) / (1 - b.kaTarget / 100);
    const model = { ...b, targetWeight: target };
    const p = batchProgress(model, v.weight);
    const water = moistureNow(b.w0, b.kaAwal, v.weight);
    const etaH = estimateEta(model, store.history);

    name.textContent = b.product || 'Batch pengeringan';
    sub.textContent = `Mulai ${fmtDayClock(b.startedAt)} · KA ${fmtNum(b.kaAwal, 0)}% → ${fmtNum(b.kaTarget, 0)}%`;
    const done = Boolean(v.targetReached);
    pill.dataset.tone = done ? 'good' : 'accent';
    pill.replaceChildren(icon(done ? 'checkCircle' : 'dot'), done ? 'Target tercapai' : 'Berjalan');

    const percent = Math.round(p * 100);
    bar.style.width = `${percent}%`;
    progress.setAttribute('aria-valuenow', String(percent));
    pct.textContent = `${percent}%`;

    weightV.textContent = fmtKg(v.weight, 2);
    waterV.textContent = water == null ? '—' : fmtPct(water, 1);
    targetV.textContent = fmtKg(target, 2);
    eta.textContent = done ? 'Selesai' : etaH == null ? 'ETA —' : `ETA ${fmtDuration(etaH)}`;
    foot.firstChild.textContent = done
      ? `Target ${fmtKg(target, 2)} sudah tercapai`
      : `Sisa ${fmtKg(Math.max(0, (v.weight ?? 0) - target), 2)} menuju target`;
  }

  return { node, update };
}

// ---------- aktivitas & notifikasi ----------
const EVENT_ICON = {
  target: 'target', sensor: 'thermo', network: 'wifi', system: 'cpu',
  batch: 'fish', command: 'sliders', config: 'settings', clock: 'moon',
};

export function eventVisual(level) {
  return level === 'danger' ? 'danger' : level === 'warn' ? 'warn' : level === 'success' ? 'good' : 'info';
}

export function activityItems(events, limit = 6) {
  const list = el('div', { class: 'activity' });
  if (!events.length) {
    list.append(el('div', { class: 'empty-mini' },
      el('div', { class: 'batch-sub' }, 'Belum ada kejadian. Aktivitas alat akan muncul di sini.')));
    return list;
  }
  for (const e of events.slice(0, limit)) {
    list.append(el('div', { class: 'activity-item' },
      el('div', { class: 'activity-dot', 'data-tone': eventVisual(e.level) }, icon(EVENT_ICON[e.type] ?? 'info')),
      el('div', { class: 'activity-body' },
        el('div', { class: 'activity-title' }, e.title),
        e.body ? el('div', { class: 'activity-sub' }, e.body) : null),
      el('div', { class: 'activity-time', title: fmtDayClock(e.ts) }, fmtAgo(e.ts))));
  }
  return list;
}

export function emptyState(iconName, title, sub) {
  return el('div', { class: 'detail-empty' },
    icon(iconName, 'art'),
    el('div', { class: 'batch-name' }, title),
    el('div', { class: 'batch-sub', style: 'max-width:42ch' }, sub));
}

export { fmtAgo, fmtDayClock, fmtDuration, fmtKg, fmtLatency, fmtNum, fmtPct };
