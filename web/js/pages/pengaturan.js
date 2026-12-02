// web/js/pages/pengaturan.js — ambang batas, kalibrasi timbangan, info alat, tema.
import { el, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { deviceView, onChange, statusInfo, refreshMeta } from '../store.js';
import { setConfig, tare, calibrate, friendlyError } from '../commands.js';
import { currentUser, logout } from '../tb.js';
import { fmtAgo, fmtKg, fmtLatency } from '../format.js';
import { TB_URL } from '../config.js';
import { THEMES, getTheme, setTheme, onTheme } from '../theme.js';

export const title = 'Pengaturan';
export const eyebrow = 'Konfigurasi';

export function render(root) {
  let dirty = false;
  let busy = false;
  let calBusy = false;
  let lastVersion = null;
  let lastDevice = null;

  const feedback = el('div', { class: 'cmd-feedback' }, 'Menunggu konfigurasi dari alat…');
  const applyBtn = el('button', { class: 'btn primary', type: 'button', disabled: true, onclick: apply },
    icon('check'), 'Terapkan ke alat');
  const loadBtn = el('button', { class: 'btn', type: 'button', disabled: true, onclick: loadFromDevice },
    icon('refresh'), 'Muat dari alat');

  const intro = el('p', { class: 'page-intro' },
    'Pengaturan dikirim ke alat lewat atribut shared ThingsBoard. Panel menunggu ',
    el('strong', {}, 'appliedConfigVersion'),
    ' dari alat sebelum menandai pengaturan sudah diterima.');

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
    tempSafe: field({ id: 'fan-temp-safe', label: 'Batas aman (°C)', hint: 'Kipas dipaksa nyala dan TEC dikunci di atas nilai ini. Maksimal 70 °C.', min: 0, max: 70 }),
    power: field({ id: 'tec-power', label: 'Daya TEC (%)', hint: 'PWM pemanas saat mode manual atau otomatis.', min: 0, max: 100 }),
    tecTempOn: field({ id: 'tec-temp-on', label: 'TEC nyala di bawah (°C)', min: 0, max: 70 }),
    tecTempOff: field({ id: 'tec-temp-off', label: 'TEC mati di atas (°C)', hint: 'Harus lebih tinggi dari suhu nyala TEC.', min: 0, max: 70 }),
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
    el('div', { class: 'wifi-help' }, 'Urutan aman: suhu kipas mati < suhu kipas nyala < batas aman (maks. 70 °C). Kelembapan mati harus lebih rendah dari kelembapan nyala.'));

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

  // ---------- kalibrasi timbangan ----------
  const scaleValue = el('div', { class: 'scale-value' }, '—');
  const scalePill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const calMsg = el('div', { class: 'cmd-feedback' }, 'Letakkan alas/tatakan kosong di atas timbangan.');
  const gramInput = el('input', {
    id: 'cal-gram', type: 'number', inputmode: 'numeric', min: 50, step: 1, value: 1000,
    'aria-label': 'Berat beban acuan dalam gram',
  });
  const tareBtn = el('button', { class: 'btn primary', type: 'button', onclick: doTare },
    icon('scale'), 'Nol-kan sekarang');
  const calBtn = el('button', { class: 'btn', type: 'button', onclick: doCalibrate },
    icon('target'), 'Kalibrasi');
  const scaleNote = el('div', { class: 'wifi-help' },
    'Nol-kan menghapus berat alas/tatakan yang terpasang. Kalibrasi beban acuan hanya perlu bila angka timbangan masih jauh dari berat sebenarnya.');

  const calibrationCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'accent' }, icon('scale')),
      el('h2', {}, 'Kalibrasi timbangan'),
      scalePill),
    el('div', { class: 'scale-panel' },
      el('div', { class: 'scale-reading' },
        scaleValue,
        el('div', { class: 'scale-unit' }, 'kg')),
      el('div', { class: 'scale-steps' },
        el('div', { class: 'scale-step' },
          el('span', { class: 'n' }, '1'),
          el('div', { class: 'body' },
            el('div', { class: 'title' }, 'Alas/tatakan sudah terpasang'),
            el('div', { class: 'sub' }, 'Kosongkan rak, biarkan alas tetap di tempat, lalu nol-kan.'),
            tareBtn)),
        el('div', { class: 'scale-step' },
          el('span', { class: 'n' }, '2'),
          el('div', { class: 'body' },
            el('div', { class: 'title' }, 'Opsional: beban acuan'),
            el('div', { class: 'sub' }, 'Pakai benda yang beratnya pasti, mis. 1 kg gula.'),
            el('div', { class: 'gram-row' }, gramInput, el('span', { class: 'gram-unit' }, 'gram'), calBtn))))),
    calMsg,
    scaleNote);

  // ---------- info perangkat ----------
  const devicePill = el('span', { class: 'pill', 'data-tone': 'neutral' }, icon('dot'), 'Menunggu');
  const info = {};
  const kv = el('dl', { class: 'kv' });
  for (const [key, label] of [
    ['device', 'ID perangkat'], ['fw', 'Firmware'], ['scale', 'Timbangan'],
    ['weight', 'Bacaan timbangan'], ['rssi', 'Sinyal'], ['version', 'Versi konfigurasi'],
    ['platform', 'Platform'], ['last', 'Data terakhir'],
  ]) {
    info[key] = el('dd', {}, '—');
    kv.append(el('dt', {}, label), info[key]);
  }
  info.platform.textContent = TB_URL.replace(/^https?:\/\//, '');

  const deviceCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'info' }, icon('cpu')),
      el('h2', {}, 'Perangkat'),
      devicePill),
    kv);

  // ---------- akun ----------
  const user = currentUser();
  const accountCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'neutral' }, icon('cpu')),
      el('h2', {}, 'Akun')),
    el('div', { class: 'account-row' },
      el('div', {},
        el('div', { class: 'title' }, user?.name || 'Akun ThingsBoard'),
        el('div', { class: 'sub' }, user?.email || 'Masuk untuk memuat data alat')),
      el('button', {
        class: 'btn small danger', type: 'button',
        onclick: async () => {
          if (await confirmDialog('Keluar dari panel? Data alat berhenti dimuat sampai masuk lagi.', { ok: 'Keluar', danger: true })) logout();
        },
      }, icon('unlink'), 'Keluar')));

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
      el('p', {}, '3. Setelah tersambung, alat akan muncul di panel ini lewat ThingsBoard.'),
      el('p', { style: 'margin-top:8px;color:var(--ink-3)' }, 'Panel ini tidak mengubah WiFi dari jarak jauh; pengaturan WiFi tetap dilakukan lewat hotspot alat.')));

  const aboutCard = el('section', { class: 'card span-2' },
    el('div', { class: 'card-head' },
      el('div', { class: 'activity-dot', 'data-tone': 'warn' }, icon('flame')),
      el('h2', {}, 'Integrasi BIO-CURE v2')),
    el('p', { class: 'lead' },
      'Panel ini memakai perangkat, telemetri, atribut, dan RPC dari ThingsBoard yang sama dengan firmware BIO-CURE V2.1. ',
      'Kalibrasi dan tare dikirim langsung ke ESP32; hasilnya dikonfirmasi lewat balasan RPC dan atribut alat.'));

  const grid = el('div', { class: 'settings-grid' },
    fanCard, tecCard, actions, calibrationCard, deviceCard, accountCard, themeCard, wifiCard, aboutCard);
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
    if (!(fan.tempSafe <= 70)) return 'Batas aman maksimal 70 °C (batas keras firmware).';
    if (!(fan.humidityMinTemp >= 0 && fan.humidityMinTemp < fan.tempOn)) return 'Suhu minimum buang lembap harus di bawah suhu buang panas.';
    if (!(tec.power >= 0 && tec.power <= 100)) return 'Daya TEC harus 0–100%.';
    if (!(tec.tempOn < tec.tempOff)) return 'Suhu TEC nyala harus lebih kecil dari suhu mati.';
    if (!(tec.tempOff <= 70)) return 'Suhu TEC mati maksimal 70 °C (batas keras firmware).';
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

    setConfig(cfg)
      .then((ack) => {
        dirty = false;
        const version = ack.applied?.appliedConfigVersion ?? ack.applied?.configVersion ?? '—';
        setFeedback(ack.confirmed ? 'good' : 'warn',
          ack.confirmed
            ? `Dikonfirmasi alat · ${fmtLatency(ack.latencyMs)} · versi ${version}`
            : 'Tersimpan di ThingsBoard, menunggu konfirmasi alat.');
        fill(deviceView().config, false);
      })
      .catch((e) => {
        setFeedback('danger', friendlyError(e));
      })
      .finally(() => {
        busy = false;
        setEnabled(deviceView().online);
      });
  }

  async function loadFromDevice() {
    if (busy) return;
    busy = true;
    setEnabled(false);
    setFeedback('warn', 'Memuat konfigurasi terbaru dari ThingsBoard…', true);
    try {
      await refreshMeta();
      const cfg = deviceView().config;
      if (!cfg?.fan || !cfg?.tec) throw new Error('Alat belum mengirim konfigurasi.');
      fill(cfg, false);
      setFeedback('good', 'Konfigurasi terbaru diterima dari alat.');
    } catch (e) {
      setFeedback('danger', friendlyError(e));
    } finally {
      busy = false;
      setEnabled(deviceView().online);
    }
  }

  // ---------- aksi kalibrasi ----------
  function calStatus(tone, text, spinner = false) {
    calMsg.dataset.tone = tone;
    calMsg.replaceChildren(...(spinner ? [el('span', { class: 'spinner' })] : []), el('span', {}, text));
  }

  async function doTare() {
    if (calBusy) return;
    const ok = await confirmDialog(
      'Letakkan alas/tatakan kosong di atas timbangan, lalu nol-kan. Angkat semua ikan dan beban lain terlebih dahulu. Lanjutkan?',
      { ok: 'Nol-kan' },
    );
    if (!ok) return;
    calBusy = true;
    calStatus('warn', 'Menunggu balasan alat…', true);
    refreshCalibration(deviceView());
    try {
      const ack = await tare();
      await refreshMeta();
      calStatus('good', `Timbangan sudah nol · ${fmtLatency(ack.latencyMs)}`);
    } catch (e) {
      calStatus('danger', friendlyError(e));
    } finally {
      calBusy = false;
      refreshCalibration(deviceView());
    }
  }

  async function doCalibrate() {
    if (calBusy) return;
    const gram = Number(gramInput.value);
    if (!(gram >= 50)) {
      calStatus('danger', 'Berat acuan minimal 50 gram.');
      return;
    }
    const ok = await confirmDialog(
      `Letakkan beban ${gram} gram di tengah timbangan, lalu kalibrasi? Angka timbangan akan disesuaikan dengan berat ini.`,
      { ok: 'Kalibrasi' },
    );
    if (!ok) return;
    calBusy = true;
    calStatus('warn', 'Menunggu balasan alat…', true);
    refreshCalibration(deviceView());
    try {
      const ack = await calibrate(gram);
      await refreshMeta();
      calStatus('good', `Kalibrasi ${gram} g tersimpan · ${fmtLatency(ack.latencyMs)}`);
    } catch (e) {
      calStatus('danger', friendlyError(e));
    } finally {
      calBusy = false;
      refreshCalibration(deviceView());
    }
  }

  function refreshCalibration(v) {
    scaleValue.textContent = v.online && v.weight != null ? fmtKg(v.weight, 3).replace(' kg', '') : '—';
    const state = v.hardwareStatus === 'HX711_ERROR' ? 'error'
      : !v.online ? 'offline'
        : v.scaleCalibrated === false ? 'uncal'
          : v.scaleCalibrated === true ? 'ok' : 'unknown';
    scalePill.dataset.tone = state === 'ok' ? 'good' : state === 'uncal' || state === 'error' ? 'warn' : 'neutral';
    scalePill.replaceChildren(icon('dot'),
      state === 'ok' ? 'Sudah dikalibrasi'
        : state === 'uncal' ? 'Belum dikalibrasi'
          : state === 'error' ? 'HX711 error'
            : state === 'offline' ? 'Offline' : 'Status belum diketahui');

    const blocked = Boolean(v.batch);
    tareBtn.disabled = !v.online || blocked || calBusy;
    calBtn.disabled = !v.online || blocked || calBusy;
    gramInput.disabled = !v.online || blocked || calBusy;

    if (!calBusy && !calMsg.textContent) {
      calStatus(v.online ? 'neutral' : 'danger',
        v.online ? 'Letakkan alas/tatakan kosong di atas timbangan.' : 'Alat sedang offline.');
    }
    if (blocked) {
      scaleNote.textContent = `Tidak bisa menol-kan atau mengkalibrasi saat ${v.batch.product} sedang dikeringkan.`;
    } else if (v.hardwareStatus === 'HX711_ERROR') {
      scaleNote.textContent = 'HX711 tidak terbaca. Periksa kabel dan sambungan load cell, lalu nyalakan ulang alat.';
    } else {
      scaleNote.textContent = 'Nol-kan menghapus berat alas/tatakan yang terpasang. Kalibrasi beban acuan hanya perlu bila angka timbangan masih jauh dari berat sebenarnya.';
    }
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
    info.scale.textContent = v.scaleCalibrated === true ? 'Sudah dikalibrasi'
      : v.scaleCalibrated === false ? 'Belum dikalibrasi'
        : v.hardwareStatus === 'HX711_ERROR' ? 'HX711 tidak terbaca' : '—';
    info.weight.textContent = v.online && v.weight != null ? fmtKg(v.weight, 3) : '—';
    info.rssi.textContent = v.rssi == null ? '—' : `${v.rssi} dBm`;
    info.version.textContent = v.configVersion == null ? '—' : String(v.configVersion);
    info.last.textContent = v.lastTelemetryAt ? fmtAgo(v.lastTelemetryAt) : '—';

    refreshCalibration(v);

    if (!v.hasConfig) {
      setEnabled(false);
      if (!busy) setFeedback('neutral', v.online ? 'Menunggu konfigurasi dari alat…' : 'Menunggu alat terhubung…');
      return;
    }

    if (!dirty) {
      const version = v.config?.version ?? null;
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
