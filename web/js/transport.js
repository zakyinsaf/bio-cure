// web/js/transport.js — MQTT-over-WebSocket untuk semua perangkat + antrean ack/timeout.
import { MQTT_URL, topicFor, topicWildcard } from './config.js';

const listeners = new Map();
export const on = (event, fn) => {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
};
const emit = (event, payload) => {
  for (const fn of listeners.get(event) ?? []) {
    try { fn(payload); } catch (e) { console.error(`[transport] listener ${event}:`, e); }
  }
};

const INBOUND = ['telemetry', 'state', 'config', 'presence', 'ack', 'event'];
const pending = new Map();
const known = new Set();
let client = null;
let status = { state: 'connecting', since: Date.now(), error: null };
let commandSeq = 0;

export const getStatus = () => status;
export const isOnline = () => status.state === 'online';

function setStatus(next) {
  status = { ...status, ...next, since: Date.now() };
  emit('status', status);
}

function requestStatus(deviceId) {
  if (!client?.connected) return;
  sendCommand(deviceId, 'getStatus', {}, { timeout: 2000, silent: true }).catch(() => {});
}

export function connect() {
  if (client) return client;
  const mqtt = window.mqtt;
  if (!mqtt) {
    setStatus({ state: 'offline', error: 'Pustaka MQTT tidak termuat' });
    return null;
  }
  const clientId = `biocure-web-${Math.random().toString(36).slice(2, 10)}`;
  client = mqtt.connect(MQTT_URL, {
    clientId,
    clean: true,
    reconnectPeriod: 1500,
    connectTimeout: 5000,
    keepalive: 30,
  });

  client.on('connect', () => {
    setStatus({ state: 'online', error: null });
    // Berlangganan semua perangkat sekaligus. Topik retained langsung dikirim broker.
    for (const name of INBOUND) client.subscribe(topicWildcard(name), { qos: 1 });
    // Minta status terbaru dari perangkat yang sudah dikenal setelah sambung ulang.
    for (const id of known) setTimeout(() => requestStatus(id), 200);
  });

  client.on('reconnect', () => setStatus({ state: 'connecting', error: null }));
  client.on('close', () => setStatus({ state: 'offline', error: null }));
  client.on('offline', () => setStatus({ state: 'offline', error: null }));
  client.on('error', (err) => {
    setStatus({ state: 'offline', error: err?.message ?? 'MQTT error' });
  });

  client.on('message', (t, buf) => {
    // biocure/v1/<deviceId>/<name>
    const parts = String(t).split('/');
    if (parts.length < 4) return;
    const deviceId = parts[2];
    const name = parts[3];
    if (!INBOUND.includes(name)) return;

    let data;
    try { data = JSON.parse(buf.toString()); } catch { return; }

    if (!known.has(deviceId)) {
      known.add(deviceId);
      setTimeout(() => requestStatus(deviceId), 200);
    }

    if (name === 'ack') handleAck(deviceId, data);
    emit('message', { deviceId, name, data, at: Date.now() });
  });

  return client;
}

function handleAck(deviceId, ack) {
  const p = pending.get(ack.id);
  if (p) {
    pending.delete(ack.id);
    clearTimeout(p.timer);
    p.entry.status = ack.ok ? 'ok' : 'error';
    p.entry.ack = ack;
    p.entry.finishedAt = Date.now();
    emit('command', p.entry);
    if (ack.ok) p.resolve(ack);
    else p.reject(Object.assign(new Error(ack.error ?? 'Perintah ditolak alat'), { code: 'REJECTED', ack }));
  }
  emit('ack', { deviceId, ack });
}

export function sendCommand(deviceId, type, payload = {}, { timeout = 3200, silent = false } = {}) {
  if (!deviceId) {
    return Promise.reject(Object.assign(new Error('Perangkat belum dipilih'), { code: 'NO_DEVICE' }));
  }
  if (!client?.connected) {
    return Promise.reject(Object.assign(new Error('MQTT belum tersambung'), { code: 'OFFLINE' }));
  }
  const id = `cmd_${Date.now().toString(36)}_${(++commandSeq).toString(36)}`;
  const issuedAt = Date.now();
  const entry = { id, deviceId, type, payload, issuedAt, status: 'sent', ack: null, finishedAt: null, silent };
  if (!silent) emit('command', entry);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      entry.status = 'timeout';
      entry.finishedAt = Date.now();
      if (!silent) emit('command', entry);
      reject(Object.assign(new Error('Alat tidak menjawab'), { code: 'TIMEOUT' }));
    }, timeout);
    pending.set(id, { resolve, reject, timer, entry });

    client.publish(topicFor(deviceId, 'cmd'), JSON.stringify({ id, type, payload, issuedAt }), { qos: 1 }, (err) => {
      if (!err) return;
      clearTimeout(timer);
      pending.delete(id);
      entry.status = 'error';
      entry.finishedAt = Date.now();
      if (!silent) emit('command', entry);
      reject(Object.assign(new Error(err.message), { code: 'PUBLISH' }));
    });
  });
}

export function disconnect() {
  for (const { timer } of pending.values()) clearTimeout(timer);
  pending.clear();
  client?.end(true);
  client = null;
  setStatus({ state: 'offline', error: null });
}
