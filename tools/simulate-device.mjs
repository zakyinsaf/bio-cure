// tools/simulate-device.mjs — ESP32 tiruan untuk ThingsBoard (HTTP Device API, Node 18+)
// Meniru firmware/BIO-CURE V2.1: kipas exhaust, pemanas TEC (PWM, mode malam), load cell (tare/kalibrasi lewat RPC), target kering.
// Siang/malam dipercepat: 1 detik nyata = SPEED detik simulasi (bawaan 60 → 1 menit).
//
// PowerShell:
//   $env:TB_TOKEN="<access token perangkat>"; node tools/simulate-device.mjs
// Opsional: $env:TB_URL (bawaan https://thingsboard.cloud), $env:SPEED, $env:SEND_EVERY_S
// Matikan ESP32 asli dulu: keduanya memakai perangkat ThingsBoard yang sama.

const BASE = process.env.TB_URL ?? 'https://thingsboard.cloud';
const TOKEN = process.env.TB_TOKEN;
const SPEED = Number(process.env.SPEED ?? 60);
const SEND_EVERY_S = Number(process.env.SEND_EVERY_S ?? 5);
if (!TOKEN) {
  console.error('Isi dulu access token perangkat: $env:TB_TOKEN="…"  (ThingsBoard → Devices → Copy access token)');
  process.exit(1);
}
const DEV = `${BASE}/api/v1/${TOKEN}`;

const cfg = {
  controlMode: 'AUTO', manualFanState: false, humiditySource: 'SENSOR', manualHumidity: 50,
  humidityOn: 65, humidityOff: 55, humidityMinTemp: 35, tempOn: 55, tempOff: 50, tempSafe: 65,
  tecMode: 'AUTO', tecManualState: false, tecPower: 50, tecTempOn: 50, tecTempOff: 55,
  tecNightOnly: true, tecNightStart: '18:00', tecNightEnd: '06:00',
  batchActive: false, batchId: 0, targetWeight: 0, configVersion: 0,
};
let simT = Date.now(), T = 30, fish = null, wasActive = false, fan = false, fanReason = 'idle';
let hot = false, humid = false, heat = false, tec = 0, tecReason = 'no_batch', targetReached = false, targetBatch = -1;
const wHist = [];

// ---------- fisika sederhana kotak pengering ----------
const es = (t) => 0.6108 * Math.exp((17.27 * t) / (t + 237.3));                 // kPa
function weather(ms) {
  const h = (ms / 3.6e6 + 7) % 24;                                            // jam WIB
  const sun = Math.max(0, Math.sin((Math.PI * (h - 6.75)) / 12));
  const warm = 0.5 * (1 + Math.cos((2 * Math.PI * (h - 14.5)) / 24));
  return { G: 900 * sun, tAmb: 25 + 7 * warm, rhAmb: 92 - 30 * warm };
}
function physics(dtS) {
  const { G, tAmb, rhAmb } = weather(simT), dtH = dtS / 3600;
  const teq = tAmb + (0.029 * G + 30 * (tec / 100)) / (fan ? 1.65 : 1);   // TEC 100% ≈ +30 °C
  T += (teq - T) * (1 - Math.exp(-dtH / 0.25));
  const e = (rhAmb / 100) * es(tAmb) + (fish ? 1.2 : 0) / (fan ? 4 : 1);
  const rh = Math.min(99, (100 * e) / es(T));
  if (fish) {
    const r = rh / 100, Xe = 0.06 + 0.15 * r * r + 4.5 * Math.max(0, r - 0.72) ** 1.3;
    const k = 0.065 * Math.exp(0.055 * (T - 45)) * (fan ? 1.3 : 1) * (fish.X < Xe ? 0.5 : 1);
    fish.X -= k * (fish.X - Xe) * dtH;
  }
  simT += dtS * 1000;
  return rh;
}

// ---------- logika kipas: sama dengan runControl() di firmware ----------
function control(t, rhSensor) {
  const manualRh = cfg.humiditySource === 'MANUAL';
  const rh = manualRh ? cfg.manualHumidity : rhSensor;
  if (t >= cfg.tempOn) hot = true; else if (t <= cfg.tempOff) hot = false;
  const warm = t >= cfg.humidityMinTemp;
  if (rh >= cfg.humidityOn && warm) humid = true; else if (rh <= cfg.humidityOff || !warm) humid = false;
  if (t >= cfg.tempSafe) [fan, fanReason] = [true, 'safety'];
  else if (cfg.controlMode === 'MANUAL') [fan, fanReason] = [cfg.manualFanState, cfg.manualFanState ? 'manual_on' : 'manual_off'];
  else if (hot) [fan, fanReason] = [true, 'temp_high'];
  else if (humid) [fan, fanReason] = [true, 'rh_high'];
  else if (rh >= cfg.humidityOn && !warm) [fan, fanReason] = [false, 'rh_cold'];
  else [fan, fanReason] = [false, 'idle'];

  // pemanas TEC: sama dengan runControl() di firmware V2.1
  if (t <= cfg.tecTempOn) heat = true; else if (t >= cfg.tecTempOff) heat = false;
  const mins = (v) => { const [h, m] = String(v).split(':').map(Number); return h * 60 + m; };
  const wib = new Date(simT + 7 * 3.6e6);
  const now = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  const a = mins(cfg.tecNightStart), b = mins(cfg.tecNightEnd);
  const night = a > b ? now >= a || now < b : now >= a && now < b;
  const set = (p, why) => { tec = p; tecReason = why; };
  if (t >= cfg.tempSafe) set(0, 'safety');
  else if (cfg.tecMode === 'MANUAL') set(cfg.tecManualState ? cfg.tecPower : 0, cfg.tecManualState ? 'manual_on' : 'manual_off');
  else if (!cfg.batchActive) set(0, 'no_batch');
  else if (cfg.tecNightOnly && !night) set(0, 'day');
  else if (hot) set(0, 'fan_hot');
  else if (heat) set(cfg.tecPower, 'temp_low');
  else set(0, 'temp_ok');
  return rh;
}

// ---------- HTTP ----------
async function post(path, body) {
  const res = await fetch(DEV + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status} ${await res.text()}`);
}

async function loadShared() {
  const keys = Object.keys(cfg).join(',');
  const res = await fetch(`${DEV}/attributes?sharedKeys=${keys}`);
  if (!res.ok) throw new Error(`atribut → HTTP ${res.status}`);
  const { shared = {} } = await res.json();
  const before = cfg.configVersion;
  for (const k of Object.keys(cfg)) {
    if (shared[k] === undefined) continue;
    cfg[k] = typeof cfg[k] === 'string' && !k.startsWith('tecNight') ? String(shared[k]).toUpperCase() : shared[k];
  }
  if (cfg.configVersion !== before) await sendClientAttributes();
}

async function sendClientAttributes() {
  await post('/attributes', { firmwareVersion: 'sim-2.1', deviceModel: 'Simulator', weightUnit: 'kg', scaleCalibrated: true, appliedConfigVersion: cfg.configVersion });
}

// RPC dari aplikasi (tare, calibrate, reboot) — long polling
async function rpcLoop() {
  for (;;) {
    try {
      const res = await fetch(`${DEV}/rpc?timeout=20000`);
      if (res.status !== 200) { await res.text(); continue; }      // 408 = tidak ada perintah
      const text = await res.text();
      if (!text) continue;
      const req = JSON.parse(text);
      let reply = { result: 'ok' };
      if (req.method === 'tare') {
        if (cfg.batchActive) reply = { result: 'busy' };
        else {
          fish = null;
          setTimeout(() => { fish = { dry: 3 * 0.25, X: 3 }; console.log('3 kg ikan dimasukkan ke rak (KA 75%)'); }, 15000);
        }
      } else if (req.method === 'calibrate') {
        reply = cfg.batchActive ? { result: 'busy' } : { result: 'ok', factor: 21500 };
      } else if (!['reboot', 'getStatus'].includes(req.method)) {
        reply = { result: 'error', message: 'metode tidak dikenal' };
      }
      await post(`/rpc/${req.id}`, reply);
      console.log(`RPC ${req.method} → ${reply.result}`);
    } catch (err) {
      console.error('RPC gagal:', err.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

let tickNo = 0;
async function tick() {
  const simS = SEND_EVERY_S * SPEED, steps = Math.max(1, Math.ceil(simS / 30));
  let rh = 0;
  for (let i = 0; i < steps; i++) rh = physics(simS / steps);
  if (cfg.batchActive) wasActive = true;
  else if (wasActive) { fish = null; wasActive = false; console.log('Batch selesai: ikan diangkat dari rak'); }
  const activeRh = control(T, rh);
  const w = +((fish ? fish.dry * (1 + fish.X) : 0) + (Math.random() - 0.5) * 0.004).toFixed(3);

  // target kering: median 5 berat terakhir ≤ targetWeight
  if (!cfg.batchActive) { targetReached = false; targetBatch = -1; wHist.length = 0; }
  else {
    if (targetBatch !== cfg.batchId) { targetBatch = cfg.batchId; targetReached = false; wHist.length = 0; }
    wHist.push(w); if (wHist.length > 5) wHist.shift();
    const med = [...wHist].sort((a, b) => a - b)[2];
    if (wHist.length === 5 && cfg.targetWeight > 0 && med <= cfg.targetWeight && !targetReached) {
      targetReached = true;
      console.log('TARGET KERING TERCAPAI');
    }
  }

  const t = { temperature: +T.toFixed(1), humidity: +rh.toFixed(1), activeHumidity: +activeRh.toFixed(1), weight: Math.max(0, w),
    fan: fan ? 1 : 0, fanState: fan, fanReason, tec: tec > 0 ? 1 : 0, tecState: tec > 0, tecPWM: tec, tecReason, tecMode: cfg.tecMode,
    wifiRSSI: -60 - Math.round(Math.random() * 6) };
  if (cfg.batchActive) t.targetReached = targetReached;
  try {
    if (tickNo++ % 3 === 0) await loadShared();
    await post('/telemetry', t);
    console.log('jam simulasi', new Date(simT + 7 * 3.6e6).toISOString().slice(11, 16), 'WIB', JSON.stringify(t));
  } catch (err) {
    console.error('gagal kirim:', err.message);
  }
}

await sendClientAttributes().catch((e) => console.error('atribut client gagal:', e.message));
rpcLoop();
setInterval(tick, SEND_EVERY_S * 1000);
tick();
