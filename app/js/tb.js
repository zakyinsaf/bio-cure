// app/js/tb.js — klien REST ThingsBoard: login (JWT), telemetri, atribut, RPC, alarm
import { TB_URL, DEVICE_ID } from './config.js';

const KEY = 'biocure-auth';
const DEV = `/api/plugins/telemetry/DEVICE/${DEVICE_ID}`;

export const configured = /^https?:\/\/[^/]+$/.test(TB_URL) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(DEVICE_ID);

export class TbError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- sesi login ----------
let auth = null;
try { auth = JSON.parse(localStorage.getItem(KEY)); } catch { auth = null; }
const authListeners = new Set();
export const onAuthChange = (fn) => { authListeners.add(fn); return () => authListeners.delete(fn); };

function setAuth(next) {
  const was = Boolean(auth?.token);
  auth = next;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* mode privat */ }
  if (was !== Boolean(next?.token)) authListeners.forEach((fn) => fn(Boolean(next?.token)));
}

export const isLoggedIn = () => Boolean(auth?.token);
export const currentUser = () => auth?.user ?? null;

// ---------- HTTP ----------
async function raw(path, { method = 'GET', body, token = auth?.token, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers['X-Authorization'] = `Bearer ${token}`;
    const res = await fetch(TB_URL + path, {
      method, headers, signal: ctrl.signal, body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (!res.ok) throw new TbError(res.status, (data && data.message) || (typeof data === 'string' && data) || `HTTP ${res.status}`);
    return data;
  } catch (e) {
    if (e instanceof TbError) throw e;
    throw new TbError(0, e.name === 'AbortError' ? 'Server tidak merespons (waktu habis)' : 'Tidak bisa terhubung ke ThingsBoard');
  } finally {
    clearTimeout(timer);
  }
}

let refreshing = null;
function refresh() {
  refreshing ??= raw('/api/auth/token', { method: 'POST', body: { refreshToken: auth?.refreshToken }, token: null })
    .then((r) => setAuth({ ...auth, token: r.token, refreshToken: r.refreshToken }))
    .finally(() => { refreshing = null; });
  return refreshing;
}

// panggilan API dengan token; token kedaluwarsa (401) diperbarui otomatis satu kali
export async function api(path, opts = {}) {
  try {
    return await raw(path, opts);
  } catch (e) {
    if (e.status !== 401 || !auth?.refreshToken) throw e;
    try { await refresh(); } catch { setAuth(null); throw new TbError(401, 'Sesi berakhir, silakan masuk lagi'); }
    return raw(path, opts);
  }
}

export async function login(username, password) {
  const r = await raw('/api/auth/login', { method: 'POST', body: { username, password }, token: null });
  if (!r?.token || r.scope === 'PRE_VERIFICATION_TOKEN') {
    throw new TbError(400, 'Akun ini memakai verifikasi dua langkah (2FA), yang belum didukung aplikasi.');
  }
  setAuth({ token: r.token, refreshToken: r.refreshToken });
  try {
    const u = await raw('/api/auth/user');
    setAuth({ ...auth, user: { email: u.email, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email, authority: u.authority } });
  } catch { /* nama pengguna hanya untuk tampilan */ }
}

export function logout() {
  const token = auth?.token;
  setAuth(null);
  if (token) raw('/api/auth/logout', { method: 'POST', token }).catch(() => {});
}

// ---------- data perangkat ----------
const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

export const tb = {
  device: () => api(`/api/device/${DEVICE_ID}`),

  // nilai terakhir tiap kunci: { kunci: [{ ts, value }] }
  latest: (keys) => api(`${DEV}/values/timeseries?${qs({ keys: keys.join(','), useStrictDataTypes: true })}`),

  // riwayat; agg 'AVG' + interval (ms) untuk rata-rata per interval
  history: (keys, startTs, endTs, { interval, agg = 'NONE', limit = 1000, orderBy = 'ASC' } = {}) =>
    api(`${DEV}/values/timeseries?${qs({
      keys: keys.join(','), startTs: Math.round(startTs), endTs: Math.round(endTs),
      interval: agg === 'NONE' ? undefined : Math.round(interval), agg, limit, orderBy, useStrictDataTypes: true,
    })}`),

  // atribut sebagai objek { kunci: nilai }
  async attributes(scope, keys) {
    const list = await api(`${DEV}/values/attributes/${scope}${keys ? `?${qs({ keys: keys.join(',') })}` : ''}`);
    return Object.fromEntries((Array.isArray(list) ? list : []).map((a) => [a.key, a.value]));
  },
  saveAttributes: (scope, values) => api(`${DEV}/attributes/${scope}`, { method: 'POST', body: values }),

  // RPC dua arah: menunggu jawaban ESP32 (mis. hasil tare)
  rpc: (method, params = {}, timeout = 15000) =>
    api(`/api/plugins/rpc/twoway/${DEVICE_ID}`, { method: 'POST', body: { method, params, timeout }, timeoutMs: timeout + 5000 }),

  alarms: (pageSize = 50) => api(`/api/alarm/DEVICE/${DEVICE_ID}?${qs({ pageSize, page: 0, sortProperty: 'createdTime', sortOrder: 'DESC' })}`),
  ackAlarm: (id) => api(`/api/alarm/${id}/ack`, { method: 'POST' }),
};

export const isAcked = (a) => a.acknowledged ?? /_ACK$/.test(a.status ?? '');
export const isCleared = (a) => a.cleared ?? /^CLEARED/.test(a.status ?? '');
