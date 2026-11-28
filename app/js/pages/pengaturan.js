// app/js/pages/pengaturan.js — pengaturan ala menu HP: yang sering dipakai di atas, yang teknis di "Lanjutan"
import { tb, logout, currentUser } from '../tb.js';
import { saveSettings, DEFAULT_SETTINGS } from '../data.js';
import { store, onChange, refreshMeta, weightUnit } from '../store.js';
import { el, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { getThemeMode, setThemeMode } from '../theme.js';
import { fmtDayClock, fmtAgo, fmtNum, parseNum } from '../format.js';

const settingsOf = (device) => ({ ...DEFAULT_SETTINGS, ...(device?.shared ?? {}) });
const signal = (r) => (r == null ? null : r >= -60 ? 'sangat baik' : r >= -70 ? 'baik' : r >= -80 ? 'lemah' : 'sangat lemah');

function row({ iconName, tone, title, sub, href, onClick, danger }) {
  const subEl = el('p', { class: 'sub' }, sub ?? '');
  const tag = href ? 'a' : 'button';
  const node = el(tag, { class: `menu-row${danger ? ' danger' : ''}`, href, type: href ? null : 'button', onclick: onClick },
    el('span', { class: 'ico', 'data-tone': tone ?? 'accent' }, icon(iconName)),
    el('div', { class: 'body' }, el('p', { class: 'title' }, title), subEl),
    href ? icon('chevron') : null);
  return { node, sub: subEl };
}

function segmented(name, options, value, onChange) {
  const box = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': name, style: `grid-template-columns:repeat(${options.length},1fr)` });
  for (const [v, label, ic] of options) {
    box.append(el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === value }), ic ? icon(ic) : null, label));
  }
  box.addEventListener('change', (e) => onChange(e.target.value));
  return box;
}

// ---------------------------------------------------------------------------------------------
export function renderSettings(root) {
  // --- alat ---
  const status = row({ iconName: 'cpu', tone: 'info', title: 'Alat', sub: '' });
  const fanMode = el('div', { class: 'menu-block' },
    el('p', { class: 'title' }, 'Kipas pembuang udara'),
    el('p', { class: 'meta' }, 'Biarkan "Otomatis": alat menyalakan kipas sendiri saat ruang terlalu lembap atau panas.'));
  let fanSeg = null;
  const tecMode = el('div', { class: 'menu-block' },
    el('p', { class: 'title' }, 'Pemanas (TEC)'),
    el('p', { class: 'meta' }, 'Biarkan "Otomatis": pemanas menyala sendiri saat ruang terlalu dingin dan ada ikan yang dikeringkan.'));
  let tecSeg = null;
  const calib = row({ iconName: 'scale', tone: 'info', title: 'Kalibrasi timbangan', sub: '', href: '#/kalibrasi' });
  // --- ikan ---
  const fish = row({ iconName: 'fish', title: 'Jenis ikan', sub: 'Daftar ikan & target keringnya', href: '#/jenis-ikan' });
  // --- lanjutan ---
  const limits = row({ iconName: 'thermo', tone: 'serious', title: 'Batas suhu & kelembapan', sub: 'Kapan kipas menyala otomatis', href: '#/pengaturan/batas' });
  const heater = row({ iconName: 'flame', tone: 'serious', title: 'Pengaturan pemanas', sub: '', href: '#/pengaturan/pemanas' });
  const test = row({ iconName: 'drop', tone: 'neutral', title: 'Mode uji kipas', sub: '', href: '#/pengaturan/uji' });
  const info = row({ iconName: 'info', tone: 'neutral', title: 'Info alat', sub: 'Sinyal, versi, sinkronisasi', href: '#/pengaturan/info' });
  const restart = row({ iconName: 'restart', tone: 'neutral', title: 'Nyalakan ulang alat', sub: 'Bila alat terasa macet',
    onClick: async () => {
      if (!(await confirmDialog('Nyalakan ulang alat? Kipas berhenti beberapa detik.', 'Nyalakan ulang'))) return;
      try { const r = await tb.rpc('reboot', {}); toast(r?.result === 'ok' ? 'Alat sedang dinyalakan ulang' : 'Gagal'); } catch { toast('Alat tidak menjawab'); }
    } });
  // --- tampilan & akun ---
  const theme = el('div', { class: 'menu-block' }, el('p', { class: 'title' }, 'Tema'),
    segmented('theme', [['auto', 'Ikuti HP', 'auto'], ['light', 'Terang', 'sun'], ['dark', 'Gelap', 'moon']], getThemeMode(), setThemeMode));
  const user = currentUser();
  const account = row({ iconName: 'logout', tone: 'neutral', title: 'Keluar', sub: user ? `Masuk sebagai ${user.name}` : '', danger: true,
    onClick: async () => { if (await confirmDialog('Keluar dari aplikasi?', 'Keluar')) logout(); } });

  root.append(
    el('p', { class: 'group-label' }, 'Alat'), el('section', { class: 'card menu' }, status.node, fanMode, tecMode, calib.node),
    el('p', { class: 'group-label' }, 'Ikan'), el('section', { class: 'card menu' }, fish.node),
    el('p', { class: 'group-label' }, 'Lanjutan'), el('section', { class: 'card menu' }, limits.node, heater.node, test.node, info.node, restart.node),
    el('p', { class: 'group-label' }, 'Tampilan & akun'), el('section', { class: 'card menu' }, theme, account.node));

  function update({ device, latest, batch }) {
    const sh = settingsOf(device);
    const sig = signal(latest?.wifiRSSI);
    status.sub.textContent = !device ? 'Memuat…'
      : device.online ? `Online${sig ? ` · sinyal ${sig}` : ''}` : device.lastSeen ? `Tidak tersambung · terakhir ${fmtAgo(device.lastSeen)}` : 'Belum pernah tersambung';
    const mode = String(sh.controlMode).toUpperCase() === 'MANUAL' ? (sh.manualFanState ? 'on' : 'off') : 'auto';
    if (!fanSeg) {
      fanSeg = segmented('fan', [['auto', 'Otomatis'], ['on', 'Nyala'], ['off', 'Mati']], mode, async (v) => {
        try {
          await saveSettings(v === 'auto' ? { controlMode: 'AUTO' } : { controlMode: 'MANUAL', manualFanState: v === 'on' });
          toast(v === 'auto' ? 'Kipas otomatis' : v === 'on' ? 'Kipas dinyalakan' : 'Kipas dimatikan');
          await refreshMeta();
        } catch (e) { toast('Gagal: ' + e.message); }
      });
      fanMode.append(fanSeg);
    } else {
      for (const r of fanSeg.querySelectorAll('input')) r.checked = r.value === mode;
    }
    const tmode = String(sh.tecMode).toUpperCase() === 'MANUAL' ? (sh.tecManualState ? 'on' : 'off') : 'auto';
    if (!tecSeg) {
      tecSeg = segmented('tec', [['auto', 'Otomatis'], ['on', 'Nyala'], ['off', 'Mati']], tmode, async (v) => {
        try {
          await saveSettings(v === 'auto' ? { tecMode: 'AUTO' } : { tecMode: 'MANUAL', tecManualState: v === 'on' });
          toast(v === 'auto' ? 'Pemanas otomatis' : v === 'on' ? 'Pemanas dinyalakan' : 'Pemanas dimatikan');
          await refreshMeta();
        } catch (e) { toast('Gagal: ' + e.message); }
      });
      tecMode.append(tecSeg);
    } else {
      for (const r of tecSeg.querySelectorAll('input')) r.checked = r.value === tmode;
    }
    heater.sub.textContent = `Daya ${fmtNum(sh.tecPower, 0)}% · ${sh.tecNightOnly ? `hanya malam ${sh.tecNightStart}–${sh.tecNightEnd}` : 'siang & malam'}`;
    const cal = device?.client?.scaleCalibrated;
    calib.sub.textContent = batch ? 'Tidak bisa saat ikan sedang dikeringkan' : cal === true ? 'Sudah dikalibrasi ✓' : cal === false ? 'Belum dikalibrasi, lakukan sekali' : 'Supaya berat ikan terbaca benar';
    test.sub.textContent = String(sh.humiditySource).toUpperCase() === 'MANUAL' ? `AKTIF · kelembapan uji ${fmtNum(sh.manualHumidity, 0)}%` : 'Mati';
  }
  update(store);
  return onChange(update);
}

// ---------------------------------------------------------------------------------------------
const FIELDS = [
  ['humidityOn', 'Kipas nyala bila kelembapan ≥ (%)'],
  ['humidityOff', 'Kipas mati bila kelembapan ≤ (%)'],
  ['humidityMinTemp', 'Buang lembap hanya bila suhu ≥ (°C)'],
  ['tempOn', 'Kipas buang panas bila suhu ≥ (°C)'],
  ['tempOff', 'Berhenti buang panas bila suhu ≤ (°C)'],
  ['tempSafe', 'Batas aman: kipas selalu nyala bila suhu ≥ (°C)'],
];

export function validateThresholds(t) {
  for (const [k] of FIELDS) if (!Number.isFinite(t[k])) return 'Semua kolom wajib diisi angka.';
  if (!(t.humidityOff >= 0 && t.humidityOn <= 100)) return 'Kelembapan harus 0–100%.';
  if (!(t.humidityOff < t.humidityOn)) return 'Kelembapan "mati" harus lebih kecil dari kelembapan "nyala".';
  if (!(t.tempOff < t.tempOn && t.tempOn < t.tempSafe)) return 'Urutan suhu: berhenti buang panas < buang panas < batas aman.';
  if (!(t.humidityMinTemp >= 0 && t.humidityMinTemp < t.tempOn)) return 'Suhu minimum buang lembap harus di bawah suhu buang panas.';
  return null;
}

export function renderThresholds(root) {
  const inputs = {};
  const msg = el('p', { class: 'error', role: 'alert' });
  const save = el('button', { class: 'btn primary block', type: 'button' }, icon('check'), 'Simpan');
  const form = el('section', { class: 'card' },
    el('div', { class: 'grid2' }, FIELDS.map(([k, label]) => {
      inputs[k] = el('input', { id: `th-${k}`, type: 'number', step: '0.1', inputmode: 'decimal' });
      return el('div', {}, el('label', { for: `th-${k}` }, label), inputs[k]);
    })),
    el('button', { class: 'btn small ghost', type: 'button', onclick: () => fill(DEFAULT_SETTINGS) }, icon('restart'), 'Kembalikan ke nilai bawaan'));
  root.append(
    el('p', { class: 'page-intro' }, 'Biasanya tidak perlu diubah. Nilai bawaan sudah disesuaikan untuk pengeringan ikan asin.'),
    form, msg, el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, save)));
  const fill = (s) => { for (const [k] of FIELDS) inputs[k].value = s[k] ?? ''; };
  fill(settingsOf(store.device));
  save.addEventListener('click', async () => {
    const t = Object.fromEntries(FIELDS.map(([k]) => [k, parseNum(inputs[k].value)]));
    const err = validateThresholds(t);
    msg.textContent = err ?? '';
    if (err) return;
    save.disabled = true;
    try {
      await saveSettings(t);
      await refreshMeta();
      toast('Tersimpan & dikirim ke alat');
      location.hash = '#/pengaturan';
    } catch (e) {
      msg.textContent = 'Gagal menyimpan: ' + e.message;
      save.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------------------------------
export function renderTestMode(root) {
  const sh = settingsOf(store.device);
  const rh = el('input', { id: 'rh', class: 'big-input', type: 'number', inputmode: 'numeric', min: 0, max: 100, step: 1 });
  rh.value = sh.manualHumidity ?? 80;
  const active = String(sh.humiditySource).toUpperCase() === 'MANUAL';
  const msg = el('p', { class: 'error', role: 'alert' });
  const on = el('button', { class: 'btn primary block', type: 'button' }, icon('play'), active ? 'Perbarui nilai uji' : 'Aktifkan mode uji');
  const off = el('button', { class: 'btn ghost block', type: 'button', hidden: !active }, 'Matikan mode uji');
  root.append(
    el('section', { class: 'step' },
      el('div', { class: 'art-icon', 'data-tone': active ? 'warn' : 'accent' }, icon('drop')),
      el('h2', {}, active ? 'Mode uji sedang aktif' : 'Uji kipas tanpa menunggu udara lembap'),
      el('p', { class: 'lead' }, 'Alat memakai angka kelembapan di bawah sebagai pengganti sensor. Isi di atas batas nyala (mis. 80%) untuk melihat kipas menyala. Matikan lagi setelah selesai.'),
      el('label', { for: 'rh' }, 'Kelembapan uji (%)'), rh, msg),
    el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, on, off)));
  on.addEventListener('click', async () => {
    const v = parseNum(rh.value);
    if (!(v >= 0 && v <= 100)) { msg.textContent = 'Isi 0–100%.'; return; }
    try { await saveSettings({ humiditySource: 'MANUAL', manualHumidity: v }); await refreshMeta(); toast('Mode uji aktif'); location.hash = '#/pengaturan'; }
    catch (e) { msg.textContent = 'Gagal: ' + e.message; }
  });
  off.addEventListener('click', async () => {
    try { await saveSettings({ humiditySource: 'SENSOR' }); await refreshMeta(); toast('Kembali memakai sensor'); location.hash = '#/pengaturan'; }
    catch (e) { msg.textContent = 'Gagal: ' + e.message; }
  });
}

// ---------------------------------------------------------------------------------------------
export function renderDeviceInfo(root) {
  const kv = el('dl', { class: 'kv' });
  root.append(el('section', { class: 'card' }, kv),
    el('p', { class: 'page-intro' }, 'Informasi ini berguna saat memeriksa masalah alat bersama anggota kelompok.'));
  function update({ device, latest }) {
    if (!device) { kv.replaceChildren(el('dt', {}, 'Status'), el('dd', {}, 'Memuat…')); return; }
    const sh = settingsOf(device);
    const cl = device.client ?? {};
    const synced = cl.appliedConfigVersion != null && Number(cl.appliedConfigVersion) >= Number(sh.configVersion ?? 0);
    kv.replaceChildren(
      el('dt', {}, 'Status'), el('dd', {}, device.online ? 'Online' : 'Tidak tersambung'),
      el('dt', {}, 'Terakhir aktif'), el('dd', {}, device.lastSeen ? `${fmtDayClock(device.lastSeen)}` : '—'),
      el('dt', {}, 'Sinyal WiFi'), el('dd', {}, latest?.wifiRSSI != null ? `${latest.wifiRSSI} dBm (${signal(latest.wifiRSSI)})` : '—'),
      el('dt', {}, 'Pengaturan'), el('dd', {}, synced ? 'Sudah diterima alat' : device.online ? 'Menunggu alat…' : 'Dikirim saat alat online'),
      el('dt', {}, 'Timbangan'), el('dd', {}, cl.scaleCalibrated === true ? 'Sudah dikalibrasi' : cl.scaleCalibrated === false ? 'Belum dikalibrasi' : '—'),
      el('dt', {}, 'Bacaan timbangan'), el('dd', {}, latest?.weight != null ? `${fmtNum(latest.weight, 3)} kg` : '—'),
      el('dt', {}, 'Satuan berat dari alat'), el('dd', {}, weightUnit(device) === 'g' ? 'gram (ditampilkan dalam kg)' : 'kg'),
      el('dt', {}, 'Pemanas'), el('dd', {}, latest?.tecPWM != null ? (latest.tecPWM > 0 ? `Nyala ${latest.tecPWM}%` : 'Mati') : '—'),
      el('dt', {}, 'Versi program alat'), el('dd', {}, cl.firmwareVersion ?? '—'));
  }
  update(store);
  return onChange(update);
}

// ---------------------------------------------------------------------------------------------
const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function renderHeater(root) {
  const sh = settingsOf(store.device);
  const power = el('input', { id: 'tec-power', class: 'range', type: 'range', min: 0, max: 100, step: 5 });
  power.value = sh.tecPower;
  const powerVal = el('span', { class: 'badge', 'data-tone': 'serious' });
  const on = el('input', { id: 'tec-on', type: 'number', step: '0.5', inputmode: 'decimal' });
  const off = el('input', { id: 'tec-off', type: 'number', step: '0.5', inputmode: 'decimal' });
  on.value = sh.tecTempOn; off.value = sh.tecTempOff;
  const night = el('input', { id: 'tec-night', type: 'checkbox', class: 'check' });
  night.checked = Boolean(sh.tecNightOnly);
  const start = el('input', { id: 'tec-start', type: 'time' });
  const end = el('input', { id: 'tec-end', type: 'time' });
  start.value = sh.tecNightStart; end.value = sh.tecNightEnd;
  const times = el('div', { class: 'grid2' },
    el('div', {}, el('label', { for: 'tec-start' }, 'Mulai'), start),
    el('div', {}, el('label', { for: 'tec-end' }, 'Selesai'), end));
  const msg = el('p', { class: 'error', role: 'alert' });
  const save = el('button', { class: 'btn primary block', type: 'button' }, icon('check'), 'Simpan');
  const showPower = () => { powerVal.textContent = `${power.value}%`; };
  const showTimes = () => { times.hidden = !night.checked; };

  root.append(
    el('p', { class: 'page-intro' }, 'Pemanas TEC memakai banyak listrik dari baterai. Pakai seperlunya: bawaannya hanya menyala malam hari, '
      + 'saat ada ikan yang dikeringkan dan ruang terlalu dingin.'),
    el('section', { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', {}, 'Daya pemanas'), powerVal), power,
      el('p', { class: 'meta' }, 'Makin besar makin cepat panas, tapi baterai lebih cepat habis.')),
    el('section', { class: 'card' },
      el('h2', {}, 'Suhu ruang'),
      el('div', { class: 'grid2' },
        el('div', {}, el('label', { for: 'tec-on' }, 'Nyala bila suhu ≤ (°C)'), on),
        el('div', {}, el('label', { for: 'tec-off' }, 'Mati bila suhu ≥ (°C)'), off))),
    el('section', { class: 'card' },
      el('label', { class: 'toggle-row', for: 'tec-night' }, el('span', {}, el('span', { class: 'title' }, 'Hanya malam hari'),
        el('span', { class: 'meta' }, 'Siang hari ruang sudah dipanaskan matahari')), night),
      times),
    msg,
    el('div', { class: 'action-bar' }, el('div', { class: 'inner' }, save)));
  power.addEventListener('input', showPower);
  night.addEventListener('change', showTimes);
  showPower();
  showTimes();

  save.addEventListener('click', async () => {
    const v = { tecPower: Number(power.value), tecTempOn: parseNum(on.value), tecTempOff: parseNum(off.value),
      tecNightOnly: night.checked, tecNightStart: start.value, tecNightEnd: end.value };
    const safe = Math.min(Number(sh.tempSafe ?? 65), 70);
    const err = !(v.tecPower >= 0 && v.tecPower <= 100) ? 'Daya harus 0–100%.'
      : !(Number.isFinite(v.tecTempOn) && Number.isFinite(v.tecTempOff)) ? 'Isi kedua suhu.'
      : !(v.tecTempOn < v.tecTempOff) ? 'Suhu "nyala" harus lebih kecil dari suhu "mati".'
      : !(v.tecTempOff <= safe) ? `Suhu "mati" maksimal ${fmtNum(safe, 0)} °C (batas aman).`
      : !(hhmm(v.tecNightStart) && hhmm(v.tecNightEnd)) ? 'Isi jam mulai dan selesai.' : null;
    msg.textContent = err ?? '';
    if (err) return;
    save.disabled = true;
    try {
      await saveSettings(v);
      await refreshMeta();
      toast('Tersimpan & dikirim ke alat');
      location.hash = '#/pengaturan';
    } catch (e) {
      msg.textContent = 'Gagal menyimpan: ' + e.message;
      save.disabled = false;
    }
  });
}
