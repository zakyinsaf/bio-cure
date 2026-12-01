// web/js/store.js — data live banyak perangkat dari MQTT + notifikasi lokal.
import { on, getStatus, connect } from './transport.js';
import { deviceLabel } from './config.js';

const READ_KEY = 'biocure-read-events';
const ACTIVE_KEY = 'biocure-active-device';
const MAX_EVENTS = 120;
const MAX_COMMANDS = 60;
const FRESH_MS = 8000;

function newDevice(id) {
  return {
    id,
    name: deviceLabel(id),
    telemetry: null,
    deviceState: null,
    config: null,
    presence: null,
    events: [],
    history: [],
    commands: [],
    lastMessageAt: null,
    lastTelemetryAt: null,
    online: false,
    stale: true,
  };
}

export const store = {
  transport: getStatus(),
  devices: {},
  activeId: null,
  notifications: [],
  unread: 0,
  loaded: false,
};

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => { for (const fn of listeners) { try { fn(store); } catch (e) { console.error(e); } } };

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

function ensureDevice(id) {
  if (!store.devices[id]) store.devices[id] = newDevice(id);
  return store.devices[id];
}

const NOTIF_TYPES = new Set(['target', 'sensor', 'network', 'system', 'batch', 'config']);
const isNotification = (e) => NOTIF_TYPES.has(e.type) && ['success', 'warn', 'danger'].includes(e.level);

function isFresh(d) {
  const age = d.telemetry?.ts ? Date.now() - d.telemetry.ts : Infinity;
  return age <= FRESH_MS;
}

let activeFixTimer = null;

function pickActiveDevice() {
  const ids = Object.keys(store.devices);
  if (!ids.length) return;
  const online = ids.find((id) => store.devices[id].online);
  store.activeId = online ?? ids[0] ?? null;
  saveActive();
  recompute();
  emit();
}

function recompute() {
  const all = [];
  for (const d of Object.values(store.devices)) {
    d.stale = !isFresh(d);
    // Presence yang eksplisit offline menang. Bila perangkat belum mengirim
    // presence, telemetri segar tetap dianggap online.
    const presenceOnline = d.presence ? Boolean(d.presence.online) : true;
    d.online = presenceOnline && store.transport.state === 'online' && !d.stale;
    for (const e of d.events) {
      all.push({ ...e, uid: `${d.id}::${e.id}`, deviceId: d.id, deviceName: d.name });
    }
  }
  all.sort((a, b) => b.ts - a.ts);
  store.notifications = all.filter(isNotification).slice(0, MAX_EVENTS);
  store.unread = store.notifications.filter((e) => !readIds.has(e.uid)).length;

  const ids = Object.keys(store.devices);
  if (ids.length && (!store.activeId || !store.devices[store.activeId])) {
    if (!store.activeId) {
      pickActiveDevice();
    } else if (!activeFixTimer) {
      // Beri waktu perangkat lain mengirim retained message sebelum
      // memutuskan bahwa perangkat tersimpan benar-benar tidak ada.
      activeFixTimer = setTimeout(() => {
        activeFixTimer = null;
        if (!store.activeId || !store.devices[store.activeId]) pickActiveDevice();
      }, 900);
    }
  }
}

function pushEvent(device, data) {
  const e = {
    id: data.id ?? `evt_${data.ts ?? Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ts: Number(data.ts) || Date.now(),
    type: data.type ?? 'info',
    level: data.level ?? 'info',
    title: data.title ?? 'Kejadian alat',
    body: data.body ?? null,
  };
  if (device.events.some((x) => x.id === e.id)) return;
  device.events = [e, ...device.events].slice(0, MAX_EVENTS);
}

function pushCommand(device, entry) {
  const i = device.commands.findIndex((c) => c.id === entry.id);
  if (i >= 0) device.commands[i] = { ...device.commands[i], ...entry };
  else device.commands = [entry, ...device.commands].slice(0, MAX_COMMANDS);
}

export function initStore() {
  try {
    const saved = localStorage.getItem(ACTIVE_KEY);
    if (saved) store.activeId = saved;
  } catch { /* abaikan */ }

  on('status', (s) => {
    store.transport = s;
    recompute();
    emit();
  });

  on('message', ({ deviceId, name, data, at }) => {
    const d = ensureDevice(deviceId);
    d.lastMessageAt = at;

    if (name === 'telemetry') {
      d.telemetry = data;
      d.lastTelemetryAt = at;
      if (Number.isFinite(Number(data.weight))) {
        d.history.push({
          ts: Number(data.ts) || at,
          w: Number(data.weight),
          t: data.temperature,
          rh: data.humidity,
        });
        const cut = Date.now() - 2 * 3600e3;
        while (d.history.length && d.history[0].ts < cut) d.history.shift();
        if (d.history.length > 2400) d.history.splice(0, d.history.length - 2400);
      }
    } else if (name === 'state') d.deviceState = data;
    else if (name === 'config') d.config = data;
    else if (name === 'presence') d.presence = data;
    else if (name === 'event') pushEvent(d, data);

    recompute();
    emit();
  });

  on('command', (entry) => {
    if (!entry?.deviceId) return;
    pushCommand(ensureDevice(entry.deviceId), entry);
    emit();
  });

  on('ack', () => { recompute(); emit(); });

  connect();
  setInterval(() => { recompute(); emit(); }, 1000);
  store.loaded = true;
  emit();
}

// ---------- pilihan perangkat ----------
export function listDevices() {
  return Object.values(store.devices)
    .map((d) => ({
      id: d.id,
      name: d.name,
      online: d.online,
      stale: d.stale,
      presence: d.presence,
      telemetry: d.telemetry,
      lastMessageAt: d.lastMessageAt,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

export function setActiveDevice(id) {
  if (!store.devices[id]) return;
  store.activeId = id;
  saveActive();
  recompute();
  emit();
}

export const getActiveId = () => store.activeId;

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

// ---------- turunan untuk tampilan ----------
const EMPTY_VIEW = {
  id: null,
  name: 'Belum ada alat',
  online: false,
  stale: true,
  hasData: false,
  hasConfig: false,
  lastTelemetryAt: null,
  temperature: null,
  humidity: null,
  weight: null,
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
  night: null,
  batch: null,
  targetReached: false,
  configVersion: null,
  presence: null,
  config: null,
  history: [],
  events: [],
  commands: [],
};

export function deviceView(id = store.activeId) {
  const d = id ? store.devices[id] : null;
  if (!d) return EMPTY_VIEW;

  const t = d.telemetry;
  const s = d.deviceState;
  const p = d.presence;
  return {
    id: d.id,
    name: d.name,
    online: Boolean(d.online),
    stale: Boolean(d.stale),
    hasData: Boolean(t),
    hasConfig: Boolean(d.config?.fan && d.config?.tec),
    lastTelemetryAt: t?.ts ?? null,
    temperature: t?.temperature ?? null,
    humidity: t?.humidity ?? null,
    weight: t?.weight ?? null,
    fan: s?.fan ?? t?.fan ?? null,
    fanMode: s?.fanMode ?? t?.fanMode ?? 'AUTO',
    fanReason: s?.fanReason ?? t?.fanReason ?? null,
    tec: s?.tec ?? t?.tec ?? null,
    tecPWM: s?.tecPWM ?? t?.tecPWM ?? 0,
    tecPower: t?.tecPower ?? d.config?.tec?.power ?? null,
    tecMode: s?.tecMode ?? t?.tecMode ?? 'AUTO',
    tecReason: s?.tecReason ?? t?.tecReason ?? null,
    sensorOk: s?.sensorOk ?? t?.sensorOk ?? true,
    safety: s?.safety ?? { fanForced: false, tecLocked: false, reason: null },
    rssi: p?.rssi ?? t?.rssi ?? null,
    uptime: p?.uptime ?? t?.uptime ?? null,
    fw: p?.fw ?? t?.fw ?? null,
    ip: p?.ip ?? null,
    ssid: p?.ssid ?? null,
    night: t?.night ?? null,
    batch: t?.batch ?? null,
    targetReached: t?.targetReached ?? false,
    configVersion: s?.configVersion ?? d.config?.version ?? null,
    presence: p,
    config: d.config,
    history: d.history,
    events: d.events,
    commands: d.commands,
  };
}

export function statusInfo() {
  const d = store.activeId ? store.devices[store.activeId] : null;
  const state = store.transport.state;

  if (state === 'connecting') {
    return { state: 'connecting', tone: 'warn', label: 'Menyambung', detail: 'Menghubungkan ke broker MQTT' };
  }
  if (state === 'offline') {
    return { state: 'offline', tone: 'danger', label: 'Tidak terhubung', detail: store.transport.error || 'Broker MQTT tidak terjangkau' };
  }
  if (!d) {
    return { state: 'empty', tone: 'neutral', label: 'Belum ada alat', detail: 'Tidak ada alat yang mengirim data ke broker' };
  }
  if (d.online) {
    return { state: 'online', tone: 'good', label: 'Terhubung', detail: 'Data alat mengalir lewat MQTT' };
  }
  if (d.presence?.online && d.stale) {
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
    fan_hot: 'Ditahan karena kipas sedang membuang panas',
    safety: `Pengaman suhu ≥ ${n(t.tempSafe ?? 65)} °C`,
    sensor_error: 'Sensor suhu error · TEC dimatikan',
    manual_on: 'Manual: pengguna menyalakan TEC',
    manual_off: 'Manual: pengguna mematikan TEC',
  };
  return map[code] ?? (code ? code : 'Menunggu data dari alat');
}
