// web/js/config.js — satu tempat untuk alamat broker & id alat.
// Di lab lokal, web dan broker berada di origin yang sama.
const params = new URLSearchParams(location.search);
export const DEVICE_ID = params.get('device') || 'biocure-01';

const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
const brokerOverride = params.get('broker');
export const MQTT_URL = brokerOverride || `${wsProto}://${location.host}/mqtt`;

export const topic = (name) => `biocure/v1/${DEVICE_ID}/${name}`;

export const IS_LOCAL = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
