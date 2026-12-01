// web/js/pages/beranda.js — ringkasan alat + kontrol cepat kipas/TEC.
import { el } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo, store } from '../store.js';
import { fmtAgo, fmtDayClock, fmtDuration, fmtKg, fmtLatency, fmtNum, fmtPct, greeting } from '../format.js';
import { activityItems, createActuator, createBatchCard, createMetric } from '../components.js';
import { setFan, setTec } from '../commands.js';
import { openNotifications } from '../notifications.js';

export const title = 'Beranda';
export const eyebrow = 'Ringkasan';

export function render(root) {
  const notes = { fan: null, tec: null };
  const pending = { fan: false, tec: false };

  // ---------- hero ----------
  const heroPill = el('span', { class: 'pill', 'data-tone': 'good' }, icon('dot'), 'Alat online');
  const heroStatus = el('div', { class: 'hero-status' },
    heroPill,
    el('span', { class: 'pill plain' }, icon('flask'), 'Lab lokal'));
  const heroName = el('h2', { class: 'hero-name' }, 'BIO-CURE');
  const heroSub = el('p', { class: 'hero-sub' }, 'Menunggu data dari alat…');
  const factWeight = el('div', { class: 'v' }, '—');
  const factTarget = el('div', { class: 'v' }, '—');
  const factUptime = el('div', { class: 'v' }, '—');
  const heroFacts = el('div', { class: 'hero-facts' },
    el('div', { class: 'hero-fact' }, factWeight, el('div', { class: 's' }, 'Berat rak')),
    el('div', { class: 'hero-fact' }, factTarget, el('div', { class: 's' }, 'Target kering')),
    el('div', { class: 'hero-fact' }, factUptime, el('div', { class: 's' }, 'Uptime alat')));

  const dialValue = el('div', { class: 'dial-value' }, '—');
  const dialLabel = el('div', { class: 'dial-label' }, 'Suhu ruang');
  const dial = el('div', { class: 'dial' },
    el('div', { class: 'dial-center' }, dialValue, el('div', { class: 'dial-unit' }, '°C'), dialLabel));
  const dialLegend = el('div', { class: 'dial-legend' }, icon('thermo'), 'Batas aman 65 °C');
  const hero = el('section', { class: 'hero' },
    el('div', {}, heroStatus, heroName, heroSub, heroFacts),
    el('div', { class: 'dial-wrap' }, dial, dialLegend));

  // ---------- metrik ----------
  const mTemp = createMetric({ iconName: 'thermo', label: 'Suhu ruang', tone: 'heat' });
  const mHumidity = createMetric({ iconName: 'drop', label: 'Kelembapan', tone: 'info' });
  const mWeight = createMetric({ iconName: 'scale', label: 'Berat rak', tone: 'accent' });
  const mTarget = createMetric({ iconName: 'target', label: 'Target kering', tone: 'good' });
  const metrics = el('div', { class: 'metric-grid' }, mTemp.node, mHumidity.node, mWeight.node, mTarget.node);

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

  // ---------- batch + aktivitas ----------
  const batch = createBatchCard({ onOpenControl: () => { location.hash = '#/kontrol'; } });
  const activityBody = el('div');
  const activityCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('h2', {}, 'Aktivitas alat'),
      el('button', {
        class: 'btn small ghost', type: 'button',
        onclick: openNotifications,
      }, icon('bell'), 'Notifikasi')),
    activityBody);

  const conditionBody = el('div');
  const conditionCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('h2', {}, 'Kondisi alat')),
    conditionBody);

  const lower = el('div', { class: 'dash-grid' },
    el('div', { class: 'stack' }, batch.node),
    el('div', { class: 'stack' }, activityCard, conditionCard));

  root.append(hero, metrics, actuators, lower);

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

  let activityKey = '';

  function refresh() {
    const v = deviceView();
    const st = statusInfo();

    heroPill.dataset.tone = st.tone;
    heroPill.replaceChildren(icon('dot'), st.label);

    const b = v.batch;
    const target = b ? (Number(b.targetWeight) || (b.w0 * (1 - b.kaAwal / 100)) / (1 - b.kaTarget / 100)) : null;
    const progress = b && v.weight != null && target
      ? Math.max(0, Math.min(1, (b.w0 - v.weight) / (b.w0 - target)))
      : 0;

    heroName.textContent = b?.product || (v.online ? 'BIO-CURE siap' : 'BIO-CURE');
    heroSub.textContent = b
      ? `Batch #${b.id} · mulai ${fmtDayClock(b.startedAt)} · ${v.targetReached ? 'target sudah tercapai' : 'sedang mengering'}`
      : `${greeting()}. Rak kosong — isi rak lewat panel lab di halaman Kontrol.`;
    factWeight.textContent = v.weight == null ? '—' : fmtKg(v.weight, 2);
    factTarget.textContent = target ? fmtKg(target, 2) : '—';
    factUptime.textContent = v.uptime != null ? fmtDuration(v.uptime / 3600) : '—';

    const temp = v.temperature;
    const tempSafe = store.config?.fan?.tempSafe ?? 65;
    const tempOn = store.config?.fan?.tempOn ?? 55;
    dialValue.textContent = temp == null ? '—' : fmtNum(temp, 1);
    dial.style.setProperty('--p', String(temp == null ? 0 : Math.max(0, Math.min(100, (temp / 70) * 100))));
    dial.style.setProperty('--tone', temp != null && temp >= tempOn ? 'var(--heat)' : 'var(--accent)');
    dialLabel.textContent = v.sensorOk ? 'Suhu ruang' : 'Sensor error';
    dialLegend.lastChild.textContent = `Batas aman ${fmtNum(tempSafe, 0)} °C`;

    mTemp.update({
      value: v.temperature == null ? '—' : fmtNum(v.temperature, 1),
      unit: '°C',
      sub: `Kipas nyala ≥ ${fmtNum(store.config?.fan?.tempOn ?? 55, 0)} °C`,
    });
    mHumidity.update({
      value: v.humidity == null ? '—' : fmtNum(v.humidity, 1),
      unit: '%',
      sub: `Buang lembap ≥ ${fmtNum(store.config?.fan?.humidityOn ?? 65, 0)}%`,
    });
    mWeight.update({
      value: v.weight == null ? '—' : fmtNum(v.weight, 2),
      unit: 'kg',
      sub: b ? `Awal ${fmtKg(b.w0, 2)} · KA ${fmtNum(b.kaAwal, 0)}%` : 'Belum ada batch aktif',
    });
    mTarget.update({
      value: target ? fmtNum(target, 2) : '—',
      unit: target ? 'kg' : '',
      sub: b ? `Progres ${fmtPct(progress * 100, 0)} · ${v.targetReached ? 'tercapai' : 'berjalan'}` : 'Target dihitung saat rak diisi',
    });

    fan.update(v, notes.fan);
    tec.update(v, notes.tec);
    batch.update(v);

    const key = store.events.slice(0, 6).map((e) => e.id).join('|');
    if (key !== activityKey) {
      activityKey = key;
      activityBody.replaceChildren(activityItems(store.events, 6));
    }

    conditionBody.replaceChildren(
      conditionRow({
        iconName: v.sensorOk ? 'thermo' : 'alert',
        tone: v.sensorOk ? 'good' : 'danger',
        title: v.sensorOk ? 'Sensor suhu normal' : 'Sensor suhu error',
        sub: v.sensorOk ? 'Pembacaan DHT22 masuk ke panel' : 'Kipas dipaksa nyala dan TEC dikunci',
      }),
      conditionRow({
        iconName: v.online ? 'wifi' : 'wifiOff',
        tone: v.online ? 'good' : 'danger',
        title: v.online ? 'Terhubung ke alat' : 'Alat tidak terjangkau',
        sub: v.online
          ? `${v.ssid ?? 'WiFi alat'} · ${v.rssi == null ? 'RSSI —' : `${v.rssi} dBm`} · data ${fmtAgo(v.lastTelemetryAt)}`
          : st.detail,
      }),
      conditionRow({
        iconName: v.night ? 'moon' : 'sun',
        tone: v.night ? 'info' : 'warn',
        title: v.night ? 'Mode malam' : 'Mode siang',
        sub: store.config?.tec?.nightOnly
          ? (v.night ? 'TEC boleh menyala sesuai suhu' : 'TEC ditahan sampai jam malam')
          : 'Pembatasan malam dimatikan',
      }),
      conditionRow({
        iconName: v.safety.tecLocked || v.safety.fanForced ? 'alert' : 'checkCircle',
        tone: v.safety.tecLocked || v.safety.fanForced ? 'danger' : 'good',
        title: v.safety.tecLocked || v.safety.fanForced ? 'Pengaman aktif' : 'Tidak ada pengaman aktif',
        sub: v.safety.reason || 'Relay dan PWM dalam kendali normal',
      }));
  }

  function conditionRow({ iconName, tone, title, sub }) {
    return el('div', { class: 'safety-row' },
      el('div', { class: 'activity-dot', 'data-tone': tone }, icon(iconName)),
      el('div', { class: 'body' },
        el('div', { class: 'title' }, title),
        el('div', { class: 'sub' }, sub)));
  }

  refresh();
  const off = onChange(refresh);
  return () => off();
}
