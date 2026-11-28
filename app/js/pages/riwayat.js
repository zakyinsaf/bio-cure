// app/js/pages/riwayat.js — daftar pengeringan yang sudah/sedang berjalan (ringkas, satu baris per pengeringan)
import { batches as batchData } from '../data.js';
import { tb } from '../tb.js';
import { toKg } from '../store.js';
import { el, toast } from '../ui.js';
import { icon, art } from '../icons.js';
import { median, moistureNow } from '../drying.js';
import { fmtKg, fmtPct, fmtDate, fmtDuration } from '../format.js';

export async function renderHistory(root) {
  const card = el('section', { class: 'card menu' }, el('p', { class: 'menu-block meta' }, 'Memuat riwayat…'));
  root.append(card);

  let list;
  try {
    list = (await batchData.list())
      .filter((b) => ['running', 'done', 'cancelled'].includes(b.status) && b.started_at)
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .slice(0, 100);
  } catch (e) {
    toast('Gagal memuat riwayat: ' + e.message);
    card.replaceChildren(el('p', { class: 'menu-block error' }, e.message));
    return;
  }
  if (!list.length) {
    card.className = 'card main-card';
    card.replaceChildren(art('rack'),
      el('h2', { class: 'hero-title' }, 'Riwayat masih kosong'),
      el('p', { class: 'lead' }, 'Setiap pengeringan tercatat di sini lengkap dengan grafik dan hasilnya.'),
      el('a', { class: 'btn primary', href: '#/mulai' }, icon('play'), 'Mulai pengeringan'));
    return;
  }

  // berat akhir = nilai tengah 5 data berat terakhir dalam rentang waktu pengeringan
  const finals = await Promise.all(list.map((b) => tb.history(['weight'],
    Date.parse(b.started_at), b.ended_at ? Date.parse(b.ended_at) : Date.now(), { limit: 5, orderBy: 'DESC' })
    .then((r) => (r?.weight ?? []).map((p) => toKg(p.value)).filter((v) => v != null))
    .catch(() => [])));

  card.replaceChildren(...list.map((b, i) => {
    const ws = finals[i];
    const wEnd = ws.length ? median(ws) : null;
    const start = Date.parse(b.started_at);
    const end = b.ended_at ? Date.parse(b.ended_at) : Date.now();
    const ka = wEnd != null ? moistureNow(+b.w0, +b.ka_awal, wEnd) : null;
    const [tone, ic, result] = b.status === 'running' ? ['accent', 'play', 'Sedang dikeringkan']
      : b.reached_at ? ['good', 'checkCircle', 'Kering']
      : b.status === 'cancelled' ? ['neutral', 'stop', 'Dibatalkan'] : ['warn', 'flag', 'Selesai sebelum target'];
    return el('a', { class: 'menu-row', href: `#/riwayat/${b.id}` },
      el('span', { class: 'ico', 'data-tone': tone }, icon(ic)),
      el('div', { class: 'body' },
        el('p', { class: 'title' }, b.product_name),
        el('p', { class: 'sub' }, `${fmtDate(start)} · ${fmtDuration((end - start) / 3600e3)} · ${result}`),
        wEnd != null ? el('p', { class: 'sub' }, `${fmtKg(+b.w0)} → ${fmtKg(wEnd)}${ka != null ? ` · kadar air ${fmtPct(Math.round(ka))}` : ''}`) : null),
      icon('chevron'));
  }));
}
