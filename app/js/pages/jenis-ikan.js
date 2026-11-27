// app/js/pages/jenis-ikan.js — jenis ikan (produk): kadar air awal & target (CRUD)
import { products as productData } from '../data.js';
import { el, toast, confirmDialog, formDialog } from '../ui.js';
import { icon } from '../icons.js';
import { fmtPct, parseNum } from '../format.js';

function productFields(p = {}) {
  return [
    { name: 'name', label: 'Nama jenis ikan', value: p.name ?? '', required: true },
    { name: 'ka_awal', label: 'Kadar air awal (%)', type: 'number', step: '0.1', min: 40, max: 95, value: p.ka_awal ?? 75, required: true },
    { name: 'ka_target', label: 'Kadar air target (%)', type: 'number', step: '0.1', min: 5, max: 70, value: p.ka_target ?? 40, required: true },
    { name: 'note', label: 'Catatan (mis. hasil uji oven)', type: 'textarea', value: p.note ?? '' },
  ];
}

function validateProduct(v) {
  const a = parseNum(v.ka_awal), t = parseNum(v.ka_target);
  if (!v.name.trim()) return 'Nama wajib diisi.';
  if (!(a >= 40 && a <= 95)) return 'Kadar air awal harus 40–95%.';
  if (!(t >= 5 && t <= 70)) return 'Kadar air target harus 5–70%.';
  if (t >= a) return 'Kadar air target harus lebih kecil dari kadar air awal.';
  return null;
}

const productRow = (v) => ({
  name: v.name.trim(), ka_awal: parseNum(v.ka_awal), ka_target: parseNum(v.ka_target), note: v.note.trim() || null,
});

// dialog tambah / ubah; hasil: baris produk yang tersimpan, atau null
export async function productDialog(p = null) {
  const v = await formDialog(p ? `Ubah ${p.name}` : 'Tambah jenis ikan', productFields(p ?? {}), p ? 'Simpan' : 'Tambah', validateProduct);
  if (!v) return null;
  try {
    const data = await productData.save(p ? { ...productRow(v), id: p.id } : productRow(v));
    toast(p ? 'Perubahan disimpan' : 'Jenis ikan ditambahkan');
    return data;
  } catch (e) {
    toast('Gagal menyimpan: ' + e.message);
    return null;
  }
}

export const isEstimate = (p) => /perkiraan/i.test(p?.note ?? '');

export async function renderProducts(root) {
  const list = el('ul', { class: 'list' });
  const addBtn = el('button', { class: 'btn primary block', type: 'button' }, icon('plus'), 'Tambah jenis ikan');
  root.append(
    el('p', { class: 'page-intro' }, 'Tiap jenis ikan punya kadar air awal dan target kering sendiri. '
      + 'Target bawaan 40% sesuai SNI ikan asin kering. Kadar air awal sebaiknya diukur dengan metode oven.'),
    el('section', { class: 'card' }, list),
    el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, addBtn)));

  async function load() {
    let data;
    try { data = (await productData.list()).sort((x, y) => x.name.localeCompare(y.name)); } catch (e) { toast('Gagal memuat: ' + e.message); return; }
    list.replaceChildren(...(data.length ? data.map((p) => el('li', { class: 'item' },
      el('span', { class: 'ico' }, icon('fish')),
      el('div', { class: 'body' },
        el('p', { class: 'title' }, p.name),
        el('p', { class: 'meta' }, `Kadar air awal ${fmtPct(+p.ka_awal)} → target ≤ ${fmtPct(+p.ka_target)}`),
        isEstimate(p) ? el('span', { class: 'badge', 'data-tone': 'warn' }, icon('alert'), 'KA awal masih perkiraan') : null,
        p.note && !isEstimate(p) ? el('p', { class: 'note' }, p.note) : null,
        el('div', { class: 'actions' },
          el('button', { class: 'btn small', type: 'button', onclick: async () => { if (await productDialog(p)) load(); } }, icon('edit'), 'Ubah'),
          el('button', { class: 'btn small danger', type: 'button', onclick: () => remove(p) }, icon('trash'), 'Hapus')))))
      : [el('li', { class: 'meta' }, 'Belum ada jenis ikan.')]));
  }

  async function remove(p) {
    if (!(await confirmDialog(`Hapus jenis "${p.name}"? Batch yang sudah ada tetap tersimpan.`, 'Hapus'))) return;
    try { await productData.remove(p.id); } catch (e) { return toast('Gagal menghapus: ' + e.message); }
    toast('Jenis ikan dihapus');
    load();
  }

  addBtn.addEventListener('click', async () => { if (await productDialog()) load(); });
  await load();
}
