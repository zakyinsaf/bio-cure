// tools/mock-thingsboard.mjs — ThingsBoard tiruan untuk menguji panel web.
// Bukan pengganti ThingsBoard: hanya meniru REST yang dipakai `web/` agar login,
// polling telemetri/atribut, konfirmasi configVersion, dan RPC tare/kalibrasi bisa
// dicoba tanpa alat maupun kredensial cloud.
//
//   node tools/mock-thingsboard.mjs              → http://127.0.0.1:8081
//   node tools/mock-thingsboard.mjs 8090         → port lain
//
// Buka panel dengan: http://localhost:5600/?tb=http://127.0.0.1:8081
// Login memakai email + kata sandi apa saja (minimal 1 karakter).
import http from 'node:http';

const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8081);
const HOST = process.env.HOST ?? '127.0.0.1';
const TOKEN = 'mock-user-token';
const REFRESH = 'mock-refresh-token';
const TICK_MS = 5000;
const HISTORY_MS = 6 * 3600e3;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rnd = (n = 1) => (Math.random() - 0.5) * n;
const iso = (ms) => new Date(ms).toISOString();

const DEFAULT_SHARED = {
  controlMode: 'AUTO', manualFanState: false,
  humiditySource: 'SENSOR', manualHumidity: 50,
  humidityOn: 65, humidityOff: 55, humidityMinTemp: 35,
  tempOn: 55, tempOff: 50, tempSafe: 65,
  tecMode: 'AUTO', tecManualState: false, tecPower: 50,
  tecTempOn: 50, tecTempOff: 55, tecNightOnly: true,
  tecNightStart: '18:00', tecNightEnd: '06:00',
  batchActive: false, batchId: 0, targetWeight: 0,
  configVersion: 3,
};

const PRODUCTS = [
  { id: 1, name: 'Ikan Asin Teri', ka_awal: 75, ka_target: 40, note: 'Contoh dari mock' },
  { id: 2, name: 'Ikan Asin Belah', ka_awal: 75, ka_target: 40, note: 'Contoh dari mock' },
];

function makeHistory(seed, startWeight, baseTemp) {
  const now = Date.now();
  const points = {};
  const keys = [
    'temperature', 'humidity', 'weight', 'rawWeight', 'fan', 'fanState', 'fanReason',
    'tec', 'tecState', 'tecPWM', 'tecReason', 'tecMode', 'wifiRSSI', 'activeHumidity',
  ];
  for (const k of keys) points[k] = [];
  for (let ts = now - HISTORY_MS; ts <= now; ts += 60e3) {
    const phase = (ts - now) / 3600e3;
    const temp = baseTemp + Math.sin(phase * 1.4 + seed) * 3 + rnd(0.7);
    const rh = 72 - Math.sin(phase * 1.1 + seed) * 8 + rnd(2);
    const weight = Math.max(0, startWeight - (now - ts) / HISTORY_MS * 0.45 + rnd(0.004));
    const fan = rh >= 65 || temp >= 55 ? 1 : 0;
    const tecPWM = temp <= 50 ? 50 : 0;
    points.temperature.push({ ts, value: +temp.toFixed(1) });
    points.humidity.push({ ts, value: +clamp(rh, 25, 98).toFixed(1) });
    points.weight.push({ ts, value: +weight.toFixed(3) });
    points.rawWeight.push({ ts, value: Math.round(weight * 21500) });
    points.fan.push({ ts, value: fan });
    points.fanState.push({ ts, value: Boolean(fan) });
    points.tec.push({ ts, value: tecPWM > 0 ? 1 : 0 });
    points.tecState.push({ ts, value: tecPWM > 0 });
    points.tecPWM.push({ ts, value: tecPWM });
    points.wifiRSSI.push({ ts, value: -59 - Math.round(Math.abs(Math.sin(phase * 3 + seed)) * 7) });
    points.fanReason.push({ ts, value: fan ? 'rh_high' : 'idle' });
    points.tecReason.push({ ts, value: tecPWM > 0 ? 'temp_low' : 'no_batch' });
    points.tecMode.push({ ts, value: 'AUTO' });
    points.activeHumidity.push({ ts, value: +clamp(rh - 2, 20, 98).toFixed(1) });
  }
  return points;
}

function makeDevice({ id, name, weight = 0, online = true, calibrated = true, running = true }) {
  const now = Date.now();
  const shared = { ...DEFAULT_SHARED, batchActive: false, batchId: 0, targetWeight: 0 };
  const telemetry = makeHistory(id.charCodeAt(0), weight + 0.45, 54);
  const batches = [
    {
      id: 12, status: 'done', product_name: 'Ikan Asin Teri',
      ka_awal: 75, ka_target: 40, w0: weight + 0.45, w_target: weight + 0.07,
      started_at: iso(now - 6 * 3600e3), reached_at: iso(now - 20 * 60e3), ended_at: iso(now - 15 * 60e3),
    },
  ];
  if (running) {
    batches.push({
      id: 13, status: 'running', product_name: 'Ikan Asin Belah',
      ka_awal: 75, ka_target: 40, w0: weight + 0.4, w_target: Math.max(0.02, weight - 0.1),
      started_at: iso(now - 75 * 60e3), reached_at: null, ended_at: null,
    });
  }
  return {
    id,
    name,
    online,
    shared,
    client: {
      firmwareVersion: '2.1.0-mock',
      deviceModel: 'Mock BIO-CURE',
      weightUnit: 'kg',
      scaleCalibrated: calibrated,
      appliedConfigVersion: shared.configVersion,
      hardwareStatus: 'OK',
      ip: '192.168.1.42',
      ssid: 'Mock WiFi',
    },
    server: {
      active: online,
      lastActivityTime: now,
      bcProducts: PRODUCTS,
      bcBatches: batches,
    },
    telemetry,
    lastWeight: weight,
  };
}

const devices = [
  makeDevice({
    id: '00d86960-e516-11f1-8e11-2108febb02be',
    name: 'BIO-CURE 01', weight: 0.312, online: true, calibrated: false, running: true,
  }),
  makeDevice({
    id: '6b7f2f10-e516-11f1-8e11-2108febb02be',
    name: 'BIO-CURE 02', weight: 0.84, online: true, calibrated: true, running: false,
  }),
];

const byId = new Map(devices.map((d) => [d.id, d]));

function latestOf(dev, keys) {
  const out = {};
  for (const key of keys) {
    const arr = dev.telemetry[key];
    const p = arr?.[arr.length - 1];
    if (p) out[key] = [{ ts: p.ts, value: p.value }];
  }
  return out;
}

function historyOf(dev, keys, startTs, endTs, interval, agg) {
  const lo = Number.isFinite(startTs) ? startTs : Date.now() - HISTORY_MS;
  const hi = Number.isFinite(endTs) ? endTs : Date.now();
  const out = {};
  for (const key of keys) {
    const rows = (dev.telemetry[key] ?? []).filter((p) => p.ts >= lo && p.ts <= hi);
    if (!rows.length) continue;
    if (!interval || agg === 'NONE') {
      out[key] = rows;
      continue;
    }
    const buckets = new Map();
    for (const p of rows) {
      const bucket = Math.floor(p.ts / interval) * interval;
      const b = buckets.get(bucket) ?? { sum: 0, n: 0 };
      b.sum += Number(p.value);
      b.n += 1;
      buckets.set(bucket, b);
    }
    out[key] = [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ts, b]) => ({ ts, value: agg === 'SUM' ? b.sum : +(b.sum / b.n).toFixed(3) }));
  }
  return out;
}

function attrList(scopeObj) {
  return Object.entries(scopeObj).map(([key, value]) => ({ key, value, lastUpdateTs: Date.now() }));
}

function rpcReply(dev, method, params) {
  if (!dev.online) return null;
  if (method === 'tare') {
    if (dev.shared.batchActive) return { result: 'busy' };
    dev.lastWeight = 0;
    pushTelemetry(dev, { weight: 0, rawWeight: 0 }, false);
    return { result: 'ok' };
  }
  if (method === 'calibrate') {
    const knownGram = Number(params?.knownGram ?? 0);
    if (dev.shared.batchActive) return { result: 'busy' };
    if (!(knownGram > 0)) return { result: 'error', message: 'berat acuan tidak valid' };
    dev.lastWeight = knownGram / 1000;
    dev.client.scaleCalibrated = true;
    pushTelemetry(dev, { weight: dev.lastWeight, rawWeight: Math.round(knownGram * 21.5) }, false);
    return { result: 'ok', factorPerGram: 21.5 };
  }
  if (method === 'reboot') return { result: 'ok' };
  if (method === 'getStatus') {
    const t = latestOf(dev, ['temperature', 'humidity', 'weight', 'fan', 'tecPWM']);
    return {
      result: 'ok',
      temperature: t.temperature?.[0]?.value ?? 0,
      humidity: t.humidity?.[0]?.value ?? 0,
      weight: t.weight?.[0]?.value ?? 0,
      fan: Boolean(t.fan?.[0]?.value),
      tecPWM: t.tecPWM?.[0]?.value ?? 0,
    };
  }
  return { result: 'error', message: 'metode tidak dikenal' };
}

function pushTelemetry(dev, patch, addDerived = true) {
  const ts = Date.now();
  for (const [key, value] of Object.entries(patch)) {
    dev.telemetry[key] ??= [];
    const arr = dev.telemetry[key];
    const last = arr[arr.length - 1];
    if (last && ts - last.ts < 1000) arr[arr.length - 1] = { ts, value };
    else arr.push({ ts, value });
    if (arr.length > 2000) arr.splice(0, arr.length - 2000);
  }
  if (addDerived) {
    dev.server.active = true;
    dev.server.lastActivityTime = ts;
  }
}

function tickDevice(dev) {
  if (!dev.online) return;
  const now = Date.now();
  const phase = now / 3.6e6;
  const temp = 54 + Math.sin(phase * 1.3) * 3 + rnd(0.6);
  const rh = 68 - Math.sin(phase * 0.9) * 9 + rnd(1.6);
  const manualFan = dev.shared.controlMode === 'MANUAL';
  const fan = manualFan
    ? (dev.shared.manualFanState ? 1 : 0)
    : (rh >= dev.shared.humidityOn || temp >= dev.shared.tempOn ? 1 : 0);
  const fanReason = manualFan
    ? (fan ? 'manual_on' : 'manual_off')
    : fan ? (rh >= dev.shared.humidityOn ? 'rh_high' : 'temp_high') : 'idle';
  const manualTec = dev.shared.tecMode === 'MANUAL';
  const tecPWM = manualTec
    ? (dev.shared.tecManualState ? dev.shared.tecPower : 0)
    : (temp <= dev.shared.tecTempOn ? dev.shared.tecPower : 0);
  const weight = Math.max(0, dev.lastWeight + rnd(0.0008));
  dev.lastWeight = weight;

  pushTelemetry(dev, {
    temperature: +temp.toFixed(1),
    humidity: +clamp(rh, 25, 98).toFixed(1),
    activeHumidity: +clamp(rh - 2, 20, 98).toFixed(1),
    weight: +weight.toFixed(3),
    rawWeight: Math.round(weight * 21500),
    fan,
    fanState: Boolean(fan),
    fanReason,
    tec: tecPWM > 0 ? 1 : 0,
    tecState: tecPWM > 0,
    tecPWM,
    tecReason: manualTec ? (tecPWM > 0 ? 'manual_on' : 'manual_off') : (tecPWM > 0 ? 'temp_low' : 'temp_ok'),
    tecMode: dev.shared.tecMode,
    tecOverTemperature: false,
    wifiRSSI: -60 - Math.round(Math.random() * 6),
    targetReached: false,
  });
}

setInterval(() => {
  for (const dev of devices) tickDevice(dev);
}, TICK_MS);

// Seeded history harus terlihat "baru" saat pertama dibuka.
for (const dev of devices) tickDevice(dev);

function json(res, code, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 2e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve(null);
      try { resolve(JSON.parse(data)); } catch { resolve(null); }
    });
    req.on('error', reject);
  });
}

function authed(req) {
  return req.headers['x-authorization'] === `Bearer ${TOKEN}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;
  if (req.method === 'OPTIONS') return json(res, 204);

  try {
    // ---------- auth ----------
    if (path === '/api/auth/login' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body?.username || !body?.password) return json(res, 401, { message: 'Email dan kata sandi wajib diisi' });
      return json(res, 200, { token: TOKEN, refreshToken: REFRESH });
    }
    if (path === '/api/auth/token' && req.method === 'POST') {
      return json(res, 200, { token: TOKEN, refreshToken: REFRESH });
    }
    if (path === '/api/auth/logout' && req.method === 'POST') return json(res, 200);
    if (path === '/api/auth/user') {
      if (!authed(req)) return json(res, 401, { message: 'Unauthorized' });
      return json(res, 200, {
        email: 'operator@bio-cure.test', firstName: 'Operator', lastName: 'Mock',
        authority: 'TENANT_ADMIN',
      });
    }

    // ---------- kendali khusus pengujian ----------
    if (path === '/__mock/state') {
      return json(res, 200, devices.map((d) => ({
        id: d.id, name: d.name, online: d.online, weight: d.lastWeight,
        calibrated: d.client.scaleCalibrated,
        controlMode: d.shared.controlMode, manualFanState: d.shared.manualFanState,
        tecMode: d.shared.tecMode, tecManualState: d.shared.tecManualState,
        configVersion: d.shared.configVersion, appliedConfigVersion: d.client.appliedConfigVersion,
      })));
    }
    if (path === '/__mock/set' && req.method === 'POST') {
      const body = await readBody(req);
      const dev = byId.get(body?.device) ?? devices[Number(body?.index ?? 0)];
      if (!dev) return json(res, 404, { message: 'device not found' });
      if (typeof body.online === 'boolean') {
        dev.online = body.online;
        dev.server.active = body.online;
        dev.server.lastActivityTime = Date.now();
      }
      if (typeof body.weight === 'number') {
        dev.lastWeight = body.weight;
        pushTelemetry(dev, { weight: body.weight }, false);
      }
      if (typeof body.calibrated === 'boolean') dev.client.scaleCalibrated = body.calibrated;
      return json(res, 200, { ok: true });
    }

    if (!authed(req)) return json(res, 401, { message: 'Unauthorized' });

    // ---------- perangkat ----------
    if (path === '/api/user/devices' || path === '/api/tenant/devices') {
      const data = devices.map((d) => ({
        id: { id: d.id, entityType: 'DEVICE' },
        name: d.name, label: d.name, createdTime: Date.now() - 86400e3,
      }));
      return json(res, 200, { data, totalPages: 1, hasNext: false });
    }
    let m = /^\/api\/device\/([^/]+)$/.exec(path);
    if (m) {
      const dev = byId.get(decodeURIComponent(m[1]));
      if (!dev) return json(res, 404, { message: 'Device not found' });
      return json(res, 200, { id: { id: dev.id }, name: dev.name, label: dev.name });
    }
    m = /^\/api\/alarm\/DEVICE\/([^/]+)$/.exec(path);
    if (m) return json(res, 200, { data: [], totalPages: 0, hasNext: false });

    // ---------- telemetri ----------
    m = /^\/api\/plugins\/telemetry\/DEVICE\/([^/]+)\/values\/timeseries$/.exec(path);
    if (m) {
      const dev = byId.get(decodeURIComponent(m[1]));
      if (!dev) return json(res, 404, { message: 'Device not found' });
      const keys = (url.searchParams.get('keys') ?? '').split(',').filter(Boolean);
      const start = url.searchParams.get('startTs');
      const end = url.searchParams.get('endTs');
      if (start == null && end == null) return json(res, 200, latestOf(dev, keys));
      return json(res, 200, historyOf(
        dev, keys, Number(start), Number(end),
        Number(url.searchParams.get('interval') ?? 0),
        url.searchParams.get('agg') ?? 'NONE',
      ));
    }

    // ---------- atribut ----------
    m = /^\/api\/plugins\/telemetry\/DEVICE\/([^/]+)\/values\/attributes\/([A-Z_]+)$/.exec(path);
    if (m) {
      const dev = byId.get(decodeURIComponent(m[1]));
      if (!dev) return json(res, 404, { message: 'Device not found' });
      const scope = m[2];
      const all = scope === 'SHARED_SCOPE' ? dev.shared
        : scope === 'CLIENT_SCOPE' ? dev.client
          : dev.server;
      const keys = url.searchParams.get('keys');
      if (!keys) return json(res, 200, attrList(all));
      const picked = Object.fromEntries(keys.split(',').filter((k) => k in all).map((k) => [k, all[k]]));
      return json(res, 200, attrList(picked));
    }
    m = /^\/api\/plugins\/telemetry\/DEVICE\/([^/]+)\/attributes\/([A-Z_]+)$/.exec(path);
    if (m && req.method === 'POST') {
      const dev = byId.get(decodeURIComponent(m[1]));
      if (!dev) return json(res, 404, { message: 'Device not found' });
      const body = await readBody(req);
      const scope = m[2];
      if (scope === 'SHARED_SCOPE') {
        Object.assign(dev.shared, body ?? {});
        // Tiru ESP32: terapkan lalu laporkan appliedConfigVersion.
        setTimeout(() => {
          if (!dev.online) return;
          dev.client.appliedConfigVersion = dev.shared.configVersion;
          dev.server.lastActivityTime = Date.now();
        }, 650);
      } else if (scope === 'SERVER_SCOPE') {
        Object.assign(dev.server, body ?? {});
      } else if (scope === 'CLIENT_SCOPE') {
        Object.assign(dev.client, body ?? {});
      }
      return json(res, 200);
    }

    // ---------- RPC dua arah ----------
    m = /^\/api\/plugins\/rpc\/twoway\/([^/]+)$/.exec(path);
    if (m && req.method === 'POST') {
      const dev = byId.get(decodeURIComponent(m[1]));
      if (!dev) return json(res, 404, { message: 'Device not found' });
      if (!dev.online) return json(res, 504, { message: 'Device is offline' });
      const body = await readBody(req);
      const reply = rpcReply(dev, body?.method, body?.params);
      if (!reply) return json(res, 504, { message: 'Device is offline' });
      setTimeout(() => json(res, 200, reply), 350);
      return;
    }

    return json(res, 404, { message: `Mock belum menangani ${req.method} ${path}` });
  } catch (err) {
    return json(res, 500, { message: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Mock ThingsBoard: http://${HOST}:${PORT}`);
  console.log(`Panel: http://localhost:5600/?tb=http://${HOST}:${PORT}`);
  console.log('Login dengan email + kata sandi apa saja.');
});
