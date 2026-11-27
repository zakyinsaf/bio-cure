// app/js/pages/antrean.js — antrean: ikan yang menunggu giliran dikeringkan (alat hanya satu)
// + rencana.js-nya: menambah / mengubah rencana
import { batches as batchData } from '../data.js';
import { store, onChange, refreshMeta } from '../store.js';
import { el, toast, actionSheet, confirmDialog } from '../ui.js';
import { icon, art } from '../icons.js';
import { fmtPct, parseNum } from '../format.js';
import { productDialog } from './jenis-ikan.js';

export function renderQueue(root) {
  const list = el('section', { class: 'card menu' });
  const empty = el('section', { class: 'card main-card', hidden: true }, art('rack'),
    el('h2', { class: 'hero-title' }, 'Belum ada rencana'),
    el('p', { class: 'lead' }, 'Catat ikan yang akan dikeringkan berikutnya supaya tidak lupa urutannya.'));
  const bar = el('div', { class: 'action-bar' }, el('div', { class: 'inner' },
    el('a', { class: 'btn primary block', href: '#/rencana' }, icon('plus'), 'Tambah rencana')));
  root.append(el('p', { class: 'page-intro' }, 'Alat mengeringkan satu per satu. Ikan lain menunggu di sini sesuai urutan.'), list, empty, bar);

  let shown = null;
  function update({ queue, batch }) {
    const key = `${batch?.id ?? '-'}|` + queue.map((b) => `${b.id}:${b.product_name}:${b.note}`).join('|');
    if (key === shown) return;
    shown = key;
    empty.hidden = queue.length > 0;
    list.hidden = !queue.length;
    list.replaceChildren(...queue.map((b, i) => el('button', { class: 'menu-row', type: 'button', onclick: () => choose(b, i) },
      el('span', { class: 'num' }, String(i + 1)),
      el('div', { class: 'body' },
        el('p', { class: 'title' }, b.product_name),
        el('p', { class: 'sub' }, b.note || (i === 0 ? (batch ? 'Berikutnya, setelah pengeringan sekarang selesai' : 'Siap dimulai') : 'Menunggu giliran'))),
      icon('chevron'))));
  }

  async function choose(b, i) {
    const canStart = !store.batch;
    const pick = await actionSheet(b.product_name, [
      canStart ? { value: 'start', label: 'Mulai sekarang', primary: true } : null,
      { value: 'edit', label: 'Ubah rencana' },
      { value: 'delete', label: 'Hapus dari antrean', danger: true },
    ].filter(Boolean));
    if (pick === 'start') location.hash = `#/mulai/${b.id}`;
    if (pick === 'edit') location.hash = `#/rencana/${b.id}`;
    if (pick === 'delete') {
      if (!(await confirmDialog(`Hapus rencana ${b.product_name}?`, 'Hapus'))) return;
      try {
        await batchData.remove(b.id, { onlyPlanned: true });
        await refreshMeta();
        toast('Rencana dihapus');
      } catch (e) {
        toast('Gagal: ' + e.message);
      }
    }
  }

  update(store);
  return onChange(update);
}

// ---------------------------------------------------------------------------------------------
// Tambah / ubah rencana: cukup pilih jenis ikan; target & catatan opsional
export async function renderPlan(root, { id }) {
  let b = null;
  if (id) {
    b = store.queue.find((x) => x.id === Number(id)) ?? await batchData.get(id).catch(() => null);
    if (!b || b.status !== 'planned') {
      root.append(el('section', { class: 'card main-card' }, el('h2', { class: 'hero-title' }, 'Rencana tidak ditemukan'),
        el('p', { class: 'lead' }, 'Mungkin sudah dimulai atau dihapus.'), el('a', { class: 'btn primary', href: '#/antrean' }, 'Ke antrean')));
      return;
    }
  }
  const state = { productId: b?.product_id ?? null, productName: b?.product_name ?? null };
  const options = el('div', { class: 'options' });
  const kaA = el('input', { id: 'ka-awal', type: 'number', step: '0.1', min: 40, max: 95, inputmode: 'decimal' });
  const kaT = el('input', { id: 'ka-target', type: 'number', step: '0.1', min: 5, max: 70, inputmode: 'decimal' });
  kaA.value = b?.ka_awal ?? ''; kaT.value = b?.ka_target ?? '';
  const note = el('textarea', { id: 'note', rows: 2, placeholder: 'mis. ikan dari TPI Lampulo' });
  note.value = b?.note ?? '';
  const msg = el('p', { class: 'error', role: 'alert' });
  const save = el('button', { class: 'btn primary block', type: 'button' }, icon('check'), b ? 'Simpan perubahan' : 'Simpan ke antrean');
  root.append(
    el('section', { class: 'step' },
      el('div', { class: 'art-icon' }, icon('fish')),
      el('h2', {}, b ? 'Ubah rencana' : 'Ikan apa yang akan dikeringkan?'),
      el('p', { class: 'lead' }, 'Rencana masuk antrean. Berat ikan ditimbang nanti saat mulai dikeringkan.')),
    options,
    el('details', { class: 'card' },
      el('summary', { class: 'card-head' }, el('span', { class: 'ico', 'data-tone': 'neutral' }, icon('edit')), el('h2', {}, 'Target & catatan (opsional)'), icon('chevron')),
      el('div', { class: 'grid2' },
        el('div', {}, el('label', { for: 'ka-awal' }, 'Kadar air awal (%)'), kaA),
        el('div', {}, el('label', { for: 'ka-target' }, 'Target kering (%)'), kaT)),
      el('div', { class: 'field' }, el('label', { for: 'note' }, 'Catatan'), note)),
    msg,
    el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, save)));

  function render() {
    const list = [...store.products].sort((x, y) => x.name.localeCompare(y.name));
    options.replaceChildren(...list.map((p) => el('button', {
      type: 'button', class: 'option', 'aria-pressed': String(p.id === state.productId),
      onclick: () => { Object.assign(state, { productId: p.id, productName: p.name }); kaA.value = p.ka_awal; kaT.value = p.ka_target; render(); },
    },
    el('span', { class: 'ico' }, icon('fish')),
    el('span', { class: 'body' }, el('span', { class: 'title' }, p.name), el('span', { class: 'meta' }, `Target kering ${fmtPct(+p.ka_target)} kadar air`)),
    el('span', { class: 'tick' }, icon('check')))),
    el('button', { type: 'button', class: 'option', onclick: add },
      el('span', { class: 'ico', 'data-tone': 'neutral' }, icon('plus')),
      el('span', { class: 'body' }, el('span', { class: 'title' }, 'Jenis ikan lain'), el('span', { class: 'meta' }, 'Tambahkan ke daftar'))));
    save.disabled = !state.productId;
  }
  async function add() {
    const p = await productDialog();
    if (!p) return;
    await refreshMeta();
    Object.assign(state, { productId: p.id, productName: p.name });
    kaA.value = p.ka_awal; kaT.value = p.ka_target;
    render();
  }

  save.addEventListener('click', async () => {
    const a = parseNum(kaA.value), t = parseNum(kaT.value);
    if (!(a >= 40 && a <= 95 && t >= 5 && t <= 70 && t < a)) { msg.textContent = 'Periksa target: kadar air awal 40–95%, target 5–70% dan lebih kecil dari kadar air awal.'; return; }
    save.disabled = true;
    const row = { product_id: state.productId, product_name: state.productName, ka_awal: a, ka_target: t, note: note.value.trim() || null };
    try {
      if (b) await batchData.updatePlanned(b.id, row); else await batchData.add(row);
      await refreshMeta();
      toast(b ? 'Rencana diperbarui' : 'Masuk antrean');
      location.hash = '#/antrean';
    } catch (e) {
      msg.textContent = 'Gagal menyimpan: ' + e.message;
      save.disabled = false;
    }
  });
  render();
}
