// web/js/tb.js — klien REST ThingsBoard untuk panel BIO-CURE v2.
// Login memakai akun ThingsBoard (sama dengan thingsboard.cloud), lalu token
// disimpan di browser. Semua data alat, atribut, RPC, dan alarm lewat REST.
import { TB_URL, DEFAULT_DEVICE_IDS } from './config.js';

const AUTH_KEY = 'biocure-auth';
const listeners = new Set();

let auth = null;
try { auth = JSON.parse(localStorage.getItem(AUTH_KEY)); } catch { auth = null; }

export class TbError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TbError';
    this.status = status;
  }
}

// ---------- sesi ----------
export const isLoggedIn = () => Boolean(auth?.token);
export const currentUser = () => auth?.user ?? null;
export const getAuth = () => auth;
export const onAuthChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

function setAuth(next) {
  const was = Boolean(auth?.token);
  auth = next;
  try {
    if (next) localStorage.setItem(AUTH_KEY, JSON.stringify(next));
    else localStorage.removeItem(AUTH_KEY);
  } catch { /* mode privat */ }
  if (was !== Boolean(next?.token)) {
    for (const fn of listeners) {
      try { fn(Boolean(next?.token)); } catch (e) { console.error('[tb] auth listener:', e); }
    }
  }
}

// ---------- HTTP ----------
async function raw(path, { method = 'GET', body, token = auth?.token, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers['X-Authorization'] = `Bearer ${token}`;
    const res = await fetch(TB_URL + path, {
      method,
      headers,
      signal: ctrl.signal,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const message = (data && data.message) || (typeof data === 'string' && data) || `HTTP ${res.status}`;
      throw new TbError(res.status, message);
    }
    return data;
  } catch (e) {
    if (e instanceof TbError) throw e;
    throw new TbError(0, e.name === 'AbortError'
      ? 'Server ThingsBoard tidak merespons (waktu habis)'
      : 'Tidak bisa terhubung ke ThingsBoard');
  } finally {
    clearTimeout(timer);
  }
}

let refreshing = null;
function refreshToken() {
  refreshing ??= raw('/api/auth/token', {
    method: 'POST',
    body: { refreshToken: auth?.refreshToken },
    token: null,
  })
    .then((r) => setAuth({ ...auth, token: r.token, refreshToken: r.refreshToken }))
    .finally(() => { refreshing = null; });
  return refreshing;
}

// Panggilan API dengan token; token kedaluwarsa (401) diperbarui otomatis sekali.
export async function api(path, opts = {}) {
  try {
    return await raw(path, opts);
  } catch (e) {
    if (e.status !== 401 || !auth?.refreshToken) throw e;
    try {
      await refreshToken();
    } catch {
      setAuth(null);
      throw new TbError(401, 'Sesi berakhir, silakan masuk lagi');
    }
    return raw(path, opts);
  }
}

export async function login(username, password) {
  const r = await raw('/api/auth/login', {
    method: 'POST',
    body: { username, password },
    token: null,
  });
  if (!r?.token || r.scope === 'PRE_VERIFICATION_TOKEN') {
    throw new TbError(400, 'Akun ini memakai verifikasi dua langkah (2FA), yang belum didukung panel.');
  }
  setAuth({ token: r.token, refreshToken: r.refreshToken });
  try {
    const u = await raw('/api/auth/user');
    setAuth({
      ...auth,
      user: {
        email: u.email,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || username,
        authority: u.authority,
      },
    });
  } catch { /* nama pengguna hanya untuk tampilan */ }
}

export function logout() {
  const token = auth?.token;
  setAuth(null);
  if (token) raw('/api/auth/logout', { method: 'POST', token }).catch(() => {});
}

// ---------- perangkat ----------
const qs = (o) => Object.entries(o)
  .filter(([, v]) => v != null)
  .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
  .join('&');

function normalizeDevice(d) {
  const id = d?.id?.id ?? d?.id ?? null;
  if (!id) return null;
  return {
    id,
    name: d.name || d.label || '',
    label: d.label || d.name || '',
    createdTime: d.createdTime ?? null,
  };
}

async function fetchDevicePage(path) {
  const first = await api(`${path}?${qs({ pageSize: 100, page: 0, sortProperty: 'name', sortOrder: 'ASC' })}`);
  const rows = [...(first?.data ?? [])];
  const pages = Math.min(Number(first?.totalPages ?? 1) || 1, 5);
  for (let page = 1; page < pages; page++) {
    const next = await api(`${path}?${qs({ pageSize: 100, page, sortProperty: 'name', sortOrder: 'ASC' })}`);
    rows.push(...(next?.data ?? []));
  }
  return rows.map(normalizeDevice).filter(Boolean);
}

// Cari perangkat yang boleh dilihat akun ini. Tenant admin memakai /tenant/devices,
// customer user memakai /user/devices. Bila keduanya gagal, pakai ID bawaan.
export async function discoverDevices() {
  let list = [];
  for (const path of ['/api/user/devices', '/api/tenant/devices']) {
    try {
      const found = await fetchDevicePage(path);
      if (found.length) { list = found; break; }
    } catch (e) {
      if (![401, 403, 404].includes(e.status)) throw e;
    }
  }
  if (!list.length) {
    list = DEFAULT_DEVICE_IDS.map((id) => ({ id, name: '', label: '' }));
  }
  // Kalau ada perangkat BIO-CURE, sembunyikan perangkat lain agar daftar tetap jelas.
  const bio = list.filter((d) => /bio[-_ ]?cure/i.test(`${d.name} ${d.label}`));
  return (bio.length ? bio : list).slice(0, 8);
}

const devPath = (id) => `/api/plugins/telemetry/DEVICE/${encodeURIComponent(id)}`;

export const tb = {
  me: () => api('/api/auth/user'),
  device: (id) => api(`/api/device/${encodeURIComponent(id)}`),

  // Nilai terakhir tiap kunci: { kunci: [{ ts, value }] }
  latest: (id, keys) => api(`${devPath(id)}/values/timeseries?${qs({
    keys: keys.join(','),
    useStrictDataTypes: true,
  })}`),

  // Riwayat; agg 'AVG' + interval (ms) untuk rata-rata per interval.
  history: (id, keys, startTs, endTs, { interval, agg = 'NONE', limit = 1000, orderBy = 'ASC' } = {}) =>
    api(`${devPath(id)}/values/timeseries?${qs({
      keys: keys.join(','),
      startTs: Math.round(startTs),
      endTs: Math.round(endTs),
      interval: agg === 'NONE' ? undefined : Math.round(interval),
      agg,
      limit,
      orderBy,
      useStrictDataTypes: true,
    })}`),

  // Atribut sebagai objek { kunci: nilai }
  async attributes(id, scope, keys) {
    const list = await api(`${devPath(id)}/values/attributes/${scope}${keys ? `?${qs({ keys: keys.join(',') })}` : ''}`);
    return Object.fromEntries((Array.isArray(list) ? list : []).map((a) => [a.key, a.value]));
  },
  saveAttributes: (id, scope, values) =>
    api(`${devPath(id)}/attributes/${scope}`, { method: 'POST', body: values }),

  // RPC dua arah: menunggu jawaban ESP32 (mis. hasil tare / kalibrasi).
  rpc: (id, method, params = {}, timeout = 15000) =>
    api(`/api/plugins/rpc/twoway/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: { method, params, timeout },
      timeoutMs: timeout + 5000,
    }),

  alarms: (id, pageSize = 50) =>
    api(`/api/alarm/DEVICE/${encodeURIComponent(id)}?${qs({
      pageSize, page: 0, sortProperty: 'createdTime', sortOrder: 'DESC',
    })}`),
  ackAlarm: (alarmId) => api(`/api/alarm/${encodeURIComponent(alarmId)}/ack`, { method: 'POST' }),
};

export const isAcked = (a) => a.acknowledged ?? /_ACK$/.test(a.status ?? '');
export const isCleared = (a) => a.cleared ?? /^CLEARED/.test(a.status ?? '');
