// web/js/pages/beranda.js — ringkasan alat + kontrol cepat kipas/TEC.
import { el, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo, refreshMeta } from '../store.js';
import { fmtDayClock, fmtKg, fmtLatency, fmtNum } from '../format.js';
import { createActuator, createBatchCard } from '../components.js';
import { setFan, setTec, tare } from '../commands.js';
import { IS_LOCAL } from '../config.js';

export const title = 'Beranda';
export const eyebrow = 'Ringkasan';

export function render(root) {
  const notes = { fan: null, tec: null };
  const pending = { fan: false, tec: false };
  let zeroing = false;

  // ---------- hero ----------
  const heroPill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const heroStatus = el('div', { class: 'hero-status' },
    heroPill,
    IS_LOCAL ? el('span', { class: 'pill plain' }, icon('cpu'), 'ThingsBoard lokal') : null);
  const heroName = el('h2', { class: 'hero-name' }, 'BIO-CURE');
  const heroSub = el('p', { class: 'hero-sub' }, 'Menunggu data dari alat…');
  const factWeight = el('div', { class: 'v' }, '—');
  const factTarget = el('div', { class: 'v' }, '—');
  const factSignal = el('div', { class: 'v' }, '—');
  const weightTare = el('button', {
    class: 'link-btn', type: 'button', hidden: true,
    title: 'Letakkan alas kosong lalu nol-kan timbangan',
    onclick: zeroScale,
  }, 'Nol-kan');
  const heroFacts = el('div', { class: 'hero-facts' },
    el('div', { class: 'hero-fact' }, factWeight, el('div', { class: 's' }, 'Berat rak'), weightTare),
    el('div', { class: 'hero-fact' }, factTarget, el('div', { class: 's' }, 'Target kering')),
    el('div', { class: 'hero-fact' }, factSignal, el('div', { class: 's' }, 'Sinyal alat')));

  const dialValue = el('div', { class: 'dial-value' }, '—');
  const dialLabel = el('div', { class: 'dial-label' }, 'Suhu ruang');
  const dial = el('div', { class: 'dial' },
    el('div', { class: 'dial-center' }, dialValue, el('div', { class: 'dial-unit' }, '°C'), dialLabel));
  const dialLegend = el('div', { class: 'dial-legend' }, icon('thermo'), el('span', {}, 'Batas aman —'));
  const hero = el('section', { class: 'hero' },
    el('div', {}, heroStatus, heroName, heroSub, heroFacts),
    el('div', { class: 'dial-wrap' }, dial, dialLegend));

  // ---------- strip status ringkas ----------
  const strip = el('div', { class: 'status-strip' });

  // ---------- banner pengaman / timbangan ----------
  const safetyBanner = el('div', { class: 'safety-banner' });
  safetyBanner.hidden = true;
  const scaleHint = el('div', { class: 'wifi-help' },
    icon('scale'),
    el('span', {},
      el('strong', {}, 'Timbangan belum dikalibrasi. '),
      'Letakkan alas/tatakan kosong lalu tekan Nol-kan, atau ',
      el('a', { href: '#/pengaturan' }, 'buka panduan kalibrasi'),
      '.'));
  scaleHint.hidden = true;

  // ---------- aktuator ----------
  const fan = createActuator({ kind: 'fan', onSet: (mode, state) => send('fan', mode, state) });
  const tec = createActuator({
    kind: 'tec',
    onSet: (mode, state) => send('tec', mode, state),
    onPower: (power) => {
      const v = deviceView();
      send('tec', v.tecMode, v.tec, power);
    },
  });
  const actuators = el('div', { class: 'act-grid' }, fan.node, tec.node);

  // ---------- batch ----------
  const batch = createBatchCard({ onOpenControl: () => { location.hash = '#/kontrol'; } });

  root.append(hero, strip, safetyBanner, scaleHint, actuators, batch.node);

  async function zeroScale() {
    if (zeroing) return;
    const ok = await confirmDialog(
      'Letakkan alas/tatakan kosong di atas timbangan, lalu nol-kan. Angkat semua ikan dan beban lain terlebih dahulu. Lanjutkan?',
      { ok: 'Nol-kan' },
    );
    if (!ok) return;
    zeroing = true;
    try {
      await tare();
      await refreshMeta();
    } catch { /* pesan sudah tampil */ } finally {
      zeroing = false;
    }
  }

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
          text: err.code === 'TIMEOUT'
            ? 'Alat tidak menjawab — status tidak diubah.'
            : 'Perintah gagal — status tidak diubah.',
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

  function chip(iconName, tone, text) {
    return el('span', { class: 'status-chip', 'data-tone': tone }, icon(iconName), text);
  }

  function refresh() {
    const v = deviceView();
    const st = statusInfo();

    heroPill.dataset.tone = st.tone;
    heroPill.replaceChildren(icon('dot'), st.label);

    const b = v.batch;
    const target = b?.targetWeight ?? null;

    heroName.textContent = b && v.online ? b.product : (v.id ? v.name : 'BIO-CURE');
    heroSub.textContent = b && v.online
      ? `Batch #${b.id} · mulai ${fmtDayClock(b.startedAt)} · ${v.targetReached ? 'target sudah tercapai' : 'sedang mengering'}`
      : v.online
        ? `${greeting()}. ${v.weight != null ? `Timbangan ${fmtKg(v.weight, 2)}.` : 'Alat siap.'}`
        : st.detail;
    factWeight.textContent = v.online && v.weight != null ? fmtKg(v.weight, 2) : '—';
    factTarget.textContent = v.online && target ? fmtKg(target, 2) : '—';
    factSignal.textContent = v.online && v.rssi != null ? `${v.rssi} dBm` : '—';
    weightTare.hidden = !(v.online && !b) || zeroing;
    weightTare.disabled = zeroing;

    const temp = v.online ? v.temperature : null;
    const tempSafe = v.config?.fan?.tempSafe ?? 65;
    const tempOn = v.config?.fan?.tempOn ?? 55;
    dialValue.textContent = temp == null ? '—' : fmtNum(temp, 1);
    dial.style.setProperty('--p', String(temp == null ? 0 : Math.max(0, Math.min(100, (temp / 70) * 100))));
    dial.style.setProperty('--tone', temp != null && temp >= tempOn ? 'var(--heat)' : 'var(--accent)');
    dialLabel.textContent = !v.online ? 'Tidak terhubung' : v.sensorOk ? 'Suhu ruang' : 'Sensor error';
    dialLegend.lastChild.textContent = `Batas aman ${fmtNum(tempSafe, 0)} °C`;

    // strip status
    if (v.online && v.hasData) {
      strip.hidden = false;
      const safetyActive = v.safety.tecLocked || v.safety.fanForced || !v.sensorOk;
      strip.replaceChildren(
        chip(v.sensorOk ? 'thermo' : 'alert', v.sensorOk ? 'good' : 'danger', v.sensorOk ? 'Sensor normal' : 'Sensor error'),
        chip(v.online ? 'wifi' : 'wifiOff', v.online ? 'good' : 'danger', v.online ? 'Terhubung' : 'Offline'),
        chip(v.night ? 'moon' : 'sun', v.night ? 'info' : 'neutral', v.night ? 'Mode malam' : 'Mode siang'),
        chip(safetyActive ? 'alert' : 'checkCircle', safetyActive ? 'danger' : 'good', safetyActive ? 'Pengaman aktif' : 'Aman'),
      );
    } else {
      strip.hidden = true;
      strip.replaceChildren();
    }

    // banner pengaman
    if (v.online && (v.sensorOk === false || v.safety.tecLocked || v.safety.fanForced)) {
      safetyBanner.hidden = false;
      safetyBanner.replaceChildren(
        icon('alert'),
        el('span', {}, el('strong', {}, 'Pengaman aktif'), ` — ${v.safety.reason || (v.sensorOk === false ? 'Sensor suhu error: kipas dinyalakan, TEC dikunci.' : 'Batas aman tercapai.')}`),
      );
    } else {
      safetyBanner.hidden = true;
    }

    scaleHint.hidden = !(v.online && v.scaleCalibrated === false && !b);

    fan.update(v, notes.fan);
    tec.update(v, notes.tec);
    batch.update(v);
  }

  refresh();
  const off = onChange(refresh);
  return () => off();
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23',
  }).format(Date.now()));
  if (h >= 4 && h < 11) return 'Selamat pagi';
  if (h >= 11 && h < 15) return 'Selamat siang';
  if (h >= 15 && h < 18) return 'Selamat sore';
  return 'Selamat malam';
}
