// web/js/commands.js — perintah ke alat BIO-CURE v2 lewat ThingsBoard.
//  • kipas/TEC/pengaturan dikirim sebagai atribut SHARED; alat membalas dengan
//    atribut CLIENT `appliedConfigVersion` (bukti sudah diterima & diterapkan)
//  • tare / calibrate / reboot / getStatus memakai RPC dua arah ke ESP32
import { tb, TbError } from './tb.js';
import {
  getActiveId, deviceView, refreshMeta, applyStatus, logCommand,
} from './store.js';
import { toast } from './ui.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const COMMAND_LABEL = {
  setFan: 'Atur kipas',
  setTec: 'Atur TEC',
  setConfig: 'Simpan pengaturan',
  getStatus: 'Minta status alat',
  tare: 'Nol-kan timbangan',
  calibrate: 'Kalibrasi timbangan',
  reboot: 'Mulai ulang alat',
};

export function commandLabel(type, payload) {
  if (type === 'setFan') {
    if (payload?.controlMode === 'AUTO') return 'Kipas → otomatis';
    return payload?.manualFanState ? 'Kipas → nyala' : 'Kipas → mati';
  }
  if (type === 'setTec') {
    if (payload?.tecMode === 'AUTO') return payload?.tecPower != null ? `TEC otomatis · ${payload.tecPower}%` : 'TEC → otomatis';
    return payload?.tecManualState ? `TEC → nyala${payload?.tecPower != null ? ` · ${payload.tecPower}%` : ''}` : 'TEC → mati';
  }
  if (type === 'setConfig') return 'Terapkan pengaturan';
  if (type === 'calibrate') return `Kalibrasi · ${payload?.knownGram ?? '—'} g`;
  return COMMAND_LABEL[type] ?? type;
}

export function friendlyError(err) {
  if (!err) return 'Perintah gagal.';
  if (err.code === 'NO_DEVICE') return 'Belum ada alat yang dipilih.';
  if (err.code === 'OFFLINE') return 'Alat tidak terhubung ke ThingsBoard.';
  if (err.code === 'TIMEOUT') return 'Alat tidak menjawab. Periksa daya dan WiFi perangkat.';
  if (err.code === 'BUSY') return err.message || 'Alat sedang mengeringkan ikan. Hentikan dulu.';
  if (err.code === 'REJECTED') return err.message || 'Perintah ditolak alat.';
  if (err.code === 'NO_ACK') return 'Perintah terkirim, tetapi alat belum mengonfirmasi.';
  if (err instanceof TbError) {
    if (err.status === 401) return 'Sesi berakhir. Silakan masuk lagi.';
    if (err.status === 0) return 'Tidak bisa terhubung ke ThingsBoard. Periksa internet.';
    if (err.status === 504) return 'Alat tidak menjawab. Pastikan alat menyala dan tersambung.';
    return err.message;
  }
  return err.message || 'Perintah gagal.';
}

function requireDevice(deviceId) {
  const target = deviceId ?? getActiveId();
  if (!target) throw Object.assign(new Error('Belum ada alat yang dipilih'), { code: 'NO_DEVICE' });
  return target;
}

function newEntry(type, target, payload) {
  return {
    id: `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    deviceId: target,
    type,
    payload,
    issuedAt: Date.now(),
    status: 'sent',
    ack: null,
    finishedAt: null,
  };
}

// Baca configVersion terbaru, kirim patch, lalu tunggu alat mengonfirmasi.
async function waitForApplied(target, version, timeout) {
  const view = deviceView(target);
  if (!view.online) return { confirmed: false, version: null };
  const end = Date.now() + timeout;
  let last = null;
  while (Date.now() < end) {
    try {
      const c = await tb.attributes(target, 'CLIENT_SCOPE', ['appliedConfigVersion']);
      last = Number(c.appliedConfigVersion);
      if (Number.isFinite(last) && last >= version) return { confirmed: true, version: last };
    } catch { /* coba lagi sampai waktu habis */ }
    await sleep(400);
  }
  return { confirmed: false, version: Number.isFinite(last) ? last : null };
}

async function runSettings(type, patch, { success = null, deviceId = null, timeout = 12000 } = {}) {
  const target = requireDevice(deviceId);
  const entry = newEntry(type, target, patch);
  logCommand(entry);
  const started = Date.now();
  try {
    const cur = await tb.attributes(target, 'SHARED_SCOPE', ['configVersion']);
    const version = (Number(cur.configVersion) || 0) + 1;
    await tb.saveAttributes(target, 'SHARED_SCOPE', { ...patch, configVersion: version });
    const applied = await waitForApplied(target, version, timeout);

    // Ambil atribut terbaru, lalu status aktuator langsung dari alat.
    await refreshMeta(target);
    try {
      const status = await tb.rpc(target, 'getStatus', {}, 6000);
      applyStatus(target, status);
    } catch { /* getStatus tidak didukung firmware lama */ }

    const ack = {
      ok: true,
      confirmed: applied.confirmed,
      latencyMs: Date.now() - started,
      applied: { configVersion: version, appliedConfigVersion: applied.version },
    };
    entry.status = 'ok';
    entry.ack = ack;
    entry.finishedAt = Date.now();
    logCommand(entry);

    if (success) {
      toast(ack.confirmed ? success : `${success} · menunggu konfirmasi alat`, {
        tone: ack.confirmed ? 'good' : 'warn',
        timeout: ack.confirmed ? 3800 : 5000,
      });
    }
    return ack;
  } catch (err) {
    entry.status = err.code === 'TIMEOUT' ? 'timeout' : 'error';
    entry.ack = { error: friendlyError(err) };
    entry.finishedAt = Date.now();
    logCommand(entry);
    toast(friendlyError(err), { tone: 'danger', timeout: 5000 });
    throw err;
  }
}

async function runRpc(type, method, params, { success = null, deviceId = null, timeout = 15000, refresh = true } = {}) {
  const target = requireDevice(deviceId);
  const entry = newEntry(type, target, params);
  logCommand(entry);
  const started = Date.now();
  try {
    const res = await tb.rpc(target, method, params, timeout);
    const result = typeof res === 'string' ? res : (res?.result ?? res?.status ?? 'ok');
    if (result && result !== 'ok') {
      const code = result === 'busy' ? 'BUSY' : 'REJECTED';
      const msg = res?.message
        ?? (result === 'busy' ? 'Alat sedang mengeringkan ikan. Hentikan dulu sebelum menol-kan timbangan.' : 'Perintah ditolak alat.');
      throw Object.assign(new Error(msg), { code, ack: res });
    }

    const ack = {
      ...(res && typeof res === 'object' ? res : { result: res ?? 'ok' }),
      latencyMs: Date.now() - started,
    };

    if (refresh) {
      // Beri kesempatan pembacaan sensor diperbarui sebelum memuat ulang.
      if (type === 'tare' || type === 'calibrate') await sleep(700);
      await refreshMeta(target);
      try {
        const status = await tb.rpc(target, 'getStatus', {}, 6000);
        applyStatus(target, status);
      } catch { /* abaikan */ }
    }

    entry.status = 'ok';
    entry.ack = ack;
    entry.finishedAt = Date.now();
    logCommand(entry);
    if (success) toast(success, { tone: 'good' });
    return ack;
  } catch (err) {
    entry.status = err.code === 'TIMEOUT' ? 'timeout' : 'error';
    entry.ack = { error: friendlyError(err) };
    entry.finishedAt = Date.now();
    logCommand(entry);
    toast(friendlyError(err), { tone: 'danger', timeout: 5000 });
    throw err;
  }
}

// ---------- aktuator ----------
export const setFan = (mode, state, deviceId = null) => runSettings(
  'setFan',
  mode === 'AUTO'
    ? { controlMode: 'AUTO' }
    : { controlMode: 'MANUAL', manualFanState: Boolean(state) },
  { deviceId, success: mode === 'AUTO' ? 'Kipas kembali otomatis' : state ? 'Kipas dinyalakan' : 'Kipas dimatikan' },
);

export const setTec = (mode, state, power = null, deviceId = null) => {
  const patch = mode === 'AUTO'
    ? { tecMode: 'AUTO' }
    : { tecMode: 'MANUAL', tecManualState: Boolean(state) };
  if (power != null) patch.tecPower = Number(power);
  return runSettings('setTec', patch, {
    deviceId,
    success: mode === 'AUTO' ? 'TEC kembali otomatis' : state ? 'TEC dinyalakan' : 'TEC dimatikan',
  });
};

export const setTecPower = (power, deviceId = null) => runSettings(
  'setTec',
  { tecPower: Number(power) },
  { deviceId, success: `Daya TEC ${power}%` },
);

// ---------- pengaturan ----------
export function flattenConfig(cfg) {
  return {
    humidityOn: Number(cfg.fan.humidityOn),
    humidityOff: Number(cfg.fan.humidityOff),
    humidityMinTemp: Number(cfg.fan.humidityMinTemp),
    tempOn: Number(cfg.fan.tempOn),
    tempOff: Number(cfg.fan.tempOff),
    tempSafe: Number(cfg.fan.tempSafe),
    tecPower: Number(cfg.tec.power),
    tecTempOn: Number(cfg.tec.tempOn),
    tecTempOff: Number(cfg.tec.tempOff),
    tecNightOnly: Boolean(cfg.tec.nightOnly),
    tecNightStart: cfg.tec.nightStart,
    tecNightEnd: cfg.tec.nightEnd,
  };
}

export const setConfig = (cfg, deviceId = null) => runSettings(
  'setConfig',
  flattenConfig(cfg),
  { deviceId, success: 'Pengaturan diterapkan alat' },
);

// ---------- timbangan ----------
export const tare = (deviceId = null) => runRpc('tare', 'tare', {}, {
  deviceId, success: 'Timbangan sudah nol', timeout: 12000,
});

export const calibrate = (knownGram, deviceId = null) => runRpc('calibrate', 'calibrate', { knownGram: Number(knownGram) }, {
  deviceId, success: `Kalibrasi ${knownGram} g tersimpan`, timeout: 18000,
});

// ---------- lain-lain ----------
export const reboot = (deviceId = null) => runRpc('reboot', 'reboot', {}, {
  deviceId, success: 'Alat sedang dinyalakan ulang', timeout: 10000,
});

export const getStatus = (deviceId = null) => runRpc('getStatus', 'getStatus', {}, {
  deviceId, timeout: 8000, refresh: false,
});

export async function runCommand(type, payload = {}, opts = {}) {
  const target = requireDevice(opts.deviceId);
  if (type === 'setFan') return setFan(payload.controlMode === 'AUTO' ? 'AUTO' : 'MANUAL', payload.manualFanState, target);
  if (type === 'setTec') return setTec(payload.tecMode === 'AUTO' ? 'AUTO' : 'MANUAL', payload.tecManualState, payload.tecPower, target);
  if (type === 'setConfig') return setConfig(payload, target);
  if (type === 'tare') return tare(target);
  if (type === 'calibrate') return calibrate(payload.knownGram, target);
  if (type === 'reboot') return reboot(target);
  if (type === 'getStatus') return getStatus(target);
  throw Object.assign(new Error(`Perintah ${type} tidak dikenal`), { code: 'UNKNOWN' });
}
