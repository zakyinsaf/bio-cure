// app/js/pages/kalibrasi.js — panduan kalibrasi timbangan (load cell), satu langkah per layar:
//   1. Kosongkan rak → nol-kan   2. Letakkan beban acuan → kalibrasi   3. Cek hasil
import { tb } from '../tb.js';
import { store, onChange, refreshMeta } from '../store.js';
import { el, toast } from '../ui.js';
import { icon } from '../icons.js';
import { fmtKg, parseNum } from '../format.js';
import { message } from './mulai.js';

export function renderCalibration(root) {
  const ctrl = new AbortController();
  const state = { i: 0, gram: 1000 };
  let view = 0;
  let liveHook = null;

  const dots = el('div', { class: 'dots', 'aria-hidden': 'true' }, [0, 1, 2].map(() => el('i')));
  const body = el('div', { class: 'view' });
  const primary = el('button', { class: 'btn primary block', type: 'button' });
  const secondary = el('button', { class: 'btn ghost block', type: 'button', hidden: true });
  const bar = el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, primary, secondary));
  const busy = el('div', { class: 'view' });
  root.append(busy, dots, body, bar);

  // kalibrasi saat ada ikan di rak akan mengacaukan berat batch yang berjalan
  function checkBusy() {
    const running = store.batch;
    busy.replaceChildren(running
      ? message('alert', 'Selesaikan pengeringan dulu', `${running.product_name} masih ada di rak. Kalibrasi hanya bisa saat rak kosong.`, '#/dashboard', 'Ke Beranda')
      : '');
    for (const n of [dots, body, bar]) n.hidden = Boolean(running);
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
    [stepEmpty, stepWeight, stepCheck][i]();
  }

  async function rpc(method, params, statusEl) {
    statusEl.textContent = 'Mengirim perintah ke alat…';
    try {
      const res = await tb.rpc(method, params);
      if (res?.result === 'ok') return true;
      statusEl.textContent = res?.message ? `Gagal: ${res.message}.` : 'Gagal, coba lagi.';
    } catch (e) {
      statusEl.textContent = e.status === 0 ? 'Tidak ada internet di HP.' : 'Alat tidak menjawab. Pastikan alat menyala dan tersambung.';
    }
    return false;
  }

  const readingBox = (label) => {
    const v = el('p', { class: 'big-number' });
    return { v, node: el('div', { class: 'reading-box' }, el('p', { class: 'k' }, label), v) };
  };
  const offlineBanner = () => el('div', { class: 'banner warn', hidden: Boolean(store.device?.online) }, icon('wifiOff'),
    el('span', {}, 'Alat sedang tidak tersambung. Nyalakan alat dulu.'));

  // ---------- 1. rak kosong ----------
  function stepEmpty() {
    const r = readingBox('Bacaan timbangan sekarang');
    const status = el('p', { class: 'meta', role: 'status' });
    body.append(el('section', { class: 'step' },
      el('div', { class: 'art-icon' }, icon('scale')),
      el('h2', {}, 'Kosongkan rak bawah'),
      el('p', { class: 'lead' }, 'Kalibrasi membuat timbangan membaca berat dengan benar. Cukup sekali, kecuali timbangan dibongkar atau dipindah.'),
      el('p', { class: 'lead' }, 'Angkat semua benda dari rak bawah, biarkan bakinya terpasang, lalu tekan tombol di bawah.'),
      r.node, offlineBanner(), status));
    liveHook = () => { r.v.textContent = store.latest?.weight != null ? fmtKg(store.latest.weight, 3) : '—'; };
    liveHook();
    const my = view;
    setButtons({ label: 'Nol-kan timbangan', icon: 'scale', onClick: async () => {
      setButtons({ label: 'Menunggu alat…', disabled: true });
      const ok = await rpc('tare', {}, status);
      if (ctrl.signal.aborted || my !== view) return;
      if (ok) { toast('Timbangan sudah nol'); show(1); } else show(0);
    } });
  }

  // ---------- 2. beban acuan ----------
  function stepWeight() {
    const input = el('input', { id: 'gram', class: 'big-input', type: 'number', inputmode: 'numeric', min: 50, step: 1 });
    input.value = state.gram;
    const status = el('p', { class: 'meta', role: 'status' });
    body.append(el('section', { class: 'step' },
      el('button', { class: 'btn small ghost step-back', type: 'button', onclick: () => show(0) }, icon('back'), 'Kembali'),
      el('div', { class: 'art-icon' }, icon('target')),
      el('h2', {}, 'Letakkan beban acuan'),
      el('p', { class: 'lead' }, 'Pakai benda yang beratnya pasti, mis. 1 kg gula yang sudah ditimbang di timbangan dapur. Letakkan di tengah rak, tunggu diam.'),
      el('label', { for: 'gram' }, 'Berat benda itu (gram)'), input, status));
    const my = view;
    const valid = () => parseNum(input.value) >= 50;
    const buttons = () => setButtons({ label: 'Kalibrasi', icon: 'target', disabled: !valid(), onClick: async () => {
      state.gram = parseNum(input.value);
      setButtons({ label: 'Menunggu alat…', disabled: true });
      const ok = await rpc('calibrate', { knownGram: state.gram }, status);
      if (ctrl.signal.aborted || my !== view) return;
      if (ok) { await refreshMeta(); show(2); } else buttons();
    } });
    input.addEventListener('input', () => { status.textContent = valid() ? '' : 'Minimal 50 gram.'; buttons(); });
    buttons();
  }

  // ---------- 3. cek hasil ----------
  function stepCheck() {
    const r = readingBox('Timbangan sekarang membaca');
    const verdict = el('span', { class: 'pill' });
    const expect = state.gram / 1000;
    body.append(el('section', { class: 'step' },
      el('div', { class: 'art-icon', 'data-tone': 'good' }, icon('checkCircle')),
      el('h2', {}, 'Kalibrasi tersimpan'),
      el('p', { class: 'lead' }, `Seharusnya timbangan membaca sekitar ${fmtKg(expect, 3)}. Angka baru muncul tiap ±10 detik.`),
      r.node, verdict,
      el('p', { class: 'meta' }, 'Setelah itu angkat bebannya. Timbangan harus kembali sekitar 0,000 kg.')));
    liveHook = () => {
      const w = store.latest?.weight;
      r.v.textContent = w != null ? fmtKg(w, 3) : '—';
      const ok = w != null && Math.abs(w - expect) <= Math.max(0.01, expect * 0.02);
      verdict.hidden = w == null;
      verdict.dataset.tone = ok ? 'good' : 'warn';
      verdict.textContent = ok ? '✓ Sudah pas' : 'Belum pas? Tunggu sebentar atau ulangi';
    };
    liveHook();
    setButtons({ label: 'Selesai', icon: 'check', onClick: () => { location.hash = '#/pengaturan'; } },
      { label: 'Ulangi kalibrasi', onClick: () => show(0) });
  }

  checkBusy();
  show(0);
  return () => { ctrl.abort(); off(); };
}
