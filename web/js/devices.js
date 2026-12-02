// web/js/devices.js — laci daftar perangkat dari akun ThingsBoard.
import { drawer, el, toast } from './ui.js';
import { icon } from './icons.js';
import { listDevices, onChange, setActiveDevice, store, reloadDevices, toKg, weightUnit } from './store.js';
import { fmtAgo, fmtKg, fmtNum } from './format.js';

function summary(d) {
  if (!d.online) {
    return d.lastMessageAt ? `Offline · terakhir ${fmtAgo(d.lastMessageAt)}` : 'Belum mengirim data';
  }
  const t = d.telemetry;
  if (!t) return 'Online · menunggu data';
  const temp = Number.isFinite(Number(t.temperature)) ? `${fmtNum(t.temperature, 1)} °C` : '—';
  const weight = toKg(t.weight, weightUnit(d));
  return `Online · ${temp} · ${fmtKg(weight, 2)}`;
}

export function openDevices() {
  const body = el('div', { class: 'stack' });
  let off = null;
  let lastKey = null;
  const panel = drawer('Perangkat', body, { onClose: () => off?.() });

  function render() {
    const devices = listDevices();
    const key = devices.map((d) => `${d.id}:${d.online ? 1 : 0}:${d.id === store.activeId ? 1 : 0}`).join('|');
    if (key === lastKey) return;
    lastKey = key;
    body.replaceChildren();

    if (!devices.length) {
      body.append(el('div', { class: 'detail-empty', style: 'padding:40px 10px' },
        icon('cpu', 'art'),
        el('div', { class: 'batch-name' }, 'Belum ada alat'),
        el('div', { class: 'batch-sub', style: 'max-width:32ch' },
          'Perangkat BIO-CURE akan muncul di sini setelah akun ThingsBoard diberi akses.')));
    } else {
      const list = el('div', { class: 'device-list' });
      for (const d of devices) {
        const active = d.id === store.activeId;
        list.append(el('button', {
          class: `device-item${active ? ' active' : ''}`,
          type: 'button',
          'aria-current': String(active),
          onclick: () => { setActiveDevice(d.id); panel.close(); },
        },
          el('span', { class: 'device-dot', 'data-state': d.online ? 'online' : 'offline' }),
          el('span', { class: 'device-body' },
            el('span', { class: 'device-name' }, d.name),
            el('span', { class: 'device-sub' }, summary(d))),
          el('span', { class: 'pill', 'data-tone': d.online ? 'good' : 'neutral' },
            icon('dot'), d.online ? 'Online' : 'Offline')));
      }
      body.append(list);
    }

    const reload = el('button', {
      class: 'btn small ghost block', type: 'button',
      onclick: async () => {
        reload.disabled = true;
        reload.replaceChildren(icon('refresh'), 'Memuat…');
        try {
          await reloadDevices();
          lastKey = null;
          render();
          toast('Daftar alat dimuat ulang', { tone: 'good' });
        } catch (e) {
          toast(e.message || 'Gagal memuat daftar alat', { tone: 'danger' });
        } finally {
          reload.disabled = false;
          reload.replaceChildren(icon('refresh'), 'Muat ulang daftar alat');
        }
      },
    }, icon('refresh'), 'Muat ulang daftar alat');

    body.append(reload);
    body.append(el('div', { class: 'wifi-help' },
      'Daftar alat diambil dari ThingsBoard. Pilih salah satu untuk dipantau dan dikendalikan; data alat lain tetap diperbarui di latar belakang.'));
  }

  render();
  off = onChange(render);
}
