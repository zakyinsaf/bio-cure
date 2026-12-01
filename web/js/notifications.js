// web/js/notifications.js — laci notifikasi dari event alat.
import { drawer, el } from './ui.js';
import { icon } from './icons.js';
import { markAllRead, markRead, isReadEvent, onChange, store } from './store.js';
import { eventVisual } from './components.js';
import { fmtAgo, fmtDayClock } from './format.js';

const EVENT_ICON = {
  target: 'target', sensor: 'thermo', network: 'wifi', system: 'cpu',
  batch: 'fish', command: 'sliders', config: 'settings', clock: 'moon',
};

export function openNotifications() {
  const body = el('div', { class: 'stack' });
  let off = null;
  let lastKey = null;
  drawer('Notifikasi', body, { onClose: () => off?.() });

  function render() {
    const key = store.notifications
      .map((n) => `${n.uid}:${isReadEvent(n.uid) ? 1 : 0}`)
      .join('|');
    if (key === lastKey) return;
    lastKey = key;
    body.replaceChildren();
    const list = store.notifications;

    if (!list.length) {
      body.append(el('div', { class: 'detail-empty', style: 'padding:48px 10px' },
        icon('bell', 'art'),
        el('div', { class: 'batch-name' }, 'Belum ada notifikasi'),
        el('div', { class: 'batch-sub', style: 'max-width:30ch' }, 'Peristiwa penting seperti target tercapai atau sensor error akan muncul di sini.')));
      return;
    }

    body.append(el('div', { class: 'row between' },
      el('span', { class: 'section-sub' }, store.unread ? `${store.unread} belum dibaca` : 'Semua sudah dibaca'),
      el('button', {
        class: 'btn small ghost', type: 'button',
        onclick: () => { markAllRead(); render(); },
      }, icon('check'), 'Tandai semua')));

    const wrap = el('div');
    for (const n of list.slice(0, 40)) {
      const unread = !isReadEvent(n.uid);
      const item = el('button', {
        class: `notif-item${unread ? ' unread' : ''}`,
        type: 'button',
        onclick: () => { markRead(n.uid); render(); },
      },
        el('div', { class: 'ico', 'data-tone': eventVisual(n.level) }, icon(EVENT_ICON[n.type] ?? 'info')),
        el('div', { class: 'body' },
          el('div', { class: 'notif-device' }, n.deviceName ?? n.deviceId ?? 'Alat'),
          el('div', { class: 'title' }, n.title),
          n.body ? el('div', { class: 'sub' }, n.body) : null,
          el('div', { class: 'time' }, `${fmtAgo(n.ts)} · ${fmtDayClock(n.ts)}`)));
      wrap.append(item);
    }
    body.append(wrap);
  }

  render();
  off = onChange(render);
}
