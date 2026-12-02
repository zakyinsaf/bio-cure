// web/js/store.js — data banyak perangkat BIO-CURE v2 dari ThingsBoard.
//  • daftar alat ditemukan dari akun ThingsBoard
//  • telemetri, atribut shared/client/server, batch, dan alarm diambil berkala
//  • status online mengikuti atribut server `active`; data dianggap segar bila
//    telemetri terakhir tidak lebih tua dari 35 detik (alat mengirim tiap 10 dtk)
import {
  tb, TbError, isLoggedIn, logout, discoverDevices,
} from './tb.js';
import { deviceLabel } from './config.js';

const READ_KEY = 'biocure-read-events';
const ACTIVE_KEY = 'biocure-active-device';
const MAX_EVENTS = 120;
const MAX_COMMANDS = 60;
const FRESH_MS = 35e3;
const LIVE_MS = 6 * 3600e3;
const LIVE_KEYS = [
  'temperature', 'humidity', 'activeHumidity', 'weight', 'rawWeight',
  'fan', 'fanState', 'fanReason', 'tec', 'tecState', 'tecPWM', 'tecReason',
  'tecMode', 'tecOverTemperature', 'wifiRSSI', 'targetReached',
];

export const store = {
  transport: { state: 'starting', since: Date.now(), error: null },
  devices: {},
  deviceOrder: [],
  activeId: null,
  notifications: [],
  unread: 0,
  loaded: false,
  apiError: null,
  user: null,
};

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => {
  for (const fn of listeners) {
    try { fn(store); } catch (e) { console.error('[store] listener:', e); }
  }
};

let readIds = new Set();
try { readIds = new Set(JSON.parse(localStorage.getItem(READ_KEY) || '[]')); } catch { /* mode privat */ }

function saveRead() {
  try { localStorage.setItem(READ_KEY, JSON.stringify([...readIds].slice(-600))); } catch { /* abaikan */ }
}
function saveActive() {
  try {
    if (store.activeId) localStorage.setItem(ACTIVE_KEY, store.activeId);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch { /* abaikan */ }
}
function savedActive() {
  try { return localStorage.getItem(ACTIVE_KEY); } catch { return null; }
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => (v == null ? null : v === true || v === 'true' || Number(v) >= 0.5);

// Satuan berat yang dikirim alat. Firmware V2.0 mengirim gram; V2.1 kg.
export function weightUnit(device) {
  const c = device?.client ?? {};
  const unit = String(c.weightUnit ?? '').trim().toLowerCase();
  if (unit === 'g' || unit === 'kg') return unit;
  return /^2\.0(\.|$)/.test(String(c.firmwareVersion ?? '').trim()) ? 'g' : 'kg';
}

export function toKg(v, unit = 'kg') {
  const n = num(v);
  return n == null ? null : unit === 'g' ? n / 1000 : n;
}

// ---------- registry perangkat ----------
function newDevice(id, name = '') {
  return {
    id,
    name: deviceLabel(id, name),
    telemetry: null,
    lastTelemetryAt: null,
    server: {},
    shared: {},
    client: {},
    lastSeen: null,
    online: false,
    stale: true,
    batches: [],
    batch: null,
    alarms: [],
    events: [],
    commands: [],
    history: [],
    batchCache: new Map(),
    error: null,
    _onlineKnown: false,
    _prev: null,
    _metaBusy: false,
    _latestBusy: false,
    _busy: false,
  };
}

function ensureDevice(id, name = '') {
  if (!store.devices[id]) store.devices[id] = newDevice(id, name);
  else if (name) store.devices[id].name = deviceLabel(id, name);
  return store.devices[id];
}

const NOTIF_TYPES = new Set(['target', 'sensor', 'network', 'system', 'batch', 'config', 'command', 'scale']);
const isNotification = (e) => NOTIF_TYPES.has(e.type) && ['success', 'warn', 'danger', 'info'].includes(e.level);

function isFresh(d) {
  return d.lastTelemetryAt != null && Date.now() - d.lastTelemetryAt <= FRESH_MS;
}

function setTransport(state, error = null) {
  store.transport = { state, since: Date.now(), error };
  if (state === 'online') store.apiError = null;
}

function handleError(e) {
  if (e instanceof TbError && e.status === 401) {
    logout();
    return;
  }
  const msg = e?.status === 0
    ? 'Tidak bisa terhubung ke ThingsBoard. Periksa internet.'
    : (e?.message || 'Gagal mengambil data ThingsBoard');
  store.apiError = msg;
  setTransport('offline', msg);
  console.warn('[store]', e);
}

function recompute() {
  const all = [];
  for (const d of Object.values(store.devices)) {
    d.stale = !isFresh(d);
    const active = d.server?.active;
    d.online = active === true || (active == null && isFresh(d));

    if (d._onlineKnown && d._wasOnline !== d.online) {
      pushEvent(d, {
        ts: Date.now(),
        type: 'network',
        level: d.online ? 'success' : 'warn',
        title: d.online ? `${d.name} terhubung` : `${d.name} tidak terhubung`,
        body: d.online ? 'Alat kembali mengirim data ke ThingsBoard.' : 'Periksa daya dan koneksi WiFi alat.',
      });
    }
    d._onlineKnown = true;
    d._wasOnline = d.online;

    for (const e of d.events) {
      all.push({ ...e, uid: `${d.id}::${e.id}`, deviceId: d.id, deviceName: d.name });
    }
  }
  all.sort((a, b) => b.ts - a.ts);
  store.notifications = all.filter(isNotification).slice(0, MAX_EVENTS);
  store.unread = store.notifications.filter((e) => !readIds.has(e.uid)).length;

  const ids = store.deviceOrder.filter((id) => store.devices[id]);
  if (!store.activeId || !store.devices[store.activeId]) {
    const online = ids.find((id) => store.devices[id].online);
    store.activeId = online ?? ids[0] ?? null;
    saveActive();
  }
}

function pushEvent(device, data) {
  const e = {
    id: data.id ?? `local_${device.id}_${data.type}_${data.ts ?? Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    ts: Number(data.ts) || Date.now(),
    type: data.type ?? 'info',
    level: data.level ?? 'info',
    title: data.title ?? 'Kejadian alat',
    body: data.body ?? null,
  };
  if (device.events.some((x) => x.id === e.id)) return;
  device.events = [e, ...device.events]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_EVENTS);
}

// ---------- pembacaan data ----------
function toRow(ts, v, unit) {
  return {
    ts: new Date(ts).toISOString(),
    t: num(v.temperature),
    rh: num(v.humidity),
    w: toKg(v.weight, unit),
    fan: v.fan != null ? bool(v.fan) : bool(v.fanState),
    tec: v.tec != null ? bool(v.tec) : v.tecState != null ? bool(v.tecState) : null,
    tec_pwm: num(v.tecPWM),
  };
}

async function loadLatest(d, { history = false } = {}) {
  const l = await tb.latest(d.id, LIVE_KEYS);
  let ts = 0;
  for (const arr of Object.values(l ?? {})) {
    const p = arr?.[0];
    if (p && p.value != null && p.ts > ts) ts = p.ts;
  }
  if (!ts) return null;

  const v = {};
  for (const [k, arr] of Object.entries(l)) {
    const p = arr?.[0];
    if (p && p.value != null && ts - p.ts <= FRESH_MS) v[k] = p.value;
  }

  const prev = d.telemetry;
  d.telemetry = { ts, ...v };
  d.lastTelemetryAt = ts;
  detectTelemetryEvents(d, prev, d.telemetry);

  // Simpan baris live untuk grafik. Baris lama dipangkas agar memori tetap kecil.
  const unit = weightUnit(d);
  const last = d.history.at(-1);
  if (!last || ts > Date.parse(last.ts)) {
    d.history.push(toRow(ts, v, unit));
    const cut = Date.now() - LIVE_MS;
    while (d.history.length && Date.parse(d.history[0].ts) < cut) d.history.shift();
  }
  return d.telemetry;
}

async function loadMeta(d) {
  const [server, shared, client, alarms] = await Promise.all([
    tb.attributes(d.id, 'SERVER_SCOPE', ['active', 'lastActivityTime', 'bcBatches', 'bcProducts']),
    tb.attributes(d.id, 'SHARED_SCOPE'),
    tb.attributes(d.id, 'CLIENT_SCOPE'),
    tb.alarms(d.id, 40).catch(() => null),
  ]);
  d.server = server ?? {};
  d.shared = shared ?? {};
  d.client = client ?? {};
  d.lastSeen = num(server?.lastActivityTime) ?? d.lastSeen;
  d.batches = Array.isArray(server?.bcBatches) ? server.bcBatches : [];
  d.batch = d.batches.find((b) => b.status === 'running') ?? null;
  if (alarms) {
    d.alarms = Array.isArray(alarms.data) ? alarms.data : [];
    mergeAlarmEvents(d);
  }
  return d;
}

async function loadHistory(d, { force = false } = {}) {
  if (!force && d.historyAt && Date.now() - d.historyAt < 60e3) return d.history;
  const end = Date.now();
  const h = await tb.history(d.id, ['temperature', 'humidity', 'weight', 'fan', 'tec', 'tecPWM'], end - LIVE_MS, end, {
    interval: 60e3, agg: 'AVG', limit: 1000,
  });
  const unit = weightUnit(d);
  const byTs = new Map();
  for (const [k, arr] of Object.entries(h ?? {})) {
    for (const p of arr ?? []) {
      if (p.value == null) continue;
      const o = byTs.get(p.ts) ?? {};
      o[k] = p.value;
      byTs.set(p.ts, o);
    }
  }
  d.history = [...byTs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ts, v]) => toRow(ts, v, unit));
  d.historyAt = Date.now();
  return d.history;
}

function detectTelemetryEvents(d, prev, next) {
  if (!prev) return;
  if (!prev.targetReached && next.targetReached) {
    pushEvent(d, {
      ts: Date.now(), type: 'target', level: 'success',
      title: 'Target kering tercapai',
      body: 'Berat ikan sudah mencapai target batch yang berjalan.',
    });
  }
  const sensorNow = next.fanReason === 'sensor_error' || next.tecReason === 'sensor_error';
  const sensorPrev = prev.fanReason === 'sensor_error' || prev.tecReason === 'sensor_error';
  if (sensorNow && !sensorPrev) {
    pushEvent(d, {
      ts: Date.now(), type: 'sensor', level: 'danger',
      title: 'Sensor suhu error',
      body: 'Kipas dipaksa nyala dan TEC dikunci sampai sensor pulih.',
    });
  }
  const safetyNow = next.fanReason === 'safety' || next.tecReason === 'safety';
  const safetyPrev = prev.fanReason === 'safety' || prev.tecReason === 'safety';
  if (safetyNow && !safetyPrev) {
    pushEvent(d, {
      ts: Date.now(), type: 'system', level: 'danger',
      title: 'Pengaman suhu aktif',
      body: 'Suhu melewati batas aman. Kipas menyala dan TEC dikunci.',
    });
  }
}

const ALARM_TYPES = {
  sensor_error: { type: 'sensor', level: 'danger', title: 'Sensor error' },
  high_temperature: { type: 'system', level: 'danger', title: 'Suhu terlalu tinggi' },
  target_reached: { type: 'target', level: 'success', title: 'Target kering tercapai' },
  low_weight: { type: 'target', level: 'warn', title: 'Berat ikan menurun' },
  offline: { type: 'network', level: 'warn', title: 'Alat tidak terhubung' },
};

function mergeAlarmEvents(d) {
  for (const a of d.alarms) {
    const id = a?.id?.id ?? a?.id;
    if (!id || d.events.some((e) => e.id === id)) continue;
    const meta = ALARM_TYPES[a.type] ?? { type: 'system', level: 'warn', title: a.type || 'Peringatan alat' };
    const level = String(a.severity ?? '').toUpperCase() === 'CRITICAL' ? 'danger'
      : String(a.severity ?? '').toUpperCase() === 'WARNING' ? 'warn'
        : meta.level;
    pushEvent(d, {
      id,
      ts: a.createdTime,
      type: meta.type,
      level,
      title: meta.title,
      body: a.details?.message ?? a.details?.body ?? null,
    });
  }
}

// ---------- pemilihan perangkat ----------
export const getActiveId = () => store.activeId;

export function setActiveDevice(id) {
  if (!store.devices[id]) return;
  store.activeId = id;
  saveActive();
  recompute();
  emit();
  refreshMeta(id).catch(() => {});
  const d = store.devices[id];
  if (d && !d.historyAt) loadHistory(d).then(() => { recompute(); emit(); }).catch(() => {});
}

export function listDevices() {
  return store.deviceOrder
    .map((id) => store.devices[id])
    .filter(Boolean)
    .map((d) => ({
      id: d.id,
      name: d.name,
      online: d.online,
      stale: d.stale,
      telemetry: d.telemetry,
      lastMessageAt: d.lastTelemetryAt,
      scaleCalibrated: d.client?.scaleCalibrated,
      batch: d.batch,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

// ---------- notifikasi ----------
export function markAllRead() {
  for (const e of store.notifications) readIds.add(e.uid);
  saveRead();
  recompute();
  emit();
}
export function markRead(uid) {
  readIds.add(uid);
  saveRead();
  recompute();
  emit();
}
export const isReadEvent = (uid) => readIds.has(uid);

// ---------- perintah ----------
export function logCommand(entry) {
  const d = store.devices[entry.deviceId];
  if (!d) return;
  const i = d.commands.findIndex((c) => c.id === entry.id);
  if (i >= 0) d.commands[i] = { ...d.commands[i], ...entry };
  else d.commands = [entry, ...d.commands].slice(0, MAX_COMMANDS);
  emit();
}

// Gabungkan hasil RPC getStatus ke telemetri agar status aktuator cepat berubah.
export function applyStatus(deviceId, status) {
  const d = store.devices[deviceId];
  if (!d || !status) return;
  const next = { ...(d.telemetry ?? {}), ...status, ts: Date.now() };
  if (status.weight != null) next.weight = toKg(status.weight, weightUnit(d));
  if (status.tec == null && status.tecPWM != null) next.tec = Number(status.tecPWM) > 0;
  d.telemetry = next;
  d.lastTelemetryAt = Date.now();
  recompute();
  emit();
}

// ---------- turunan untuk tampilan ----------
const EMPTY_VIEW = {
  id: null,
  name: 'Belum ada alat',
  online: false,
  stale: true,
  hasData: false,
  hasConfig: false,
  lastTelemetryAt: null,
  lastSeen: null,
  temperature: null,
  humidity: null,
  activeHumidity: null,
  weight: null,
  rawWeight: null,
  fan: null,
  fanMode: 'AUTO',
  fanReason: null,
  tec: null,
  tecPWM: 0,
  tecPower: null,
  tecMode: 'AUTO',
  tecReason: null,
  sensorOk: true,
  safety: { fanForced: false, tecLocked: false, reason: null },
  rssi: null,
  uptime: null,
  fw: null,
  ip: null,
  ssid: null,
  night: false,
  batch: null,
  batches: [],
  targetReached: false,
  scaleCalibrated: null,
  hardwareStatus: null,
  configVersion: null,
  presence: null,
  config: null,
  shared: {},
  client: {},
  history: [],
  events: [],
  commands: [],
  error: null,
};

function settingsOf(d) {
  const s = d.shared ?? {};
  return {
    controlMode: String(s.controlMode ?? 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO',
    manualFanState: Boolean(s.manualFanState),
    humiditySource: String(s.humiditySource ?? 'SENSOR').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'SENSOR',
    manualHumidity: num(s.manualHumidity) ?? 50,
    humidityOn: num(s.humidityOn) ?? 65,
    humidityOff: num(s.humidityOff) ?? 55,
    humidityMinTemp: num(s.humidityMinTemp) ?? 35,
    tempOn: num(s.tempOn) ?? 55,
    tempOff: num(s.tempOff) ?? 50,
    tempSafe: num(s.tempSafe) ?? 65,
    tecMode: String(s.tecMode ?? 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO',
    tecManualState: Boolean(s.tecManualState),
    tecPower: num(s.tecPower) ?? 50,
    tecTempOn: num(s.tecTempOn) ?? 50,
    tecTempOff: num(s.tecTempOff) ?? 55,
    tecNightOnly: s.tecNightOnly !== false,
    tecNightStart: s.tecNightStart ?? '18:00',
    tecNightEnd: s.tecNightEnd ?? '06:00',
    configVersion: num(s.configVersion) ?? 0,
    batchActive: Boolean(s.batchActive),
    batchId: num(s.batchId) ?? 0,
    targetWeight: num(s.targetWeight) ?? 0,
  };
}

export function configOf(device) {
  const s = settingsOf(device);
  return {
    fan: {
      humidityOn: s.humidityOn,
      humidityOff: s.humidityOff,
      humidityMinTemp: s.humidityMinTemp,
      tempOn: s.tempOn,
      tempOff: s.tempOff,
      tempSafe: s.tempSafe,
    },
    tec: {
      power: s.tecPower,
      tempOn: s.tecTempOn,
      tempOff: s.tecTempOff,
      nightOnly: s.tecNightOnly,
      nightStart: s.tecNightStart,
      nightEnd: s.tecNightEnd,
    },
    version: s.configVersion,
    controlMode: s.controlMode,
    tecMode: s.tecMode,
  };
}

const WIB = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function minutesOf(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function wibMinutes() {
  const parts = WIB.formatToParts(new Date());
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hh * 60 + mm;
}

function isNight(cfg) {
  if (!cfg?.tec?.nightOnly) return false;
  const start = minutesOf(cfg.tec.nightStart);
  const end = minutesOf(cfg.tec.nightEnd);
  if (start == null || end == null) return false;
  const now = wibMinutes();
  if (start === end) return true;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

function batchOf(b) {
  if (!b) return null;
  return {
    id: b.id,
    product: b.product_name ?? b.product ?? 'Batch pengeringan',
    status: b.status,
    w0: num(b.w0),
    kaAwal: num(b.ka_awal),
    kaTarget: num(b.ka_target),
    targetWeight: num(b.w_target),
    startedAt: b.started_at ? Date.parse(b.started_at) : null,
    endedAt: b.ended_at ? Date.parse(b.ended_at) : null,
    reachedAt: b.reached_at ? Date.parse(b.reached_at) : null,
  };
}

export function deviceView(id = store.activeId) {
  const d = id ? store.devices[id] : null;
  if (!d) return EMPTY_VIEW;

  const t = d.telemetry ?? {};
  const cfg = configOf(d);
  const unit = weightUnit(d);
  const weight = toKg(t.weight, unit);
  const fan = t.fan != null ? bool(t.fan) : t.fanState != null ? bool(t.fanState) : null;
  const tecPWM = num(t.tecPWM);
  const tec = t.tec != null ? bool(t.tec) : t.tecState != null ? bool(t.tecState) : (tecPWM != null ? tecPWM > 0 : null);
  const fanMode = cfg.controlMode;
  const tecMode = String(t.tecMode ?? cfg.tecMode ?? 'AUTO').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
  const hasData = Boolean(d.telemetry);
  const sensorOk = !hasData || (!(t.fanReason === 'sensor_error' || t.tecReason === 'sensor_error')
    && t.temperature != null && t.humidity != null);
  const overTemp = bool(t.tecOverTemperature) === true;
  const fanForced = hasData && (t.fanReason === 'safety' || t.fanReason === 'sensor_error');
  const tecLocked = hasData && (t.tecReason === 'safety' || t.tecReason === 'sensor_error' || overTemp);
  const safetyReason = !hasData ? null : t.tecReason === 'safety' || t.fanReason === 'safety'
    ? `Suhu melewati batas aman ${cfg.fan.tempSafe} °C.`
    : t.fanReason === 'sensor_error' || t.tecReason === 'sensor_error'
      ? 'Sensor suhu error: kipas dipaksa nyala, TEC dikunci.'
      : overTemp ? 'TEC melewati batas suhu internal.' : null;

  const scaleCalibrated = d.client?.scaleCalibrated === true ? true
    : d.client?.scaleCalibrated === false ? false
      : null;

  return {
    id: d.id,
    name: d.name,
    online: Boolean(d.online),
    stale: Boolean(d.stale),
    hasData,
    hasConfig: Object.keys(d.shared ?? {}).length > 0 && d.shared?.controlMode != null,
    lastTelemetryAt: d.lastTelemetryAt ?? null,
    lastSeen: d.lastSeen ?? null,
    temperature: num(t.temperature),
    humidity: num(t.humidity),
    activeHumidity: num(t.activeHumidity),
    weight,
    rawWeight: num(t.rawWeight),
    fan,
    fanMode,
    fanReason: t.fanReason ?? null,
    tec,
    tecPWM,
    tecPower: cfg.tec.power,
    tecMode,
    tecReason: t.tecReason ?? null,
    sensorOk,
    safety: { fanForced, tecLocked, reason: safetyReason },
    rssi: num(t.wifiRSSI),
    uptime: null,
    fw: d.client?.firmwareVersion ?? null,
    ip: d.client?.ip ?? d.client?.ipAddress ?? null,
    ssid: d.client?.ssid ?? null,
    night: isNight(cfg),
    batch: batchOf(d.batch),
    batches: (d.batches ?? []).map(batchOf).filter(Boolean),
    targetReached: bool(t.targetReached) === true,
    scaleCalibrated,
    hardwareStatus: d.client?.hardwareStatus ?? null,
    configVersion: cfg.version,
    presence: null,
    config: cfg,
    shared: d.shared ?? {},
    client: d.client ?? {},
    history: d.history ?? [],
    events: d.events ?? [],
    commands: d.commands ?? [],
    error: d.error ?? null,
  };
}

export function statusInfo() {
  const d = store.activeId ? store.devices[store.activeId] : null;
  const state = store.transport.state;

  if (state === 'starting' || state === 'connecting') {
    return { state: 'connecting', tone: 'warn', label: 'Menyambung', detail: 'Menghubungkan ke ThingsBoard…' };
  }
  if (state === 'offline') {
    return { state: 'offline', tone: 'danger', label: 'Tidak terhubung', detail: store.transport.error || 'ThingsBoard tidak terjangkau' };
  }
  if (!d) {
    return { state: 'empty', tone: 'neutral', label: 'Belum ada alat', detail: 'Tidak ada perangkat BIO-CURE di akun ThingsBoard ini' };
  }
  if (d.online) {
    return { state: 'online', tone: 'good', label: 'Terhubung', detail: 'Data alat mengalir lewat ThingsBoard' };
  }
  if (d.server?.active === false) {
    return { state: 'offline', tone: 'danger', label: 'Alat offline', detail: 'Alat tidak mengirim data saat ini' };
  }
  if (d.telemetry && isFresh(d)) {
    return { state: 'waiting', tone: 'warn', label: 'Menunggu data', detail: 'Alat terdaftar tetapi data sensor belum masuk' };
  }
  return { state: 'offline', tone: 'danger', label: 'Alat offline', detail: 'Alat tidak mengirim data saat ini' };
}

export function fanReasonText(code, cfg = null) {
  const f = cfg?.fan ?? {};
  const n = (v) => String(v ?? '—').replace('.', ',');
  const map = {
    idle: 'Suhu dan kelembapan dalam batas',
    rh_high: `Membuang lembap · berhenti di RH ≤ ${n(f.humidityOff)}%`,
    rh_cold: `Udara lembap, tetapi ruang di bawah ${n(f.humidityMinTemp)} °C`,
    temp_high: `Membuang panas · berhenti di ≤ ${n(f.tempOff)} °C`,
    safety: `Pengaman suhu ≥ ${n(f.tempSafe)} °C`,
    manual_on: 'Manual: pengguna menyalakan kipas',
    manual_off: 'Manual: pengguna mematikan kipas',
    sensor_error: 'Sensor error · kipas dinyalakan untuk keamanan',
  };
  return map[code] ?? (code ? code : 'Menunggu data dari alat');
}

export function tecReasonText(code, cfg = null) {
  const t = cfg?.tec ?? {};
  const n = (v) => String(v ?? '—').replace('.', ',');
  const map = {
    temp_low: `Memanaskan sampai ${n(t.tempOff)} °C`,
    temp_ok: `Ruang cukup hangat · nyala bila ≤ ${n(t.tempOn)} °C`,
    no_batch: 'Tidak ada ikan yang dikeringkan',
    day: `Hanya malam (${t.nightStart ?? '18:00'}–${t.nightEnd ?? '06:00'})`,
    no_clock: 'Menunggu jam alat tersinkron',
    fan_hot: 'Ditahan karena kipas sedang membuang panas',
    safety: `Pengaman suhu ≥ ${n(t.tempOff)} °C`,
    sensor_error: 'Sensor suhu error · TEC dimatikan',
    manual_on: 'Manual: pengguna menyalakan TEC',
    manual_off: 'Manual: pengguna mematikan TEC',
  };
  return map[code] ?? (code ? code : 'Menunggu data dari alat');
}

// ---------- polling ----------
let timers = [];
let visibleHandler = null;

async function refreshDevice(d, { meta = false, latest = true, history = false } = {}) {
  if (!d) return;
  const jobs = [];
  // Kunci terpisah agar polling 5 dtk (telemetri) tidak membatalkan polling
  // 20 dtk (atribut/online). Keduanya boleh berjalan bersamaan.
  if (meta && !d._metaBusy) {
    d._metaBusy = true;
    jobs.push(loadMeta(d).finally(() => { d._metaBusy = false; }));
  }
  if (latest && !d._latestBusy) {
    d._latestBusy = true;
    jobs.push(loadLatest(d).finally(() => { d._latestBusy = false; }));
  }
  if (history) jobs.push(loadHistory(d, { force: true }));
  if (!jobs.length) return;
  try {
    await Promise.all(jobs);
    d.error = null;
  } catch (e) {
    d.error = e?.message ?? 'Gagal memuat alat';
    handleError(e);
  }
  recompute();
  emit();
}

async function pollActiveLatest() {
  if (document.hidden) return;
  const d = store.devices[store.activeId];
  if (!d) return;
  await refreshDevice(d, { latest: true });
}
async function pollActiveMeta() {
  if (document.hidden) return;
  const d = store.devices[store.activeId];
  if (!d) return;
  await refreshDevice(d, { meta: true, latest: true });
}
async function pollOthers() {
  if (document.hidden) return;
  const others = store.deviceOrder.filter((id) => id !== store.activeId).map((id) => store.devices[id]).filter(Boolean);
  await Promise.all(others.map((d) => refreshDevice(d, { meta: true, latest: true })));
}

function onVisible() {
  if (document.hidden) return;
  const d = store.devices[store.activeId];
  if (d) refreshDevice(d, { meta: true, latest: true, history: true });
  pollOthers();
}

function startTimers() {
  stopTimers();
  timers = [
    setInterval(pollActiveLatest, 5000),
    setInterval(pollActiveMeta, 20000),
    setInterval(pollOthers, 30000),
    setInterval(() => { recompute(); emit(); }, 1000),
  ];
  visibleHandler = onVisible;
  document.addEventListener('visibilitychange', visibleHandler);
}

function stopTimers() {
  timers.forEach(clearInterval);
  timers = [];
  if (visibleHandler) document.removeEventListener('visibilitychange', visibleHandler);
  visibleHandler = null;
}

// ---------- pemuatan awal ----------
async function loadDeviceList() {
  const list = await discoverDevices();
  const ids = list.map((x) => x.id);
  for (const item of list) ensureDevice(item.id, item.name);
  store.deviceOrder = ids;

  // Buang perangkat yang sudah tidak terlihat, kecuali fallback bawaan.
  for (const id of Object.keys(store.devices)) {
    if (!ids.includes(id)) delete store.devices[id];
  }

  const saved = savedActive();
  store.activeId = ids.includes(saved) ? saved : ids[0] ?? null;
  saveActive();
}

export async function initStore() {
  if (!isLoggedIn()) {
    store.loaded = false;
    emit();
    return;
  }

  stopTimers();
  setTransport('connecting', null);
  try {
    await loadDeviceList();
    const ids = store.deviceOrder;
    if (!ids.length) {
      setTransport('online', null);
      store.loaded = true;
      recompute();
      emit();
      startTimers();
      return;
    }

    const active = store.devices[store.activeId];
    if (active) {
      await refreshDevice(active, { meta: true, latest: true });
      await loadHistory(active, { force: true }).catch((e) => handleError(e));
      recompute();
      emit();
    }

    await Promise.all(ids
      .filter((id) => id !== store.activeId)
      .map((id) => refreshDevice(store.devices[id], { meta: true, latest: true })));

    setTransport('online', null);
    store.loaded = true;
    recompute();
    emit();
    startTimers();
  } catch (e) {
    handleError(e);
    store.loaded = true;
    emit();
  }
}

// Muat ulang daftar alat (tombol di laci perangkat).
export async function reloadDevices() {
  if (!isLoggedIn()) return;
  setTransport('connecting', null);
  try {
    await loadDeviceList();
    const active = store.devices[store.activeId];
    if (active) await refreshDevice(active, { meta: true, latest: true, history: true });
    setTransport('online', null);
    recompute();
    emit();
    if (!timers.length) startTimers();
  } catch (e) {
    handleError(e);
    emit();
  }
}

// Muat ulang status & atribut alat aktif (setelah pengguna mengubah sesuatu).
export async function refreshMeta(deviceId = store.activeId) {
  const d = store.devices[deviceId];
  if (!d) return;
  await refreshDevice(d, { meta: true, latest: true });
}

// Riwayat satu batch (untuk halaman Riwayat).
export async function loadBatchHistory(deviceId, batch) {
  const d = store.devices[deviceId];
  if (!d || !batch) return [];
  const cacheKey = String(batch.id);
  if (d.batchCache.has(cacheKey)) return d.batchCache.get(cacheKey);
  const start = batch.startedAt ?? (Date.now() - LIVE_MS);
  const end = batch.endedAt ?? Date.now();
  const h = await tb.history(d.id, ['temperature', 'humidity', 'weight'], start, end, {
    interval: 60e3, agg: 'AVG', limit: 1000,
  });
  const unit = weightUnit(d);
  const byTs = new Map();
  for (const [k, arr] of Object.entries(h ?? {})) {
    for (const p of arr ?? []) {
      if (p.value == null) continue;
      const o = byTs.get(p.ts) ?? {};
      o[k] = p.value;
      byTs.set(p.ts, o);
    }
  }
  const rows = [...byTs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ts, v]) => toRow(ts, v, unit));
  d.batchCache.set(cacheKey, rows);
  return rows;
}

export function stopStore() {
  stopTimers();
  for (const d of Object.values(store.devices)) {
    d._busy = false;
    d._metaBusy = false;
    d._latestBusy = false;
    d._onlineKnown = false;
  }
  Object.assign(store, {
    transport: { state: 'starting', since: Date.now(), error: null },
    devices: {},
    deviceOrder: [],
    activeId: null,
    notifications: [],
    unread: 0,
    loaded: false,
    apiError: null,
  });
  emit();
}
