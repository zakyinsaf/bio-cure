// app/js/pages/beranda.js — Beranda: satu layar untuk satu pertanyaan, "bagaimana ikan saya?"
import { store, onChange, refreshMeta } from '../store.js';
import { batches as batchData } from '../data.js';
import { el, toast, actionSheet } from '../ui.js';
import { icon, art } from '../icons.js';
import { assessBatch, median } from '../drying.js';
import { fmtKg, fmtPct, fmtDuration, fmtDayClock, fmtAgo, fmtNum } from '../format.js';
import { STATUS_META, tecReasonText } from '../reasons.js';
import { stageOf, conditionText, tempLevel, rhLevel, thresholdsOf } from '../condition.js';

export function renderHome(root) {
  const bannerText = el('span');
  const banner = el('div', { class: 'banner', role: 'alert', hidden: true }, icon('wifiOff'), bannerText);
  const setup = setupCard();
  const mainSlot = el('div', { class: 'view' });
  const cond = conditionsRow();
  const next = nextRow();
  const updated = el('p', { class: 'updated' });
  root.append(banner, setup.node, mainSlot, el('p', { class: 'group-label' }, 'Kondisi ruang pengering'), cond.node, next.node, updated);

  let main = null;
  function update(s) {
    const th = thresholdsOf(s.device);
    const last = s.live.at(-1);
    const seen = Math.max(s.device?.lastSeen ?? 0, s.latest?.ts ?? 0, last ? Date.parse(last.ts) : 0) || null;

    // peringatan: koneksi aplikasi atau alat
    const offline = s.device && !s.device.online;
    banner.hidden = !s.apiError && !offline;
    banner.className = s.apiError ? 'banner warn' : 'banner';
    bannerText.textContent = s.apiError
      ?? (seen ? `Alat tidak tersambung sejak ${fmtDayClock(seen)}. Data di bawah mungkin sudah lama.` : 'Alat belum pernah tersambung. Nyalakan alat dan pastikan WiFi-nya aktif.');

    setup.update(s);

    const key = s.batch ? `run-${s.batch.id}` : 'idle';
    if (main?.key !== key) {
      main = s.batch ? runningCard() : idleCard();
      main.key = key;
      mainSlot.replaceChildren(main.node);
    }
    main.update(s, th, last);
    cond.update(s.device, th, last);
    next.update(s.queue, s.batch);
    updated.textContent = seen ? `Diperbarui ${fmtAgo(seen)}` : '';
  }

  update(store);
  const off = onChange(update);
  const tick = setInterval(() => update(store), 5000);
  return () => { off(); clearInterval(tick); };
}

// ---------------------------------------------------------------------------------------------
// Persiapan pertama: tiga langkah yang perlu selesai sebelum alat dipakai
function setupCard() {
  const list = el('ol', { class: 'check-list' });
  const count = el('span', { class: 'badge', 'data-tone': 'accent' });
  const node = el('section', { class: 'card', hidden: true },
    el('div', { class: 'card-head' }, el('span', { class: 'ico' }, icon('list')), el('h2', {}, 'Persiapan pertama'), count),
    list);
  let shown = null;

  function update(s) {
    const steps = [
      { done: Boolean(s.device?.lastSeen || s.device?.online), title: 'Sambungkan alat',
        sub: 'Nyalakan alat. Tanda "Online" muncul di kanan atas.' },
      { done: s.device?.client?.scaleCalibrated === true, title: 'Kalibrasi timbangan',
        sub: 'Supaya berat ikan terbaca benar. Cukup sekali.', href: '#/kalibrasi', action: 'Mulai' },
      { done: s.batches.some((b) => b.started_at), title: 'Keringkan ikan pertama',
        sub: 'Aplikasi memandu langkah demi langkah.', href: '#/mulai', action: 'Mulai' },
    ];
    const allDone = steps.every((x) => x.done);
    node.hidden = !s.device || allDone;
    const key = steps.map((x) => x.done).join();
    if (key === shown) return;
    shown = key;
    count.textContent = `${steps.filter((x) => x.done).length} dari 3`;
    // tombol hanya untuk langkah pertama yang belum selesai, supaya jelas apa yang dikerjakan berikutnya
    const firstTodo = steps.findIndex((x) => !x.done);
    list.replaceChildren(...steps.map((x, i) => el('li', { class: `check-item${x.done ? ' done' : ''}` },
      el('span', { class: 'mark' }, x.done ? icon('check') : String(i + 1)),
      el('div', { class: 'body' }, el('p', { class: 'title' }, x.title), x.done ? null : el('p', { class: 'sub' }, x.sub)),
      i === firstTodo && x.href ? el('a', { class: 'btn small primary', href: x.href }, x.action) : null)));
  }
  return { node, update };
}

// ---------------------------------------------------------------------------------------------
// Lingkaran progres pengeringan
function progressRing() {
  const NS = 'http://www.w3.org/2000/svg';
  const R = 84, C = 2 * Math.PI * R;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 196 196');
  svg.setAttribute('aria-hidden', 'true');
  const circle = (cls) => {
    const c = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ cx: 98, cy: 98, r: R, fill: 'none', 'stroke-width': 16, 'stroke-linecap': 'round', class: cls })) c.setAttribute(k, v);
    return c;
  };
  const bar = circle('bar');
  bar.setAttribute('stroke-dasharray', C);
  bar.setAttribute('stroke-dashoffset', C);
  svg.append(circle('track'), bar);
  const pct = el('p', { class: 'pct' });
  const lbl = el('p', { class: 'lbl' });
  const node = el('div', { class: 'ring', role: 'img' }, svg, el('div', { class: 'center' }, pct, lbl));
  return {
    node,
    set(p, big, small, label) {
      bar.setAttribute('stroke-dashoffset', C * (1 - Math.max(0, Math.min(1, p))));
      pct.textContent = big;
      lbl.textContent = small;
      node.setAttribute('aria-label', label);
    },
  };
}

// Kartu utama saat ikan sedang dikeringkan
function runningCard() {
  const fish = el('div', { class: 'fish' }, icon('fish'));
  const name = el('p', { class: 'hero-name' });
  const since = el('p', { class: 'meta' });
  const ring = progressRing();
  const pillIcon = el('span'), pillText = el('span');
  const pill = el('span', { class: 'pill' }, pillIcon, pillText);
  const title = el('h2', { class: 'hero-title' });
  const lead = el('p', { class: 'lead' });
  const etaText = el('span');
  const eta = el('p', { class: 'eta-line' }, icon('clock'), etaText);
  const ka = fact('Kadar air'), w = fact('Berat ikan');
  const tipText = el('span');
  const tipLink = el('a', { href: '#/kalibrasi', hidden: true }, ' Kalibrasi sekarang');
  const tip = el('div', { class: 'tip', hidden: true }, icon('bulb'), el('span', {}, tipText, tipLink));
  const detailBtn = el('a', { class: 'btn' }, icon('history'), 'Lihat grafik');
  const endBtn = el('button', { class: 'btn', type: 'button' });
  const node = el('section', { class: 'card main-card', 'aria-label': 'Kondisi ikan' },
    el('div', { class: 'mc-head' }, fish, el('div', { class: 'grow' }, name, since)),
    ring.node, pill,
    el('div', { class: 'stack-tight' }, title, lead),
    eta,
    el('div', { class: 'facts' }, ka.node, w.node),
    tip,
    el('div', { class: 'row center wrap' }, detailBtn, endBtn));
  endBtn.addEventListener('click', () => endBatch(store.batch));

  let reachedSaved = false;
  function update(s, th, last) {
    const b = s.batch;
    const rows = s.live.filter((r) => r.batch_id === b.id && r.w != null);
    // berat sudah ≤ target → catat waktunya sekali (ESP32 juga mengirim targetReached untuk alarm)
    const w5 = rows.slice(-5).map((r) => r.w);
    if (!b.reached_at && !reachedSaved && w5.length === 5 && median(w5) <= +b.w_target) {
      reachedSaved = true;
      b.reached_at = rows.at(-1).ts;
      batchData.markReached(b.id, Date.parse(rows.at(-1).ts)).catch(() => { reachedSaved = false; });
    }
    const a = assessBatch({ w0: +b.w0, wTarget: +b.w_target, kaAwal: +b.ka_awal, reachedAt: b.reached_at },
      rows.map((r) => ({ ...r, ts: Date.parse(r.ts) })), th);
    const meta = STATUS_META[a.status];
    const text = conditionText(a, b, last, th);
    const noWeight = !rows.length;
    const kaNow = a.kaNow ?? +b.ka_awal;
    const stage = stageOf(kaNow, +b.ka_target);
    const done = a.status === 'done';
    const pct = Math.round(a.progress * 100);

    node.dataset.tone = noWeight ? 'neutral' : meta.tone;
    fish.dataset.stage = stage?.code ?? 'wet';
    name.textContent = b.product_name;
    since.textContent = `Sudah dikeringkan ${fmtDuration((Date.now() - Date.parse(b.started_at)) / 3600e3)}`;
    detailBtn.setAttribute('href', `#/riwayat/${b.id}`);

    if (noWeight) {
      ring.set(0, '—', 'menunggu berat', 'Berat ikan belum terbaca');
      pillIcon.replaceChildren(icon('dots'));
      pillText.textContent = 'Menunggu data';
      title.textContent = 'Menunggu data berat ikan';
      lead.textContent = 'Kemajuan pengeringan dihitung dari berat ikan yang dikirim timbangan.';
    } else {
      ring.set(done ? 1 : a.progress, done ? '100%' : `${pct}%`, done ? 'sudah kering' : 'menuju kering',
        `Pengeringan ${done ? 'selesai' : `${pct} persen`}`);
      pillIcon.replaceChildren(icon(meta.icon));
      pillText.textContent = meta.label;
      title.textContent = text.title;
      lead.textContent = text.body;
    }

    if (done) {
      etaText.textContent = b.reached_at ? `Kering sejak ${fmtDayClock(Date.parse(b.reached_at))}` : 'Target kering tercapai';
    } else if (a.status === 'drying' && a.etaH != null) {
      etaText.textContent = `Perkiraan kering ±${fmtDuration(a.etaH)} lagi`;
    } else {
      etaText.textContent = noWeight ? 'Perkiraan kering belum ada' : 'Perkiraan muncul saat ikan mengering';
    }

    ka.set(noWeight ? '—' : fmtPct(Math.round(kaNow)), `${noWeight ? 'awal ' + fmtPct(+b.ka_awal) : stage?.label ?? ''} · target ${fmtPct(+b.ka_target)}`);
    w.set(a.wNow != null ? fmtKg(a.wNow) : '—', `awal ${fmtKg(+b.w0)} · target ${fmtKg(+b.w_target)}`);

    const tipMsg = noWeight
      ? (s.device?.client?.scaleCalibrated === false ? 'Timbangan belum dikalibrasi.' : 'Pastikan alat online dan timbangan sudah dikalibrasi.')
      : text.tip;
    tip.hidden = !tipMsg;
    tipText.textContent = tipMsg ?? '';
    tipLink.hidden = !(noWeight && s.device?.client?.scaleCalibrated === false);

    endBtn.className = done ? 'btn primary' : 'btn ghost';
    endBtn.replaceChildren(icon(done ? 'checkCircle' : 'flag'), done ? 'Angkat ikan & selesai' : 'Akhiri');
  }
  return { node, update };
}

function fact(label) {
  const v = el('p', { class: 'v' }), s = el('p', { class: 's' });
  return { node: el('div', { class: 'fact' }, el('p', { class: 'k' }, label), v, s), set(a, b) { v.textContent = a; s.textContent = b; } };
}

// Kartu utama saat alat kosong
function idleCard() {
  const title = el('h2', { class: 'hero-title' });
  const lead = el('p', { class: 'lead' });
  const startBtn = el('a', { class: 'btn primary block' });
  const node = el('section', { class: 'card main-card' },
    art('rack'), el('div', { class: 'stack-tight' }, title, lead), startBtn,
    el('a', { class: 'btn ghost', href: '#/rencana' }, icon('list'), 'Rencanakan untuk nanti'));
  return {
    node,
    update(s) {
      const n = s.queue[0];
      if (s.device?.client?.scaleCalibrated === false) {
        title.textContent = 'Kalibrasi timbangan dulu';
        lead.textContent = 'Sebelum mengeringkan ikan pertama, kalibrasi timbangan sekali supaya berat ikan terbaca benar. Butuh ±3 menit.';
        startBtn.setAttribute('href', '#/kalibrasi');
        startBtn.replaceChildren(icon('scale'), 'Kalibrasi timbangan');
        return;
      }
      title.textContent = n ? `Siap mengeringkan ${n.product_name}` : 'Alat siap dipakai';
      lead.textContent = 'Cukup 3 langkah: kosongkan rak, masukkan ikan, lalu mulai. Aplikasi akan memandu.';
      startBtn.setAttribute('href', n ? `#/mulai/${n.id}` : '#/mulai');
      startBtn.replaceChildren(icon('play'), 'Mulai pengeringan');
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Tiga kotak kondisi ruang: suhu, kelembapan, kipas
function conditionsRow() {
  const box = (label, iconName) => {
    const v = el('p', { class: 'v' }), s = el('p', { class: 's' });
    const node = el('div', { class: 'cond' }, icon(iconName), el('p', { class: 'k' }, label), v, s);
    return { node, v, s };
  };
  const t = box('Suhu', 'thermo'), rh = box('Kelembapan', 'drop'), fan = box('Kipas', 'fan'), tec = box('Pemanas', 'flame');
  const node = el('div', { class: 'cond-row' }, t.node, rh.node, fan.node, tec.node);
  return {
    node,
    update(device, th, last) {
      const tl = tempLevel(last?.t, th), rl = rhLevel(last?.rh, th);
      t.v.textContent = last?.t != null ? `${fmtNum(last.t, 0)}°C` : '—';
      t.s.textContent = tl?.label.split(',')[0] ?? 'belum ada';
      t.node.dataset.tone = tl?.tone ?? 'neutral';
      rh.v.textContent = last?.rh != null ? `${fmtNum(last.rh, 0)}%` : '—';
      rh.s.textContent = rl?.label.split(',')[0] ?? 'belum ada';
      rh.node.dataset.tone = rl?.tone ?? 'neutral';
      const on = last?.fan;
      const manual = String(device?.shared?.controlMode ?? 'AUTO').toUpperCase() === 'MANUAL';
      fan.v.textContent = on == null ? '—' : on ? 'Nyala' : 'Mati';
      fan.s.textContent = manual ? 'manual' : 'otomatis';
      fan.node.dataset.tone = on ? 'good' : 'neutral';
      fan.node.classList.toggle('spin', Boolean(on));
      const heat = last?.tec;
      const tecManual = String(device?.shared?.tecMode ?? 'AUTO').toUpperCase() === 'MANUAL';
      tec.v.textContent = heat == null ? '—' : heat ? `${fmtNum(last.tec_pwm ?? 0, 0)}%` : 'Mati';
      tec.s.textContent = tecManual ? 'manual' : 'otomatis';
      tec.node.dataset.tone = heat ? 'serious' : 'neutral';
      tec.node.title = last?.tec_why ? tecReasonText(last.tec_why, { ...th, ...(device?.shared ?? {}) }) : '';
    },
  };
}

// Baris antrean berikutnya (hanya saat ada ikan yang dikeringkan)
function nextRow() {
  const sub = el('p', { class: 'sub' });
  const title = el('p', { class: 'title' });
  const row = el('a', { class: 'menu-row', href: '#/antrean' }, el('span', { class: 'ico' }, icon('list')),
    el('div', { class: 'body' }, title, sub), icon('chevron'));
  const node = el('section', { class: 'card menu' }, row);
  return {
    node,
    update(queue, batch) {
      // saat alat kosong, antrean pertama sudah menjadi tombol "Mulai" di kartu utama
      const items = batch ? queue : queue.slice(1);
      if (!items.length && !batch) { node.hidden = true; return; }
      node.hidden = false;
      if (!items.length) {
        title.textContent = 'Rencanakan pengeringan berikutnya';
        sub.textContent = 'Tambahkan ikan yang akan dikeringkan setelah ini';
        row.setAttribute('href', '#/rencana');
      } else {
        title.textContent = batch ? `Berikutnya: ${items[0].product_name}` : `Antrean: ${items.length} lagi`;
        sub.textContent = items.length > 1 ? `+${items.length - 1} lagi di antrean` : 'Menunggu di antrean';
        row.setAttribute('href', '#/antrean');
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
async function endBatch(batch) {
  if (!batch) return;
  const status = await actionSheet(`Akhiri pengeringan ${batch.product_name}?`, [
    { value: 'done', label: 'Selesai, ikan sudah diangkat', primary: true },
    { value: 'cancelled', label: 'Batalkan pengeringan', danger: true },
  ]);
  if (!status) return;
  try {
    await batchData.end(batch.id, status);
  } catch (e) {
    toast('Gagal: ' + e.message);
    return;
  }
  toast(status === 'done' ? 'Pengeringan selesai. Data tersimpan di Riwayat.' : 'Pengeringan dibatalkan.');
  await refreshMeta();
}
