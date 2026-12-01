// web/js/pages/kontrol.js — kontrol besar + pengaman + panel lab (khusus lokal).
import { el } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo } from '../store.js';
import { commandLabel, friendlyError, setFan, setTec, simAction } from '../commands.js';
import { createActuator } from '../components.js';
import { fmtAgo, fmtClock, fmtLatency, fmtNum } from '../format.js';
import { IS_LOCAL } from '../config.js';

export const title = 'Kontrol';
export const eyebrow = 'Aktuator';

export function render(root) {
  const notes = { fan: null, tec: null };
  const pending = { fan: false, tec: false };
  let labPending = false;

  const intro = el('p', { class: 'page-intro' },
    'Status kipas dan TEC baru berubah setelah alat membalas bahwa relay atau PWM sudah diterapkan.');

  const fan = createActuator({ kind: 'fan', onSet: (mode, state) => send('fan', mode, state) });
  const tec = createActuator({
    kind: 'tec',
    onSet: (mode, state) => send('tec', mode, state),
    onPower: (power) => {
      const v = deviceView();
      send('tec', v.tecMode, v.tec, power);
    },
  });
  const actuators = el('div', { class: 'control-grid' }, fan.node, tec.node);

  // ---------- pengaman ----------
  const safetyBody = el('div', { class: 'safety-list' });
  const safetyCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('h2', {}, 'Pengaman & sensor')),
    safetyBody);

  // ---------- log perintah (dilipat) ----------
  const logBody = el('div', { class: 'cmd-log' });
  const logDetails = el('details', { class: 'fold' },
    el('summary', {}, icon('link'), 'Log perintah', icon('chevron', 'chev')),
    el('div', { class: 'fold-body' }, logBody));

  const lower = el('div', { class: 'dash-grid' },
    el('div', { class: 'stack' }, safetyCard),
    el('div', { class: 'stack' }, logDetails));

  root.append(intro, actuators, lower);

  // ---------- aksi aktuator ----------
  function send(kind, mode, state, power = null) {
    if (pending[kind]) return;
    pending[kind] = true;
    notes[kind] = {
      busy: true,
      tone: 'warn',
      text: mode === 'AUTO' ? 'Mengirim perintah otomatis…' : `Mengirim perintah ${state ? 'nyala' : 'mati'}…`,
    };
    refresh();

    const run = kind === 'fan' ? setFan(mode, state) : setTec(mode, state, power);
    run
      .then((ack) => {
        notes[kind] = { tone: 'good', text: `Dikonfirmasi alat · ${fmtLatency(ack.latencyMs)}` };
      })
      .catch((err) => {
        notes[kind] = {
          tone: 'danger',
          text: err.code === 'TIMEOUT' ? 'Alat tidak menjawab — status tidak diubah.' : 'Perintah gagal — status tidak diubah.',
        };
      })
      .finally(() => {
        pending[kind] = false;
        const shown = notes[kind];
        refresh();
        setTimeout(() => {
          if (notes[kind] === shown) {
            notes[kind] = null;
            refresh();
          }
        }, 4600);
      });
  }

  // ---------- panel lab (hanya di lab lokal) ----------
  let labNote = null;
  let labActions = [];

  if (IS_LOCAL) {
    labNote = el('div', { class: 'lab-note' }, 'Aksi lab hanya mengubah simulator, bukan alat fisik.');
    const labGrid = el('div', { class: 'lab-grid' });
    const labDetails = el('details', { class: 'fold lab-panel' },
      el('summary', {}, icon('flask'), 'Panel lab', el('span', { class: 'pill plain' }, 'Pengujian'), icon('chevron', 'chev')),
      el('div', { class: 'fold-body' },
        el('div', { class: 'batch-sub' }, 'Uji alur tanpa ESP32: sensor error, jaringan putus, mode malam, isi rak, dan suhu.'),
        labGrid, labNote));

    labActions = [
      labAction(labGrid, 'Sensor suhu',
        (v) => (v.sensorOk ? 'Normal' : 'Error'),
        () => sendLab('sensorError', {}, 'Sensor suhu diubah. Kipas/TEC menyesuaikan pengaman.'),
        (v) => !v.sensorOk),
      labAction(labGrid, 'Jaringan alat',
        (v) => (v.online ? 'Online' : 'Offline'),
        () => sendLab('wifiDrop', {}, 'Jaringan simulator diubah.'),
        (v) => !v.online),
      labAction(labGrid, 'Mode malam',
        (v) => (v.night ? 'Malam' : 'Siang'),
        () => sendLab('forceNight', {}, 'Mode siang/malam simulator dibalik.'),
        (v) => Boolean(v.night)),
      labAction(labGrid, 'Isi rak 3 kg',
        (v) => (v.batch ? 'Ada ikan' : 'Kosong'),
        (v) => {
          if (v.batch) sendLab('fishOff', {}, 'Ikan diangkat dari rak simulator.');
          else sendLab('fishOn', { weight: 3, kaAwal: 75, kaTarget: 40, product: 'Ikan Asin Teri' }, 'Ikan 3 kg dimasukkan ke rak simulator.');
        },
        (v) => Boolean(v.batch)),
      labAction(labGrid, 'Naikkan suhu',
        (v) => (v.temperature == null ? '+5 °C' : `${fmtNum(Math.min(90, v.temperature + 5), 0)} °C`),
        (v) => sendLab('setTemp', { value: Math.min(90, (v.temperature ?? 32) + 5) }, 'Suhu simulasi dinaikkan 5 °C.'),
        () => false),
      labAction(labGrid, 'Turunkan suhu',
        (v) => (v.temperature == null ? '−5 °C' : `${fmtNum(Math.max(0, v.temperature - 5), 0)} °C`),
        (v) => sendLab('setTemp', { value: Math.max(0, (v.temperature ?? 32) - 5) }, 'Suhu simulasi diturunkan 5 °C.'),
        () => false),
    ];

    root.append(labDetails);
  }

  function sendLab(action, extra, success) {
    if (labPending) return;
    labPending = true;
    if (labNote) labNote.textContent = 'Mengirim aksi lab…';
    refresh();
    simAction(action, extra)
      .then(() => { if (labNote) labNote.textContent = success; })
      .catch((err) => { if (labNote) labNote.textContent = friendlyError(err); })
      .finally(() => { labPending = false; refresh(); });
  }

  function labAction(grid, label, getState, onClick, getOn = null) {
    const stateEl = el('span', { class: 'state' }, getState(deviceView()));
    const node = el('button', {
      class: 'lab-action', type: 'button',
      onclick: () => { if (!labPending) onClick(deviceView()); },
    }, el('span', {}, label), stateEl);
    grid.append(node);
    return {
      node, stateEl,
      update(v) {
        stateEl.textContent = getState(v);
        node.dataset.on = String(Boolean(getOn?.(v)));
        node.disabled = labPending;
      },
    };
  }

  // ---------- render ----------
  function refresh() {
    const v = deviceView();
    const st = statusInfo();
    fan.update(v, notes.fan);
    tec.update(v, notes.tec);

    if (!v.online) {
      safetyBody.replaceChildren(
        safetyRow('wifiOff', 'danger', 'Alat tidak terhubung', st.detail),
        safetyRow('cpu', 'neutral', 'Kontrol dinonaktifkan', 'Tombol kipas dan TEC aktif lagi setelah alat mengirim data.'));
      renderLog(v);
      for (const a of labActions) a.update(v);
      return;
    }

    safetyBody.replaceChildren(
      safetyRow(v.sensorOk ? 'thermo' : 'alert', v.sensorOk ? 'good' : 'danger',
        v.sensorOk ? 'Sensor suhu normal' : 'Sensor suhu error',
        v.sensorOk ? 'DHT22 terbaca oleh alat' : 'Kipas dipaksa nyala, TEC dimatikan'),
      safetyRow(v.safety.fanForced ? 'alert' : 'fan', v.safety.fanForced ? 'warn' : 'good',
        v.safety.fanForced ? 'Kipas dalam mode pengaman' : 'Kipas normal',
        v.safety.fanForced ? v.safety.reason ?? 'Suhu atau sensor memicu pengaman' : 'Relay kipas mengikuti mode aktif'),
      safetyRow(v.safety.tecLocked ? 'alert' : 'flame', v.safety.tecLocked ? 'danger' : 'good',
        v.safety.tecLocked ? 'TEC dikunci pengaman' : 'TEC normal',
        v.safety.tecLocked ? v.safety.reason ?? 'Suhu di atas batas aman' : 'PWM mengikuti mode dan suhu'),
      safetyRow(v.night ? 'moon' : 'sun', v.night ? 'info' : 'warn',
        v.night ? 'Mode malam' : 'Mode siang',
        v.config?.tec?.nightOnly
          ? (v.night ? 'TEC boleh menyala sesuai suhu' : 'TEC ditahan sampai jam malam')
          : 'Pembatasan malam dimatikan'),
      safetyRow(v.online ? 'wifi' : 'wifiOff', v.online ? 'good' : 'danger',
        v.online ? 'Data alat mengalir' : 'Data alat terhenti',
        v.online ? `${v.ssid ?? 'WiFi alat'} · ${v.rssi ?? '—'} dBm · ${fmtAgo(v.lastTelemetryAt)}` : st.detail));

    renderLog(v);
    for (const a of labActions) a.update(v);
  }

  function safetyRow(iconName, tone, title, sub) {
    return el('div', { class: 'safety-row' },
      el('div', { class: 'activity-dot', 'data-tone': tone }, icon(iconName)),
      el('div', { class: 'body' },
        el('div', { class: 'title' }, title),
        el('div', { class: 'sub' }, sub)));
  }

  function renderLog(v) {
    const rows = (v.commands ?? []).filter((c) => !c.silent).slice(0, 8);
    if (!rows.length) {
      logBody.replaceChildren(el('div', { class: 'empty-mini' },
        el('div', { class: 'batch-sub' }, 'Belum ada perintah. Tekan Nyala/Mati pada kipas atau TEC.')));
      return;
    }
    logBody.replaceChildren(...rows.map((c) => {
      const status = c.status === 'ok' ? 'Diterapkan' : c.status === 'sent' ? 'Menunggu balasan' : c.status === 'timeout' ? 'Timeout' : 'Ditolak';
      const latency = c.ack?.latencyMs != null ? fmtLatency(c.ack.latencyMs) : c.status === 'sent' ? '…' : '—';
      return el('div', { class: 'cmd-row' },
        el('span', { class: 'cmd-state', 'data-s': c.status }),
        el('div', { class: 'cmd-body' },
          el('div', { class: 'cmd-title' }, commandLabel(c.type, c.payload)),
          el('div', { class: 'cmd-sub' }, `${status}${c.ack?.error ? ` · ${c.ack.error}` : ''} · ${fmtClock(c.issuedAt)}`)),
        el('span', { class: 'cmd-lat' }, latency));
    }));
  }

  refresh();
  const off = onChange(refresh);
  return () => off();
}
