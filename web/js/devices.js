// web/js/devices.js — laci daftar perangkat (auto-discovery lewat MQTT).
import { drawer, el } from './ui.js';
import { icon } from './icons.js';
import { listDevices, onChange, setActiveDevice, store } from './store.js';
import { fmtAgo, fmtNum } from './format.js';

function summary(d) {
  if (!d.online) {
    return d.lastMessageAt ? `Offline · terakhir ${fmtAgo(d.lastMessageAt)}` : 'Belum mengirim data';
  }
  const t = d.telemetry;
  if (!t) return 'Online · menunggu data';
  const temp = Number.isFinite(Number(t.temperature)) ? `${fmtNum(t.temperature, 1)} °C` : '—';
  const weight = Number.isFinite(Number(t.weight)) ? `${fmtNum(t.weight, 2)} kg` : '—';
  return `Online · ${temp} · ${weight}`;
}

export function openDevices() {
  const body = el('div', { class: 'stack' });
  let off = null;
  let lastKey = null;
  drawer('Perangkat', body, { onClose: () => off?.() });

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
          'Alat akan muncul otomatis di sini setelah mengirim data ke broker MQTT.')));
      return;
    }

    const list = el('div', { class: 'device-list' });
    for (const d of devices) {
      const active = d.id === store.activeId;
      list.append(el('button', {
        class: `device-item${active ? ' active' : ''}`,
        type: 'button',
        'aria-current': String(active),
        onclick: () => { setActiveDevice(d.id); render(); },
      },
        el('span', { class: 'device-dot', 'data-state': d.online ? 'online' : 'offline' }),
        el('span', { class: 'device-body' },
          el('span', { class: 'device-name' }, d.name),
          el('span', { class: 'device-sub' }, summary(d))),
        el('span', { class: 'pill', 'data-tone': d.online ? 'good' : 'neutral' },
          icon('dot'), d.online ? 'Online' : 'Offline')));
    }
    body.append(list);

    body.append(el('div', { class: 'wifi-help' },
      'Alat muncul otomatis saat mengirim data ke broker. Panel mendukung beberapa alat sekaligus; pilih salah satu untuk dikendalikan.'));
  }

  render();
  off = onChange(render);
}
