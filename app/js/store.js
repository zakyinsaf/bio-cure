// app/js/store.js — data bersama aplikasi, diperbarui berkala dari ThingsBoard
//  • tiap 5 detik : telemetri terbaru (suhu, RH, berat, kipas)
//  • tiap 30 detik: status perangkat, pengaturan, batch, jenis ikan, alarm
import { tb, isAcked } from './tb.js';
import { B_KEY, P_KEY, DEFAULT_PRODUCTS } from './data.js';
import { toast } from './ui.js';

// device: { online, lastSeen (ms), shared: {…}, client: {…} }
// live  : data 6 jam terakhir [{ ts (ISO), t, rh, w, fan, fan_ratio, fan_why, rssi, batch_id }]
// batch : batch yang sedang dikeringkan (maks. 1); queue: batch yang menunggu, urut waktu dibuat
export const store = {
  device: null, live: [], latest: null, batch: null, queue: [], batches: [], products: DEFAULT_PRODUCTS,
  alarms: [], unread: 0, apiError: null, loaded: false,
};
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => listeners.forEach((fn) => fn(store));

export const LIVE_KEYS = ['temperature', 'humidity', 'weight', 'fan', 'fanState', 'fanReason', 'tec', 'tecState', 'tecPWM', 'tecReason', 'wifiRSSI', 'targetReached'];
const LIVE_MS = 6 * 3600e3;
const FRESH_MS = 60e3;                 // nilai yang lebih tua dari 60 dtk tidak digabung ke baris terbaru
let timers = [];
let lastAlarmTs = null;

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => (v == null ? null : v === true || v === 'true' || Number(v) >= 0.5);

// Satuan berat yang dikirim alat. Firmware V2.0 kelompok mengirim gram (OLED "g").
// Firmware V2.1 mengirim kg dan atribut client weightUnit. Di dalam aplikasi berat selalu kg.
export function weightUnit(device = store.device) {
  const c = device?.client ?? {};
  const unit = String(c.weightUnit ?? '').trim().toLowerCase();
  if (unit === 'g' || unit === 'kg') return unit;
  return /^2\.0(\.|$)/.test(String(c.firmwareVersion ?? '').trim()) ? 'g' : 'kg';
}
export function toKg(v, unit = weightUnit()) {
  const n = num(v);
  return n == null ? null : unit === 'g' ? n / 1000 : n;
}

function toRow(ts, v) {
  return {
    ts: new Date(ts).toISOString(),
    t: num(v.temperature), rh: num(v.humidity), w: num(v.weight),
    fan: v.fan != null ? bool(v.fan) : bool(v.fanState), fan_ratio: num(v.fan ?? (v.fanState == null ? null : bool(v.fanState) ? 1 : 0)),
    fan_why: v.fanReason ?? null, rssi: num(v.wifiRSSI), batch_id: null,
    tec: v.tec != null ? bool(v.tec) : v.tecState != null ? bool(v.tecState) : null, tec_ratio: num(v.tec),
    tec_pwm: num(v.tecPWM), tec_why: v.tecReason ?? null,
  };
}

// tandai baris milik batch yang berjalan (berdasarkan waktu mulai)
function tagRows() {
  const b = store.batch;
  const start = b?.started_at ? Date.parse(b.started_at) : Infinity;
  for (const r of store.live) r.batch_id = b && Date.parse(r.ts) >= start ? b.id : null;
}

function setError(e) {
  const msg = e ? (e.status === 0 ? 'Tidak bisa terhubung ke ThingsBoard. Periksa internet HP.' : e.message) : null;
  if (msg !== store.apiError) { store.apiError = msg; emit(); }
}

// ---------- riwayat 6 jam (rata-rata per menit) ----------
function fetchHistory() {
  const end = Date.now();
  return tb.history(['temperature', 'humidity', 'weight', 'fan', 'tec'], end - LIVE_MS, end, { interval: 60e3, agg: 'AVG', limit: 1000 });
}

// dipanggil setelah atribut alat dimuat, supaya satuan berat sudah diketahui
function setHistory(h) {
  const byTs = new Map();
  for (const [k, arr] of Object.entries(h ?? {})) {
    for (const p of arr ?? []) {
      if (p.value == null) continue;
      const o = byTs.get(p.ts) ?? {};
      o[k] = k === 'weight' ? toKg(p.value) : p.value;
      byTs.set(p.ts, o);
    }
  }
  store.live = [...byTs.entries()].sort((a, b) => a[0] - b[0]).map(([ts, v]) => toRow(ts, v));
  tagRows();
}

// ---------- telemetri terbaru ----------
async function pollLatest() {
  const l = await tb.latest(LIVE_KEYS);
  // ThingsBoard tetap mengirim kunci yang belum punya data sebagai { ts: sekarang, value: null } → abaikan
  let ts = 0;
  for (const arr of Object.values(l ?? {})) {
    const p = arr?.[0];
    if (p && p.value != null && p.ts > ts) ts = p.ts;
  }
  if (!ts) return;
  const v = {};
  for (const [k, arr] of Object.entries(l)) {
    const p = arr?.[0];
    if (p && p.value != null && ts - p.ts <= FRESH_MS) v[k] = k === 'weight' ? toKg(p.value) : p.value;
  }
  store.latest = { ts, ...v };
  const lastTs = store.live.length ? Date.parse(store.live.at(-1).ts) : 0;
  if (ts > lastTs) {
    store.live.push(toRow(ts, v));
    const cut = Date.now() - LIVE_MS;
    while (store.live.length && Date.parse(store.live[0].ts) < cut) store.live.shift();
    tagRows();
  }
}

// ---------- status, pengaturan, batch, alarm ----------
async function loadMeta() {
  const [server, shared, client, alarms] = await Promise.all([
    tb.attributes('SERVER_SCOPE', ['active', 'lastActivityTime', B_KEY, P_KEY]),
    tb.attributes('SHARED_SCOPE'),
    tb.attributes('CLIENT_SCOPE'),
    tb.alarms(50).catch(() => null),
  ]);
  store.device = { online: server.active === true, lastSeen: num(server.lastActivityTime), shared, client };
  store.batches = Array.isArray(server[B_KEY]) ? server[B_KEY] : [];
  store.products = Array.isArray(server[P_KEY]) ? server[P_KEY] : DEFAULT_PRODUCTS;
  store.batch = store.batches.find((b) => b.status === 'running') ?? null;
  store.queue = store.batches.filter((b) => b.status === 'planned').sort((a, b) => a.created_at.localeCompare(b.created_at));
  tagRows();
  if (alarms) {
    store.alarms = alarms.data ?? [];
    store.unread = store.alarms.filter((a) => !isAcked(a)).length;
    const newest = store.alarms[0];
    if (newest && lastAlarmTs != null && newest.createdTime > lastAlarmTs && !isAcked(newest)) toast(newest.type);
    lastAlarmTs = newest?.createdTime ?? lastAlarmTs ?? 0;
  }
}

async function run(fn, { force = false } = {}) {
  if (document.hidden && !force) return;       // hemat kuota & baterai HP saat aplikasi tidak dilihat
  try { await fn(); setError(null); emit(); } catch (e) { setError(e); }
}

export async function initStore() {
  try {
    const [, history] = await Promise.all([loadMeta(), fetchHistory()]);
    setHistory(history);
    await pollLatest();
    setError(null);
  } catch (e) {
    setError(e);
  }
  store.loaded = true;
  emit();
  if (!timers.length) {
    timers = [setInterval(() => run(pollLatest), 5000), setInterval(() => run(loadMeta), 30000)];
    document.addEventListener('visibilitychange', onVisible);
  }
}

function onVisible() { if (!document.hidden) { run(loadMeta); run(pollLatest); } }

export function stopStore() {
  timers.forEach(clearInterval);
  timers = [];
  document.removeEventListener('visibilitychange', onVisible);
  Object.assign(store, { device: null, live: [], latest: null, batch: null, queue: [], batches: [], alarms: [], unread: 0, apiError: null, loaded: false });
  lastAlarmTs = null;
}

// muat ulang status & batch sekarang (setelah pengguna mengubah sesuatu)
export async function refreshMeta() { await run(loadMeta, { force: true }); }
export const refreshBatch = refreshMeta;
