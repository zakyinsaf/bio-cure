// web/js/config.js — alamat broker + topik MQTT untuk banyak perangkat.
// Di lab lokal, web dan broker berada di origin yang sama.
const params = new URLSearchParams(location.search);

const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
export const MQTT_URL = params.get('broker') || `${wsProto}://${location.host}/mqtt`;

export const DEVICE_PREFIX = 'biocure/v1';

// Topik untuk satu perangkat.
export const topicFor = (deviceId, name) => `${DEVICE_PREFIX}/${deviceId}/${name}`;

// Topik langganan untuk semua perangkat (wildcard +).
export const topicWildcard = (name) => `${DEVICE_PREFIX}/+/${name}`;

export const IS_LOCAL = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);

// Nama tampilan dari deviceId: biocure-01 → BIO-CURE 01.
export function deviceLabel(id) {
  const text = String(id ?? '').trim();
  if (!text) return 'Alat';
  const m = /^biocure[-_]?(\d+)$/i.exec(text);
  if (m) return `BIO-CURE ${m[1].padStart(2, '0')}`;
  return text;
}
