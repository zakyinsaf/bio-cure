// web/js/pages/pengaturan.js — ambang batas, info perangkat, dan tema.
import { el, toast } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo } from '../store.js';
import { runCommand, friendlyError } from '../commands.js';
import { fmtAgo, fmtDuration, fmtLatency } from '../format.js';
import { MQTT_URL } from '../config.js';
import { THEMES, getTheme, setTheme, onTheme } from '../theme.js';

export const title = 'Pengaturan';
export const eyebrow = 'Konfigurasi';

export function render(root) {
  let dirty = false;
  let busy = false;
  let lastVersion = null;
  let lastDevice = null;

  const feedback = el('div', { class: 'cmd-feedback' }, 'Menunggu konfigurasi dari alat…');
  const applyBtn = el('button', { class: 'btn primary', type: 'button', disabled: true, onclick: apply },
    icon('check'), 'Terapkan ke alat');
  const loadBtn = el('button', { class: 'btn', type: 'button', disabled: true, onclick: loadFromDevice },
    icon('refresh'), 'Muat dari alat');

  const intro = el('p', { class: 'page-intro' },
    'Pengaturan dikirim sebagai perintah MQTT. ',
    el('strong', {}, 'Alat harus membalas ack'),
    ' sebelum panel menganggap konfigurasi tersimpan di perangkat.');

  // ---------- field helper ----------
  function field({ id, label, hint, type = 'number', min, max, step = '1' }) {
    const isTime = type === 'time';
    const input = el('input', {
      id,
      type: isTime ? 'text' : type,
      min,
      max,
      step: type === 'number' ? step : undefined,
      inputmode: type === 'number' ? 'decimal' : isTime ? 'numeric' : undefined,
      maxlength: isTime ? '5' : undefined,
      placeholder: isTime ? '18:00' : undefined,
      disabled: true,
    });
    input.addEventListener('input', markDirty);
    const node = el('div', { class: 'field' },
      el('label', { for: id }, label),
      input,
      hint ? el('div', { class: 'hint' }, hint) : null);
    return { input, node };
  }

  const f = {
    humidityOn: field({ id: 'fan-humidity-on', label: 'Kelembapan nyala (%)', hint: 'Kipas menyala saat RH mencapai nilai ini.', min: 0, max: 100 }),
    humidityOff: field({ id: 'fan-humidity-off', label: 'Kelembapan mati (%)', hint: 'Kipas berhenti saat RH turun ke nilai ini.', min: 0, max: 100 }),
    humidityMinTemp: field({ id: 'fan-humidity-min-temp', label: 'Suhu minimum buang lembap (°C)', hint: 'Di bawah suhu ini, udara lembap tidak dibuang agar ruang tetap hangat.', min: 0, max: 80 }),
    tempOn: field({ id: 'fan-temp-on', label: 'Suhu kipas nyala (°C)', hint: 'Kipas menyala untuk membuang panas.', min: 0, max: 90 }),
    tempOff: field({ id: 'fan-temp-off', label: 'Suhu kipas mati (°C)', hint: 'Harus lebih rendah dari suhu nyala.', min: 0, max: 90 }),
    tempSafe: field({ id: 'fan-temp-safe', label: 'Batas aman (°C)', hint: 'Kipas dipaksa nyala dan TEC dikunci di atas nilai ini.', min: 0, max: 90 }),
    power: field({ id: 'tec-power', label: 'Daya TEC (%)', hint: 'PWM pemanas saat mode manual atau otomatis.', min: 0, max: 100 }),
    tecTempOn: field({ id: 'tec-temp-on', label: 'TEC nyala di bawah (°C)', min: 0, max: 90 }),
    tecTempOff: field({ id: 'tec-temp-off', label: 'TEC mati di atas (°C)', hint: 'Harus lebih tinggi dari suhu nyala TEC.', min: 0, max: 90 }),
    nightStart: field({ id: 'tec-night-start', label: 'Jam malam mulai', type: 'time' }),
    nightEnd: field({ id: 'tec-night-end', label: 'Jam malam selesai', type: 'time' }),
  };

  const nightToggle = el('input', { type: 'checkbox', disabled: true });
  nightToggle.addEventListener('change', markDirty);

  const fanCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'accent' }, icon('fan')),
      el('h2', {}, 'Kipas exhaust')),
    el('div', { class: 'field-grid' },
      f.humidityOn.node, f.humidityOff.node, f.humidityMinTemp.node,
      f.tempOn.node, f.tempOff.node, f.tempSafe.node),
    el('div', { class: 'wifi-help' }, 'Urutan aman: suhu kipas mati < suhu kipas nyala < batas aman. Kelembapan mati harus lebih rendah dari kelembapan nyala.'));

  const tecCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'heat' }, icon('flame')),
      el('h2', {}, 'Pemanas TEC')),
    el('div', { class: 'field-grid' }, f.power.node, f.tecTempOn.node, f.tecTempOff.node),
    el('div', { class: 'toggle-row' },
      el('div', { class: 'body' },
        el('div', { class: 'title' }, 'Hanya nyala malam'),
        el('div', { class: 'sub' }, 'Membatasi TEC pada jam malam agar ruang tidak terlalu panas saat siang.')),
      el('label', { class: 'switch' }, nightToggle, el('span'))),
    el('div', { class: 'field-grid' }, f.nightStart.node, f.nightEnd.node),
    el('div', { class: 'wifi-help' }, 'TEC juga dikunci otomatis saat sensor suhu error atau suhu melewati batas aman.'));

  const actions = el('section', { class: 'card span-2' },
    el('div', { class: 'row between wrap' },
      el('div', {},
        el('div', { class: 'section-title', style: 'font-size:15px' }, 'Terapkan konfigurasi'),
        el('div', { class: 'batch-sub' }, 'Panel menunggu balasan alat sebelum menandai pengaturan tersimpan.')),
      el('div', { class: 'settings-actions' }, loadBtn, applyBtn)),
    feedback);

  // ---------- info perangkat ----------
  const devicePill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const info = {};
  const kv = el('dl', { class: 'kv' });
  for (const [key, label] of [
    ['device', 'ID perangkat'], ['fw', 'Firmware'], ['ssid', 'WiFi'], ['ip', 'Alamat IP'],
    ['rssi', 'Sinyal'], ['uptime', 'Uptime'], ['version', 'Versi konfigurasi'],
    ['broker', 'Broker MQTT'], ['last', 'Data terakhir'],
  ]) {
    info[key] = el('dd', {}, '—');
    kv.append(el('dt', {}, label), info[key]);
  }
  info.broker.textContent = MQTT_URL.replace(/^wss?:\/\//, '');

  const deviceCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'info' }, icon('cpu')),
      el('h2', {}, 'Perangkat'),
      devicePill),
    kv);

  // ---------- tampilan / tema ----------
  const themeGrid = el('div', { class: 'theme-grid' });
  const themeButtons = {};
  for (const t of THEMES) {
    const btn = el('button', {
      class: 'theme-card', type: 'button', 'aria-pressed': String(getTheme() === t.id),
      onclick: () => { setTheme(t.id); syncTheme(); },
    },
      el('div', { class: 'theme-swatches' }, ...t.swatch.map((c) => el('span', { class: 'theme-swatch', style: `background:${c}` }))),
      el('div', { class: 'theme-meta' },
        el('span', { class: 'theme-name' }, t.name),
        el('span', { class: 'theme-scheme' }, t.scheme === 'auto' ? 'Ikut sistem' : t.scheme === 'dark' ? 'Gelap' : 'Terang')));
    themeButtons[t.id] = btn;
    themeGrid.append(btn);
  }
  function syncTheme() {
    for (const [id, btn] of Object.entries(themeButtons)) btn.setAttribute('aria-pressed', String(getTheme() === id));
  }

  const themeCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'accent' }, icon('sun')),
      el('h2', {}, 'Tampilan')),
    el('div', { class: 'stack-tight' },
      el('span', { class: 'k' }, 'Tema panel'),
      themeGrid),
    el('div', { class: 'wifi-help' }, 'Preferensi tema disimpan di browser ini, bukan di alat.'));

  // ---------- WiFi help ----------
  const wifiCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'info' }, icon('wifi')),
      el('h2', {}, 'Menyambungkan ESP32 ke WiFi')),
    el('div', { class: 'wifi-help' },
      el('p', {}, 'Saat alat belum punya WiFi, ESP32 membuka hotspot sendiri:'),
      el('p', { style: 'margin-top:8px' },
        '1. Sambungkan ponsel/laptop ke ', el('code', {}, 'BIO-CURE-Setup'),
        ' dengan sandi ', el('code', {}, 'biocure-setup'), '.'),
      el('p', {}, '2. Buka ', el('code', {}, 'http://192.168.4.1'), ' lalu pilih WiFi rumah dan masukkan sandi.'),
      el('p', {}, '3. Setelah tersambung, alat akan muncul di panel ini lewat MQTT.'),
      el('p', { style: 'margin-top:8px;color:var(--ink-3)' }, 'Panel ini tidak mengubah WiFi dari jarak jauh; pengaturan WiFi tetap dilakukan lewat hotspot alat.')));

  const aboutCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'warn' }, icon('flask')),
      el('h2', {}, 'Catatan tahap lokal')),
    el('p', { class: 'lead' },
      'Batch dan riwayat belum disimpan ke Supabase. Setelah alur kontrol dan ack alat disetujui, ',
      'transport MQTT dan penyimpanan akan diarahkan ke perangkat serta Supabase yang sebenarnya.'));

  const grid = el('div', { class: 'settings-grid' },
    fanCard, tecCard, actions, deviceCard, themeCard, wifiCard, aboutCard);
  root.append(intro, grid);

  // ---------- form helpers ----------
  const allInputs = Object.values(f).map((x) => x.input);

  function setEnabled(on) {
    for (const input of allInputs) input.disabled = !on;
    nightToggle.disabled = !on;
    applyBtn.disabled = !on || busy;
    loadBtn.disabled = !on || busy;
  }

  function markDirty() {
    dirty = true;
    setFeedback('warn', 'Perubahan belum dikirim ke alat.');
  }

  function setFeedback(tone, text, busyState = false) {
    feedback.replaceChildren(...(busyState ? [el('span', { class: 'spinner' })] : []), el('span', {}, text));
    feedback.dataset.tone = tone;
  }

  function readConfig() {
    return {
      fan: {
        humidityOn: Number(f.humidityOn.input.value),
        humidityOff: Number(f.humidityOff.input.value),
        humidityMinTemp: Number(f.humidityMinTemp.input.value),
        tempOn: Number(f.tempOn.input.value),
        tempOff: Number(f.tempOff.input.value),
        tempSafe: Number(f.tempSafe.input.value),
      },
      tec: {
        power: Number(f.power.input.value),
        tempOn: Number(f.tecTempOn.input.value),
        tempOff: Number(f.tecTempOff.input.value),
        nightOnly: nightToggle.checked,
        nightStart: f.nightStart.input.value,
        nightEnd: f.nightEnd.input.value,
      },
    };
  }

  function validate(c) {
    const fan = c.fan;
    const tec = c.tec;
    if (!(fan.humidityOn >= 0 && fan.humidityOn <= 100 && fan.humidityOff >= 0 && fan.humidityOff <= 100)) return 'Kelembapan harus 0–100%.';
    if (!(fan.humidityOff < fan.humidityOn)) return 'Kelembapan mati harus lebih kecil dari kelembapan nyala.';
    if (!(fan.tempOff < fan.tempOn && fan.tempOn < fan.tempSafe)) return 'Urutan suhu kipas: mati < nyala < batas aman.';
    if (!(fan.humidityMinTemp >= 0 && fan.humidityMinTemp < fan.tempOn)) return 'Suhu minimum buang lembap harus di bawah suhu buang panas.';
    if (!(tec.power >= 0 && tec.power <= 100)) return 'Daya TEC harus 0–100%.';
    if (!(tec.tempOn < tec.tempOff)) return 'Suhu TEC nyala harus lebih kecil dari suhu mati.';
    if (!(tec.tempOff <= Math.min(fan.tempSafe, 70))) return 'Suhu TEC mati melewati batas aman.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(tec.nightStart) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(tec.nightEnd)) return 'Jam malam harus berformat HH:MM.';
    return null;
  }

  function fill(cfg, announce = true) {
    if (!cfg?.fan || !cfg?.tec) return;
    f.humidityOn.input.value = cfg.fan.humidityOn;
    f.humidityOff.input.value = cfg.fan.humidityOff;
    f.humidityMinTemp.input.value = cfg.fan.humidityMinTemp;
    f.tempOn.input.value = cfg.fan.tempOn;
    f.tempOff.input.value = cfg.fan.tempOff;
    f.tempSafe.input.value = cfg.fan.tempSafe;
    f.power.input.value = cfg.tec.power;
    f.tecTempOn.input.value = cfg.tec.tempOn;
    f.tecTempOff.input.value = cfg.tec.tempOff;
    f.nightStart.input.value = cfg.tec.nightStart;
    f.nightEnd.input.value = cfg.tec.nightEnd;
    nightToggle.checked = Boolean(cfg.tec.nightOnly);
    dirty = false;
    if (announce) setFeedback('neutral', 'Form mengikuti konfigurasi terakhir dari alat.');
  }

  function apply() {
    if (busy) return;
    const cfg = readConfig();
    const err = validate(cfg);
    if (err) {
      setFeedback('danger', err);
      toast(err, { tone: 'danger' });
      return;
    }
    busy = true;
    setEnabled(false);
    setFeedback('warn', 'Mengirim pengaturan dan menunggu balasan alat…', true);

    runCommand('setConfig', cfg, { timeout: 4200, success: 'Pengaturan diterapkan alat' })
      .then((ack) => {
        dirty = false;
        setFeedback('good', `Dikonfirmasi alat · ${fmtLatency(ack.latencyMs)} · versi ${ack.applied?.configVersion ?? '—'}`);
      })
      .catch((e) => {
        setFeedback('danger', friendlyError(e));
      })
      .finally(() => {
        busy = false;
        setEnabled(deviceView().online);
      });
  }

  function loadFromDevice() {
    if (busy) return;
    busy = true;
    setEnabled(false);
    setFeedback('warn', 'Meminta konfigurasi terbaru dari alat…', true);

    runCommand('getStatus', {}, { timeout: 3000, success: 'Konfigurasi dimuat dari alat' })
      .then((ack) => {
        const cfg = ack.applied?.config;
        if (!cfg) throw new Error('Alat tidak mengirim konfigurasi.');
        fill(cfg, false);
        setFeedback('good', 'Konfigurasi terbaru diterima dari alat.');
      })
      .catch((e) => {
        setFeedback('danger', friendlyError(e));
      })
      .finally(() => {
        busy = false;
        setEnabled(deviceView().online);
      });
  }

  // ---------- render ----------
  function refresh() {
    const v = deviceView();
    const st = statusInfo();

    if (v.id !== lastDevice) {
      lastDevice = v.id;
      lastVersion = null;
      dirty = false;
    }

    devicePill.dataset.tone = st.tone;
    devicePill.replaceChildren(icon('dot'), st.label);
    info.device.textContent = v.id ?? '—';
    info.fw.textContent = v.fw ?? '—';
    info.ssid.textContent = v.ssid ?? '—';
    info.ip.textContent = v.ip ?? '—';
    info.rssi.textContent = v.rssi == null ? '—' : `${v.rssi} dBm`;
    info.uptime.textContent = v.uptime != null ? fmtDuration(v.uptime / 3600) : '—';
    info.version.textContent = v.configVersion == null ? '—' : String(v.configVersion);
    info.last.textContent = v.lastTelemetryAt ? fmtAgo(v.lastTelemetryAt) : '—';

    if (!v.hasConfig) {
      setEnabled(false);
      if (!busy) setFeedback('neutral', 'Menunggu konfigurasi dari alat…');
      return;
    }

    if (!dirty) {
      const version = v.config.version ?? null;
      if (version !== lastVersion) {
        lastVersion = version;
        fill(v.config, false);
        const tone = feedback.dataset.tone;
        if (!busy && tone !== 'good' && tone !== 'danger') {
          setFeedback('neutral', 'Form mengikuti konfigurasi terakhir dari alat.');
        }
      }
    }

    setEnabled(v.online);
    if (!v.online && !busy) {
      setFeedback('warn', 'Alat offline — pengaturan hanya bisa dibaca.');
    }
  }

  refresh();
  const off = onChange(refresh);
  const offTheme = onTheme(syncTheme);
  return () => { off(); offTheme(); };
}
