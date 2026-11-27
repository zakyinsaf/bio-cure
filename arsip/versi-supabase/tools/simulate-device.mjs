// tools/simulate-device.mjs — ESP32 tiruan untuk mengembangkan aplikasi (Node 18+)
// SUPABASE_URL=... SUPABASE_KEY=... DEVICE_KEY=... node tools/simulate-device.mjs
const env = process.env;
const URL_INGEST = `${env.SUPABASE_URL}/rest/v1/rpc/ingest`;
const DEVICE_ID = env.DEVICE_ID ?? 'biocure-01';
const SPEED = Number(env.SPEED ?? 60);      // 60 → 1 detik nyata = 1 menit simulasi
const SEND_EVERY_S = 5;                     // jeda kirim (detik nyata)

const th0 = { tec_on: 35, tec_off: 40, fan_temp_on: 55, fan_temp_off: 50, fan_rh_on: 65,
  fan_rh_off: 55, fan_rh_min_temp: 35, t_safe: 65, v_cut: 11.9, v_resume: 12.3 };
let cfg = { version: 0, fan_mode: 'auto', tec_mode: 'auto', estop: false, batch_active: false, thresholds: th0 };
let simT = Date.now(), T = 30, soc = 0.8, fish = null, wasActive = false, acks = [];
const s = { hot: false, humid: false, heat: false, batLock: false, fan: false, tec: false, fanWhy: 'idle', tecWhy: 'no_batch' };

const es = (t) => 0.6108 * Math.exp((17.27 * t) / (t + 237.3));          // kPa
function weather(ms) {
  const h = (ms / 3.6e6 + 7) % 24;                                       // jam WIB
  const sun = Math.max(0, Math.sin((Math.PI * (h - 6.75)) / 12));
  const warm = 0.5 * (1 + Math.cos((2 * Math.PI * (h - 14.5)) / 24));
  return { G: 900 * sun, tAmb: 25 + 7 * warm, rhAmb: 92 - 30 * warm };
}

function control(t, rh, v, th) {                                         // sama dengan firmware/control.h
  if (t >= th.fan_temp_on) s.hot = true; else if (t <= th.fan_temp_off) s.hot = false;
  if (rh >= th.fan_rh_on && t >= th.fan_rh_min_temp) s.humid = true;
  else if (rh <= th.fan_rh_off || t < th.fan_rh_min_temp) s.humid = false;
  if (t <= th.tec_on) s.heat = true; else if (t >= th.tec_off) s.heat = false;
  if (!s.batLock && v < th.v_cut) s.batLock = true; else if (s.batLock && v >= th.v_resume) s.batLock = false;
  const safe = t >= th.t_safe, fm = cfg.fan_mode, tm = cfg.tec_mode;
  [s.fan, s.fanWhy] = cfg.estop ? [false, 'estop'] : safe ? [true, 'safety'] : fm === 'on' ? [true, 'manual_on']
    : fm === 'off' ? [false, 'manual_off'] : s.hot ? [true, 'temp_high'] : s.humid ? [true, 'rh_high'] : [false, 'idle'];
  [s.tec, s.tecWhy] = cfg.estop ? [false, 'estop'] : safe ? [false, 'temp_safe'] : s.batLock ? [false, 'battery_low']
    : tm === 'off' ? [false, 'manual_off'] : tm === 'on' ? [true, 'manual_on'] : !cfg.batch_active ? [false, 'no_batch']
    : s.hot ? [false, 'fan_hot'] : s.heat ? [true, 'temp_low'] : [false, 'temp_ok'];
}

function physics(dtS) {                                                  // satu langkah ≤ 30 detik simulasi
  const { G, tAmb, rhAmb } = weather(simT), dtH = dtS / 3600;
  const teq = tAmb + (0.029 * G + (s.tec ? 15 : 0)) / (s.fan ? 1.65 : 1);
  T += (teq - T) * (1 - Math.exp(-dtH / 0.25));
  const e = (rhAmb / 100) * es(tAmb) + (fish ? 1.2 : 0) / (s.fan ? 4 : 1);
  const rh = Math.min(99, (100 * e) / es(T));
  if (fish) {
    const r = rh / 100, Xe = 0.06 + 0.15 * r * r + 4.5 * Math.max(0, r - 0.72) ** 1.3;
    const k = 0.065 * Math.exp(0.055 * (T - 45)) * (s.fan ? 1.3 : 1) * (fish.X < Xe ? 0.5 : 1);
    fish.X -= k * (fish.X - Xe) * dtH;
  }
  const load = 1.2 + (s.fan ? 1.8 : 0) + (s.tec ? 60 : 0);              // W
  soc = Math.min(1, Math.max(0, soc + ((20 * (G / 1000) * 0.75 - load) * dtH) / 84));
  simT += dtS * 1000;
  return rh;
}

async function tick() {
  const simS = SEND_EVERY_S * SPEED, steps = Math.max(1, Math.ceil(simS / 30));
  let rh = 0;
  for (let i = 0; i < steps; i++) rh = physics(simS / steps);
  if (cfg.batch_active) wasActive = true;
  else if (wasActive) { fish = null; wasActive = false; }                // batch diakhiri → ikan diangkat
  const v = 11.75 + 0.95 * soc - (s.tec ? 0.15 : 0);
  control(T, rh, v, cfg.thresholds ?? th0);
  const w = fish ? fish.dry * (1 + fish.X) : 0;
  const reading = { ts: Math.floor(Date.now() / 1000), t: +T.toFixed(1), rh: +rh.toFixed(1),
    w: +(w + (Math.random() - 0.5) * 0.004).toFixed(3), v: +v.toFixed(2), fan: +s.fan, tec: +s.tec,
    fan_why: s.fanWhy, tec_why: s.tecWhy, cfg: cfg.version };
  try {
    const res = await fetch(URL_INGEST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}` },
      body: JSON.stringify({ p_device_id: DEVICE_ID, p_device_key: env.DEVICE_KEY, p_readings: [reading],
        p_acks: acks, p_meta: { ip: '10.0.0.99', rssi: -60, fw: 'sim-0.1', uptime: Math.round(process.uptime()) } }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const body = await res.json();
    cfg = body.config; acks = [];
    for (const c of body.commands) {
      if (c.type === 'tare') {
        if (cfg.batch_active) { acks.push({ id: c.id, result: 'busy' }); continue; }
        fish = null;
        setTimeout(() => { fish = { dry: 3 * 0.25, X: 3 }; }, 15000);     // 15 dtk kemudian: 3 kg ikan, KA 75%
      }
      acks.push({ id: c.id, result: 'ok' });
    }
    console.log('jam simulasi', new Date(simT + 7 * 3.6e6).toISOString().slice(11, 16), 'WIB', reading);
  } catch (err) {
    console.error('gagal kirim:', err.message);
  }
}

setInterval(tick, SEND_EVERY_S * 1000);
tick();
