// web/js/commands.js — pembungkus perintah ke alat aktif + pesan kesalahan manusiawi.
import { sendCommand } from './transport.js';
import { getActiveId } from './store.js';
import { toast } from './ui.js';

export const COMMAND_LABEL = {
  setFan: 'Atur kipas',
  setTec: 'Atur TEC',
  setConfig: 'Simpan pengaturan',
  getStatus: 'Minta status alat',
  tare: 'Nol-kan timbangan',
  calibrate: 'Kalibrasi timbangan',
  reboot: 'Mulai ulang alat',
  sim: 'Aksi lab',
};

export function commandLabel(type, payload) {
  if (type === 'setFan') {
    if (payload?.mode === 'AUTO') return 'Kipas → otomatis';
    return payload?.state ? 'Kipas → nyala' : 'Kipas → mati';
  }
  if (type === 'setTec') {
    if (payload?.mode === 'AUTO') return payload?.power != null ? `TEC otomatis · ${payload.power}%` : 'TEC → otomatis';
    return payload?.state ? `TEC → nyala${payload?.power != null ? ` · ${payload.power}%` : ''}` : 'TEC → mati';
  }
  if (type === 'setConfig') return 'Terapkan pengaturan';
  if (type === 'sim') {
    const map = {
      sensorError: 'Lab: sensor suhu',
      wifiDrop: 'Lab: jaringan',
      forceNight: 'Lab: paksa malam',
      fishOn: 'Lab: isi rak',
      fishOff: 'Lab: angkat ikan',
      setTemp: 'Lab: ubah suhu',
    };
    return map[payload?.action] ?? 'Aksi lab';
  }
  return COMMAND_LABEL[type] ?? type;
}

export function friendlyError(err) {
  if (!err) return 'Perintah gagal.';
  if (err.code === 'NO_DEVICE') return 'Belum ada alat yang dipilih.';
  if (err.code === 'OFFLINE') return 'MQTT belum tersambung. Periksa broker dan jaringan.';
  if (err.code === 'TIMEOUT') return 'Alat tidak menjawab. Periksa daya dan WiFi perangkat.';
  if (err.code === 'PUBLISH') return 'Perintah gagal dikirim ke broker.';
  return err.message || 'Perintah ditolak alat.';
}

export async function runCommand(type, payload = {}, { timeout = 3200, success = null, deviceId = null } = {}) {
  const target = deviceId ?? getActiveId();
  try {
    const ack = await sendCommand(target, type, payload, { timeout });
    if (success) toast(success, { tone: 'good' });
    return ack;
  } catch (err) {
    toast(friendlyError(err), { tone: 'danger', timeout: 4600 });
    throw err;
  }
}

export const setFan = (mode, state, deviceId = null) =>
  runCommand('setFan', mode === 'AUTO' ? { mode } : { mode, state }, { deviceId });

export const setTec = (mode, state, power = null, deviceId = null) =>
  runCommand('setTec', power == null ? (mode === 'AUTO' ? { mode } : { mode, state }) : { mode, state, power }, { deviceId });

export const simAction = (action, extra = {}, deviceId = null) =>
  runCommand('sim', { action, ...extra }, { deviceId });
