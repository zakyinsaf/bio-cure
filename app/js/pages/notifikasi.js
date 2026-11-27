// app/js/pages/notifikasi.js — alarm perangkat dari ThingsBoard (dibuat oleh aturan alarm di device profile)
import { tb, isAcked, isCleared } from '../tb.js';
import { store, onChange, refreshMeta } from '../store.js';
import { el, toast } from '../ui.js';
import { icon } from '../icons.js';
import { fmtDayClock } from '../format.js';

// ikon & warna dari nama/tingkat alarm
function kindOf(a) {
  const t = (a.type ?? '').toLowerCase();
  if (/target|kering/.test(t)) return { icon: 'checkCircle', tone: 'good' };
  if (/offline|inaktif|inactive|tidak aktif/.test(t)) return { icon: 'wifiOff', tone: 'crit' };
  if (/suhu|panas|temp/.test(t)) return { icon: 'thermo', tone: 'crit' };
  if (/lembap|humid|rh/.test(t)) return { icon: 'drop', tone: 'warn' };
  if (/berat|naik|weight/.test(t)) return { icon: 'trendUp', tone: 'serious' };
  return { icon: 'bell', tone: a.severity === 'CRITICAL' || a.severity === 'MAJOR' ? 'crit' : 'warn' };
}

function describe(a) {
  const d = a.details ?? {};
  if (typeof d === 'string') return d;
  return d.message ?? d.data ?? d.text ?? null;
}

export function renderNotifications(root) {
  const list = el('ul', { class: 'list' });
  const markAll = el('button', { class: 'btn small', type: 'button' }, icon('check'), 'Tandai dibaca');
  root.append(el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('span', { class: 'ico' }, icon('bell')), el('h2', {}, 'Notifikasi'), markAll),
    list,
    el('p', { class: 'meta' }, 'Notifikasi berasal dari alarm ThingsBoard (mis. "Target kering tercapai", "ESP32 offline"). '
      + 'Cara membuat aturan alarm ada di PANDUAN-SINGKAT.md.')));

  function render({ alarms }) {
    list.replaceChildren(...(alarms.length ? alarms.map((a) => {
      const k = kindOf(a);
      const text = describe(a);
      return el('li', { class: `item${isAcked(a) ? '' : ' unread'}` },
        el('span', { class: 'ico', 'data-tone': k.tone }, icon(k.icon)),
        el('div', { class: 'body' },
          el('div', { class: 'row between' }, el('p', { class: 'title' }, a.type),
            isAcked(a) ? null : el('span', { class: 'badge', 'data-tone': 'accent' }, 'Baru')),
          text ? el('p', { class: 'meta' }, String(text)) : null,
          el('p', { class: 'k' }, `${fmtDayClock(a.createdTime)} WIB · ${isCleared(a) ? 'sudah selesai' : 'masih aktif'}`)));
    }) : [el('li', { class: 'meta' }, 'Belum ada notifikasi. Kabar seperti "Target kering tercapai" akan muncul di sini.')]));
    markAll.disabled = !alarms.some((a) => !isAcked(a));
  }

  markAll.addEventListener('click', async () => {
    markAll.disabled = true;
    try {
      await Promise.all(store.alarms.filter((a) => !isAcked(a)).map((a) => tb.ackAlarm(a.id?.id ?? a.id)));
      await refreshMeta();
    } catch (e) {
      toast('Gagal: ' + e.message);
      markAll.disabled = false;
    }
  });

  render(store);
  refreshMeta();
  return onChange(render);
}
