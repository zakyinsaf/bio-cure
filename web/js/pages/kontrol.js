// web/js/pages/kontrol.js — kontrol besar, pengaman, timbangan, dan log perintah.
import { el, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo, refreshMeta } from '../store.js';
import { commandLabel, setFan, setTec, tare } from '../commands.js';
import { createActuator } from '../components.js';
import { fmtAgo, fmtClock, fmtLatency, fmtKg } from '../format.js';

export const title = 'Kontrol';
export const eyebrow = 'Aktuator & timbangan';

export function render(root) {
  const notes = { fan: null, tec: null };
  const pending = { fan: false, tec: false };
  let zeroing = false;

  const intro = el('p', { class: 'page-intro' },
    'Status kipas dan TEC mengikuti data alat dari ThingsBoard. Perintah dikirim sebagai atribut, lalu alat mengonfirmasi lewat appliedConfigVersion.');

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

  // ---------- timbangan ----------
  const scaleValue = el('div', { class: 'scale-value' }, '—');
  const scalePill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const scaleNote = el('p', { class: 'batch-sub' }, 'Membaca berat dari load cell HX711.');
  const scaleMsg = el('div', { class: 'cmd-feedback' }, '');
  const tareBtn = el('button', { class: 'btn primary', type: 'button', onclick: zeroScale }, icon('scale'), 'Nol-kan sekarang');
  const scaleCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'accent' }, icon('scale')),
      el('h2', {}, 'Timbangan'),
      scalePill),
    el('div', { class: 'scale-read' },
      el('div', {}, scaleValue, el('div', { class: 'scale-unit' }, 'kg')),
      el('div', { class: 'scale-actions' },
        tareBtn,
        el('a', { class: 'btn ghost', href: '#/pengaturan' }, icon('target'), 'Panduan kalibrasi'))),
    scaleNote,
    scaleMsg);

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

  root.append(intro, actuators, scaleCard, lower);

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
        notes[kind] = ack.confirmed
          ? { tone: 'good', text: `Dikonfirmasi alat · ${fmtLatency(ack.latencyMs)}` }
          : { tone: 'warn', text: 'Terkirim · menunggu konfirmasi alat' };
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

  // ---------- aksi timbangan ----------
  async function zeroScale() {
    if (zeroing) return;
    const ok = await confirmDialog(
      'Letakkan alas/tatakan kosong di atas timbangan, lalu nol-kan. Angkat semua ikan dan beban lain terlebih dahulu. Lanjutkan?',
      { ok: 'Nol-kan' },
    );
    if (!ok) return;
    zeroing = true;
    scaleMsg.dataset.tone = 'warn';
    scaleMsg.replaceChildren(el('span', { class: 'spinner' }), el('span', {}, 'Menunggu balasan alat…'));
    refresh();
    try {
      const ack = await tare();
      scaleMsg.dataset.tone = 'good';
      scaleMsg.replaceChildren(el('span', {}, `Timbangan sudah nol · ${fmtLatency(ack.latencyMs)}`));
      await refreshMeta();
    } catch (err) {
      scaleMsg.dataset.tone = 'danger';
      scaleMsg.replaceChildren(el('span', {}, err.message || 'Gagal menol-kan timbangan'));
    } finally {
      zeroing = false;
      refresh();
    }
  }

  // ---------- render ----------
  function refresh() {
    const v = deviceView();
    const st = statusInfo();
    fan.update(v, notes.fan);
    tec.update(v, notes.tec);

    // timbangan
    scaleValue.textContent = v.online && v.weight != null ? fmtKg(v.weight, 3).replace(' kg', '') : '—';
    const scaleState = v.hardwareStatus === 'HX711_ERROR' ? 'error'
      : !v.online ? 'offline'
        : v.scaleCalibrated === false ? 'uncal'
          : v.scaleCalibrated === true ? 'ok' : 'unknown';
    scalePill.dataset.tone = scaleState === 'ok' ? 'good' : scaleState === 'offline' ? 'neutral' : scaleState === 'unknown' ? 'neutral' : 'warn';
    scalePill.replaceChildren(icon('dot'),
      scaleState === 'ok' ? 'Siap'
        : scaleState === 'uncal' ? 'Belum dikalibrasi'
          : scaleState === 'error' ? 'HX711 error'
            : scaleState === 'offline' ? 'Offline' : 'Status belum diketahui');

    const blocked = Boolean(v.batch);
    tareBtn.disabled = !v.online || blocked || zeroing;
    scaleNote.textContent = !v.online
      ? 'Timbangan bisa dinolkan setelah alat terhubung.'
      : blocked
        ? `Tidak bisa menol-kan saat ${v.batch.product} sedang dikeringkan.`
        : v.scaleCalibrated === false
          ? 'Letakkan alas/tatakan kosong lalu tekan Nol-kan. Kalibrasi beban acuan ada di Pengaturan.'
          : 'Letakkan alas/tatakan kosong lalu tekan Nol-kan bila angka tidak kembali ke 0,000 kg.';
    if (!zeroing && !scaleMsg.textContent) {
      scaleMsg.dataset.tone = v.online ? 'neutral' : 'danger';
      scaleMsg.replaceChildren(el('span', {}, v.online ? 'Perintah tare menunggu balasan alat.' : 'Alat sedang offline.'));
    }

    if (!v.online) {
      safetyBody.replaceChildren(
        safetyRow('wifiOff', 'danger', 'Alat tidak terhubung', st.detail),
        safetyRow('cpu', 'neutral', 'Kontrol dinonaktifkan', 'Tombol kipas, TEC, dan timbangan aktif lagi setelah alat mengirim data.'));
      renderLog(v);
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
        v.online ? `${v.rssi ?? '—'} dBm · data ${fmtAgo(v.lastTelemetryAt)}` : st.detail));

    renderLog(v);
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
