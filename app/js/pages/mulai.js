// app/js/pages/mulai.js — panduan "Mulai pengeringan", satu langkah per layar:
//   1. Pilih ikan  →  2. Kosongkan rak (nol-kan timbangan)  →  3. Masukkan ikan (timbang)  →  4. Mulai
// Dari antrean (#/mulai/:id) langkah 1 dilewati karena ikannya sudah dipilih.
import { tb } from '../tb.js';
import { batches as batchData, targetWeight } from '../data.js';
import { store, onChange, refreshMeta } from '../store.js';
import { el, toast } from '../ui.js';
import { icon } from '../icons.js';
import { median } from '../drying.js';
import { fmtKg, fmtNum, fmtPct, parseNum } from '../format.js';
import { productDialog, isEstimate } from './jenis-ikan.js';

const STABLE_N = 4;            // 4 bacaan terakhir (±40 detik; alat mengirim tiap 10 detik)
const STABLE_KG = 0.010;       // selisih maks–min ≤ 10 g
const MIN_KG = 0.05;

export async function renderStart(root, { id }) {
  const ctrl = new AbortController();
  let planned = null;
  if (id) {
    planned = store.queue.find((b) => b.id === Number(id)) ?? await batchData.get(id).catch(() => null);
    if (!planned || planned.status !== 'planned') {
      root.append(message('alert', 'Rencana tidak ditemukan', 'Rencana ini mungkin sudah dimulai atau dihapus.', '#/dashboard', 'Ke Beranda'));
      return () => ctrl.abort();
    }
  }

  const steps = planned ? ['tare', 'weigh', 'confirm'] : ['fish', 'tare', 'weigh', 'confirm'];
  const state = {
    i: 0, product: null, w0: null, tareAt: null,
    kaAwal: planned ? +planned.ka_awal : null, kaTarget: planned ? +planned.ka_target : null,
    note: planned?.note ?? '',
  };
  let view = 0;                  // naik tiap ganti langkah; proses async lama berhenti bila tidak cocok
  let liveHook = null;

  const dots = el('div', { class: 'dots', 'aria-hidden': 'true' }, steps.map(() => el('i')));
  const body = el('div', { class: 'view' });
  const primary = el('button', { class: 'btn primary block', type: 'button' });
  const secondary = el('button', { class: 'btn ghost block', type: 'button', hidden: true });
  const bar = el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, primary, secondary));
  const busy = el('div', { class: 'view' });
  root.append(busy, dots, body, bar);

  // alat hanya bisa mengeringkan satu batch sekaligus
  function checkBusy() {
    const running = store.batch;
    const uncalibrated = store.device?.client?.scaleCalibrated === false;
    busy.replaceChildren(running
      ? message('layers', 'Alat sedang dipakai', `${running.product_name} masih dikeringkan. Selesaikan dulu di Beranda, `
        + 'atau simpan ikan ini sebagai rencana.', '#/dashboard', 'Ke Beranda', '#/rencana', 'Simpan sebagai rencana')
      : uncalibrated
        ? message('scale', 'Kalibrasi timbangan dulu', 'Timbangan belum dikalibrasi, jadi berat ikan belum bisa dibaca. Kalibrasi cukup sekali (±3 menit).',
          '#/kalibrasi', 'Kalibrasi sekarang', '#/dashboard', 'Nanti saja')
        : '');
    for (const n of [dots, body, bar]) n.hidden = Boolean(running || uncalibrated);
  }
  const off = onChange(() => { checkBusy(); liveHook?.(); });

  function setButtons(p, s = null) {
    primary.replaceChildren(...(p.icon ? [icon(p.icon)] : []), p.label);
    primary.disabled = Boolean(p.disabled);
    primary.onclick = p.onClick;
    secondary.hidden = !s;
    if (s) { secondary.textContent = s.label; secondary.onclick = s.onClick; }
  }

  function show(i) {
    state.i = i;
    view += 1;
    liveHook = null;
    [...dots.children].forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
    body.replaceChildren();
    window.scrollTo(0, 0);
    ({ fish: stepFish, tare: stepTare, weigh: stepWeigh, confirm: stepConfirm })[steps[i]]();
  }
  const backLink = () => (state.i > 0
    ? el('button', { class: 'btn small ghost step-back', type: 'button', onclick: () => show(state.i - 1) }, icon('back'), 'Kembali')
    : null);

  // ---------- 1. pilih ikan ----------
  function stepFish() {
    const options = el('div', { class: 'options' });
    const render = () => {
      const list = [...store.products].sort((a, b) => a.name.localeCompare(b.name));
      options.replaceChildren(...list.map((p) => el('button', {
        type: 'button', class: 'option', 'aria-pressed': String(state.product?.id === p.id),
        onclick: () => { state.product = p; state.kaAwal = +p.ka_awal; state.kaTarget = +p.ka_target; render(); update(); },
      },
      el('span', { class: 'ico' }, icon('fish')),
      el('span', { class: 'body' }, el('span', { class: 'title' }, p.name),
        el('span', { class: 'meta' }, `Target kering ${fmtPct(+p.ka_target)} kadar air${isEstimate(p) ? '' : ''}`)),
      el('span', { class: 'tick' }, icon('check')))),
      el('button', { type: 'button', class: 'option', onclick: addFish },
        el('span', { class: 'ico', 'data-tone': 'neutral' }, icon('plus')),
        el('span', { class: 'body' }, el('span', { class: 'title' }, 'Jenis ikan lain'), el('span', { class: 'meta' }, 'Tambahkan ke daftar'))));
    };
    async function addFish() {
      const p = await productDialog();
      if (!p) return;
      await refreshMeta();
      state.product = p; state.kaAwal = +p.ka_awal; state.kaTarget = +p.ka_target;
      render(); update();
    }
    const update = () => setButtons({ label: 'Lanjut', icon: 'chevron', disabled: !state.product, onClick: () => show(state.i + 1) });
    body.append(el('section', { class: 'step' },
      el('div', { class: 'art-icon' }, icon('fish')),
      el('h2', {}, 'Ikan apa yang dikeringkan?'),
      el('p', { class: 'lead' }, 'Pilih jenisnya. Target kering diatur otomatis sesuai jenis ikan.')), options);
    render();
    update();
  }

  // ---------- 2. kosongkan rak & nol-kan timbangan ----------
  function stepTare() {
    const reading = el('p', { class: 'big-number' });
    const offline = el('div', { class: 'banner warn', hidden: true }, icon('wifiOff'), el('span', {}, 'Alat sedang tidak tersambung, timbangan belum bisa di-nol-kan.'));
    const status = el('p', { class: 'meta', role: 'status' });
    body.append(el('section', { class: 'step' }, backLink(),
      el('div', { class: 'art-icon' }, icon('scale')),
      el('h2', {}, 'Kosongkan rak bawah'),
      el('p', { class: 'lead' }, 'Angkat semua ikan dari rak bawah dan jangan disentuh. Lalu tekan tombol di bawah supaya timbangan mulai dari nol.'),
      el('div', { class: 'reading-box' }, el('p', { class: 'k' }, 'Bacaan timbangan sekarang'), reading),
      offline, status));
    const my = view;
    liveHook = () => {
      const w = store.latest?.weight;
      reading.textContent = w != null ? fmtKg(w, 3) : '—';
      offline.hidden = Boolean(store.device?.online);
    };
    liveHook();
    const tare = async () => {
      setButtons({ label: 'Menunggu alat…', disabled: true });
      status.textContent = 'Mengirim perintah ke alat…';
      try {
        const res = await tb.rpc('tare', {});
        if (ctrl.signal.aborted || my !== view) return;
        if (res?.result !== 'ok') throw new Error(res?.result === 'busy' ? 'Alat menolak: masih ada ikan yang dikeringkan.' : res?.message ?? 'gagal');
        state.tareAt = Date.now();
        toast('Timbangan sudah nol');
        show(state.i + 1);
      } catch (e) {
        if (ctrl.signal.aborted || my !== view) return;
        status.textContent = e.status != null ? 'Alat tidak menjawab. Pastikan alat menyala dan tersambung, lalu coba lagi.' : e.message;
        buttons();
      }
    };
    const buttons = () => setButtons({ label: 'Nol-kan timbangan', icon: 'scale', onClick: tare },
      { label: 'Lewati, timbangan sudah nol', onClick: () => { state.tareAt = null; show(state.i + 1); } });
    buttons();
  }

  // ---------- 3. masukkan ikan & timbang ----------
  function stepWeigh() {
    const reading = el('p', { class: 'big-number' });
    const stableIcon = el('span'), stableText = el('span');
    const stable = el('span', { class: 'pill' }, stableIcon, stableText);
    const hint = el('p', { class: 'meta' });
    body.append(el('section', { class: 'step' }, backLink(),
      el('div', { class: 'art-icon' }, icon('fish')),
      el('h2', {}, 'Masukkan ikan ke rak'),
      el('p', { class: 'lead' }, 'Tata ikan tanpa bertumpuk, lalu tunggu sampai angkanya berhenti berubah (sekitar 1 menit).'),
      el('div', { class: 'reading-box' }, el('p', { class: 'k' }, 'Berat ikan'), reading, stable), hint));
    let wMed = null;
    liveHook = () => {
      const rows = store.live.filter((r) => r.w != null && (!state.tareAt || Date.parse(r.ts) > state.tareAt - 5e3));
      const lastN = rows.slice(-STABLE_N).map((r) => r.w);
      reading.textContent = rows.length ? fmtKg(rows.at(-1).w, 3) : '—';
      const isStable = lastN.length === STABLE_N && Math.max(...lastN) - Math.min(...lastN) <= STABLE_KG;
      wMed = lastN.length ? median(lastN) : null;
      const enough = wMed != null && wMed >= MIN_KG;
      stable.dataset.tone = isStable ? 'good' : 'warn';
      stableIcon.replaceChildren(icon(isStable ? 'checkCircle' : 'dots'));
      stableText.textContent = isStable ? 'Berat sudah stabil' : lastN.length < STABLE_N ? 'Membaca berat…' : 'Tunggu, berat masih berubah';
      hint.textContent = isStable && !enough ? 'Belum ada ikan di rak?' : '';
      setButtons({ label: 'Pakai berat ini', icon: 'check', disabled: !(isStable && enough),
        onClick: () => { state.w0 = Math.round(wMed * 1000) / 1000; show(state.i + 1); } });
    };
    liveHook();
  }

  // ---------- 4. ringkasan & mulai ----------
  function stepConfirm() {
    const name = planned?.product_name ?? state.product?.name;
    const tgt = el('p', { class: 'v' }), tgtS = el('p', { class: 's' });
    const kaA = el('input', { id: 'ka-awal', type: 'number', step: '0.1', min: 40, max: 95, inputmode: 'decimal' });
    const kaT = el('input', { id: 'ka-target', type: 'number', step: '0.1', min: 5, max: 70, inputmode: 'decimal' });
    kaA.value = state.kaAwal; kaT.value = state.kaTarget;
    const note = el('textarea', { id: 'note', rows: 2, placeholder: 'mis. ikan dari TPI Lampulo' });
    note.value = state.note ?? '';
    const msg = el('p', { class: 'error', role: 'alert' });
    body.append(el('section', { class: 'step' }, backLink(),
      el('div', { class: 'art-icon', 'data-tone': 'good' }, icon('checkCircle')),
      el('h2', {}, 'Siap dikeringkan!'),
      el('p', { class: 'lead' }, `${name} ${fmtKg(state.w0)} akan dikeringkan sampai beratnya turun ke target. Anda akan diberi tahu saat ikan sudah kering.`),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('p', { class: 'k' }, 'Berat sekarang'), el('p', { class: 'v' }, fmtKg(state.w0)), el('p', { class: 's' }, 'hasil timbang')),
        el('div', { class: 'fact' }, el('p', { class: 'k' }, 'Kering di berat'), tgt, tgtS))),
    el('details', { class: 'card' },
      el('summary', { class: 'card-head' }, el('span', { class: 'ico', 'data-tone': 'neutral' }, icon('edit')), el('h2', {}, 'Ubah target atau catatan'), icon('chevron')),
      el('p', { class: 'meta' }, 'Tidak wajib. Target bawaan: kadar air ikan asin kering maksimal 40% (SNI 8273:2016).'),
      el('div', { class: 'grid2' },
        el('div', {}, el('label', { for: 'ka-awal' }, 'Kadar air awal (%)'), kaA),
        el('div', {}, el('label', { for: 'ka-target' }, 'Target kering (%)'), kaT)),
      el('div', { class: 'field' }, el('label', { for: 'note' }, 'Catatan'), note)),
    msg);

    function calc() {
      const a = parseNum(kaA.value), t = parseNum(kaT.value);
      const ok = a >= 40 && a <= 95 && t >= 5 && t <= 70 && t < a;
      msg.textContent = ok ? '' : 'Kadar air awal 40–95%, target 5–70%, dan target harus lebih kecil dari kadar air awal.';
      if (ok) {
        const wt = targetWeight(state.w0, a, t);
        tgt.textContent = fmtKg(wt);
        tgtS.textContent = `susut ${fmtNum((1 - wt / state.w0) * 100, 0)}% · kadar air ${fmtPct(t)}`;
      }
      setButtons({ label: 'Mulai pengeringan', icon: 'play', disabled: !ok, onClick: start });
      return ok ? { a, t } : null;
    }
    async function start() {
      const v = calc();
      if (!v) return;
      setButtons({ label: 'Memulai…', disabled: true });
      try {
        const b = planned ?? await batchData.add({ product_id: state.product.id, product_name: state.product.name,
          ka_awal: v.a, ka_target: v.t, note: note.value.trim() || null });
        if (planned && note.value.trim() !== (planned.note ?? '')) await batchData.updatePlanned(b.id, { note: note.value.trim() || null });
        await batchData.start(b.id, { w0: state.w0, ka_awal: v.a, ka_target: v.t });
        await refreshMeta();
        toast('Pengeringan dimulai');
        location.hash = '#/dashboard';
      } catch (e) {
        msg.textContent = 'Gagal memulai: ' + e.message;
        calc();
      }
    }
    kaA.addEventListener('input', calc);
    kaT.addEventListener('input', calc);
    calc();
  }

  checkBusy();
  show(0);
  return () => { ctrl.abort(); off(); };
}

// layar pesan sederhana (ikon, judul, penjelasan, tombol)
export function message(iconName, title, text, href, label, href2, label2) {
  return el('section', { class: 'step' },
    el('div', { class: 'art-icon', 'data-tone': 'warn' }, icon(iconName)),
    el('h2', {}, title), el('p', { class: 'lead' }, text),
    el('a', { class: 'btn primary', href }, label),
    href2 ? el('a', { class: 'btn ghost', href: href2 }, label2) : null);
}
