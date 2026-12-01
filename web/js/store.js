// web/js/store.js — satu tempat data live dari MQTT + log perintah + notifikasi lokal.
import { on, getStatus, connect } from './transport.js';

const READ_KEY = 'biocure-read-events';
const MAX_EVENTS = 80;
const MAX_COMMANDS = 40;
const FRESH_MS = 8000;

export const store = {
  transport: getStatus(),
  telemetry: null,
  deviceState: null,
  config: null,
  presence: null,
  events: [],
  commands: [],
  history: [],
  notifications: [],
  unread: 0,
  lastMessageAt: null,
  deviceOnline: false,
  stale: true,
  loaded: false,
};

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => { for (const fn of listeners) { try { fn(store); } catch (e) { console.error(e); } } };

let readIds = new Set();
try { readIds = new Set(JSON.parse(localStorage.getItem(READ_KEY) || '[]')); } catch { /* mode privat */ }

function saveRead() {
  try { localStorage.setItem(READ_KEY, JSON.stringify([...readIds].slice(-400))); } catch { /* abaikan */ }
}

function recompute() {
  const age = store.telemetry?.ts ? Date.now() - store.telemetry.ts : Infinity;
  store.stale = age > FRESH_MS;
  store.deviceOnline = Boolean(store.presence?.online) && store.transport.state === 'online' && !store.stale;
  store.notifications = store.events.filter(isNotification);
  store.unread = store.notifications.filter((e) => !readIds.has(e.id)).length;
}

const NOTIF_TYPES = new Set(['target', 'sensor', 'network', 'system', 'batch', 'config']);
function isNotification(e) {
  return NOTIF_TYPES.has(e.type) && ['success', 'warn', 'danger'].includes(e.level);
}

function pushEvent(data) {
  const e = {
    id: data.id ?? `evt_${data.ts ?? Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ts: Number(data.ts) || Date.now(),
    type: data.type ?? 'info',
    level: data.level ?? 'info',
    title: data.title ?? 'Kejadian alat',
    body: data.body ?? null,
  };
  if (store.events.some((x) => x.id === e.id)) return;
  store.events = [e, ...store.events].slice(0, MAX_EVENTS);
}

function pushCommand(entry) {
  const i = store.commands.findIndex((c) => c.id === entry.id);
  if (i >= 0) store.commands[i] = { ...store.commands[i], ...entry };
  else store.commands = [entry, ...store.commands].slice(0, MAX_COMMANDS);
}

export function initStore() {
  on('status', (s) => {
    store.transport = s;
    recompute();
    emit();
  });
  on('message', ({ name, data, at }) => {
    store.lastMessageAt = at;
    if (name === 'telemetry') {
      store.telemetry = data;
      if (Number.isFinite(Number(data.weight))) {
        store.history.push({ ts: Number(data.ts) || at, w: Number(data.weight), t: data.temperature, rh: data.humidity });
        const cut = Date.now() - 2 * 3600e3;
        while (store.history.length && store.history[0].ts < cut) store.history.shift();
        if (store.history.length > 2400) store.history.splice(0, store.history.length - 2400);
      }
    }
    else if (name === 'state') store.deviceState = data;
    else if (name === 'config') store.config = data;
    else if (name === 'presence') store.presence = data;
    else if (name === 'event') pushEvent(data);
    recompute();
    emit();
  });
  on('command', (entry) => { pushCommand(entry); emit(); });
  on('ack', () => { recompute(); emit(); });
  connect();
  setInterval(() => { recompute(); emit(); }, 1000);
  store.loaded = true;
  emit();
}

export function markAllRead() {
  for (const e of store.notifications) readIds.add(e.id);
  saveRead();
  recompute();
  emit();
}

export function markRead(id) {
  readIds.add(id);
  saveRead();
  recompute();
  emit();
}

export const isReadEvent = (id) => readIds.has(id);

// ---------- turunan untuk tampilan ----------
export function deviceView() {
  const t = store.telemetry;
  const s = store.deviceState;
  const p = store.presence;
  return {
    online: store.deviceOnline,
    stale: store.stale,
    lastTelemetryAt: t?.ts ?? null,
    temperature: t?.temperature ?? null,
    humidity: t?.humidity ?? null,
    weight: t?.weight ?? null,
    fan: s?.fan ?? t?.fan ?? null,
    fanMode: s?.fanMode ?? t?.fanMode ?? 'AUTO',
    fanReason: s?.fanReason ?? t?.fanReason ?? null,
    tec: s?.tec ?? t?.tec ?? null,
    tecPWM: s?.tecPWM ?? t?.tecPWM ?? 0,
    tecPower: t?.tecPower ?? store.config?.tec?.power ?? 50,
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
    configVersion: s?.configVersion ?? store.config?.version ?? null,
    presence: p,
  };
}

export function statusInfo() {
  const online = store.deviceOnline;
  const state = store.transport.state;
  if (state === 'online' && online) return { state: 'online', tone: 'good', label: 'Alat online', detail: 'MQTT tersambung dan data mengalir' };
  if (state === 'connecting') return { state: 'connecting', tone: 'warn', label: 'Menyambung', detail: 'Menghubungkan ke broker MQTT' };
  if (state === 'online') return { state: 'waiting', tone: 'warn', label: 'Menunggu data', detail: 'Broker tersambung, data alat belum masuk' };
  return { state: 'offline', tone: 'danger', label: 'Terputus', detail: store.transport.error || 'Broker MQTT tidak terjangkau' };
}

export function fanReasonText(code, cfg = store.config) {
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
  return map[code] ?? (code ? code : 'Alasan belum dikirim alat');
}

export function tecReasonText(code, cfg = store.config) {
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
  return map[code] ?? (code ? code : 'Alasan belum dikirim alat');
}
