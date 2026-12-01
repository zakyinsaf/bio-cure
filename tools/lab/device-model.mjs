// tools/lab/device-model.mjs — model perilaku ESP32 BIO-CURE untuk lab lokal.
// Model ini sengaja dibuat kecil dan deterministik supaya UI bisa diuji tanpa alat.
// Logika kipas/TEC mengikuti maksud firmware V3, tetapi memakai mode aman yang lebih jelas:
// sensor error → kipas nyala, TEC mati.

export const DEFAULT_CONFIG = {
  fan: {
    humidityOn: 65,
    humidityOff: 55,
    humidityMinTemp: 35,
    tempOn: 55,
    tempOff: 50,
    tempSafe: 65,
  },
  tec: {
    power: 50,
    tempOn: 50,
    tempOff: 55,
    nightOnly: true,
    nightStart: '18:00',
    nightEnd: '06:00',
  },
};

const SOFTWARE_TEMP_LIMIT = 70;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const hhmm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? ''));

function minutesOf(value) {
  const [h, m] = String(value ?? '').split(':').map(Number);
  return h * 60 + m;
}

function isNightAt(simMs, start, end) {
  const wib = new Date(simMs + 7 * 3600e3);
  const now = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  const a = minutesOf(start);
  const b = minutesOf(end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return a > b ? now >= a || now < b : now >= a && now < b;
}

// Fisika kotak pengering yang disederhanakan. 1 detik nyata = `speed` detik simulasi.
function weather(simMs) {
  const wibHour = ((simMs / 3.6e6 + 7) % 24 + 24) % 24;
  const sun = Math.max(0, Math.sin((Math.PI * (wibHour - 6.75)) / 12));
  const warm = 0.5 * (1 + Math.cos((2 * Math.PI * (wibHour - 14.5)) / 24));
  return { sun, tAmb: 25 + 7 * warm, rhAmb: 92 - 30 * warm };
}

const es = (t) => 0.6108 * Math.exp((17.27 * t) / (t + 237.3));

export class DeviceModel {
  constructor({ deviceId = 'biocure-01', speed = 60, persisted = null, variant = 0 } = {}) {
    this.deviceId = deviceId;
    this.speed = speed;
    this.variant = variant;
    this.simMs = Date.now() + variant * 19 * 60e3;
    this.startedAt = Date.now();
    this.seq = 0;
    this.configVersion = Number(persisted?.configVersion) || 1;
    this.config = structuredClone(persisted?.config ?? DEFAULT_CONFIG);
    this.mode = {
      fan: persisted?.mode?.fan === 'MANUAL' ? 'MANUAL' : 'AUTO',
      tec: persisted?.mode?.tec === 'MANUAL' ? 'MANUAL' : 'AUTO',
    };
    this.manual = { fan: Boolean(persisted?.manual?.fan), tec: Boolean(persisted?.manual?.tec) };
    this.fan = false;
    this.fanReason = 'idle';
    this.tec = false;
    this.tecPWM = 0;
    this.tecReason = 'no_batch';
    this.sensorOk = true;
    this.wifiOnline = true;
    this.forceNight = false;
    this.temperature = 29 + (variant % 4) * 1.4;
    this.humidity = 68 + (variant % 3) * 3;
    this.rawWeight = 0;
    this.weight = 0;
    this.activeHumidity = 70;
    this.batch = persisted?.batch?.active
      ? {
          id: persisted.batch.id ?? 1,
          active: true,
          product: persisted.batch.product ?? 'Ikan Asin Teri',
          w0: Number(persisted.batch.w0) || 3,
          kaAwal: Number(persisted.batch.kaAwal) || 75,
          kaTarget: Number(persisted.batch.kaTarget) || 40,
          startedAt: persisted.batch.startedAt ?? Date.now(),
          reachedAt: persisted.batch.reachedAt ?? null,
          dryMass: Number(persisted.batch.dryMass) || 0.75,
          water: Number(persisted.batch.water) || 2.25,
        }
      : null;
    this.hot = false;
    this.humid = false;
    this.heat = false;
    this.targetReached = Boolean(persisted?.batch?.reachedAt);
    this.wHist = [];
    this.uptimeBase = Number(persisted?.uptimeBase) || 0;
  }

  snapshotPersist() {
    return {
      configVersion: this.configVersion,
      config: this.config,
      mode: this.mode,
      manual: this.manual,
      uptimeBase: this.uptimeBase + Math.floor((Date.now() - this.startedAt) / 1000),
      batch: this.batch
        ? {
            active: true,
            id: this.batch.id,
            product: this.batch.product,
            w0: this.batch.w0,
            kaAwal: this.batch.kaAwal,
            kaTarget: this.batch.kaTarget,
            startedAt: this.batch.startedAt,
            reachedAt: this.batch.reachedAt,
            dryMass: this.batch.dryMass,
            water: this.batch.water,
          }
        : { active: false },
    };
  }

  uptime() {
    return this.uptimeBase + Math.floor((Date.now() - this.startedAt) / 1000);
  }

  night() {
    if (this.forceNight) return true;
    return isNightAt(this.simMs, this.config.tec.nightStart, this.config.tec.nightEnd);
  }

  tick(dtSeconds = 1) {
    const dtS = Math.max(0.1, dtSeconds);
    this.simMs += dtS * 1000;
    const dtH = dtS / 3600;
    const { sun, tAmb, rhAmb } = weather(this.simMs);

    // Suhu: matahari + TEC, kipas membuang panas.
    const tecHeat = (this.tecPWM / 100) * 34;
    const teq = tAmb + 0.032 * sun * 900 + tecHeat - (this.fan ? 2.5 : 0);
    const tau = this.fan ? 0.10 : 0.28;
    this.temperature += (teq - this.temperature) * (1 - Math.exp(-dtH / tau));
    if (!this.sensorOk) {
      this.temperature = 0;
      this.humidity = 0;
    } else {
      const vapor = (rhAmb / 100) * es(tAmb) + (this.batch ? 1.2 : 0) / (this.fan ? 3.6 : 1);
      this.humidity = clamp((100 * vapor) / es(this.temperature), 5, 99);
    }

    // Berat: model Lewis sederhana, dipercepat supaya progres terlihat di lab.
    if (this.batch) {
      const r = this.humidity / 100;
      const Xe = 0.05 + 0.16 * r * r + 4.5 * Math.max(0, r - 0.72) ** 1.3;
      const X = this.batch.water / this.batch.dryMass;
      const k = 0.075 * Math.exp(0.052 * (this.temperature - 45)) * (this.fan ? 1.35 : 1) * (X < Xe ? 0.4 : 1);
      const loss = k * Math.max(0, X - Xe) * dtH * 18; // pengali demo
      const target = this.batch.dryMass / (1 - this.batch.kaTarget / 100);
      const waterTarget = Math.max(0, target - this.batch.dryMass);
      this.batch.water = Math.max(0, this.batch.water - loss * this.batch.dryMass);
      if (this.targetReached) this.batch.water = Math.max(this.batch.water, waterTarget);
      this.weight = this.batch.dryMass + this.batch.water;
      this.wHist.push(this.weight);
      if (this.wHist.length > 5) this.wHist.shift();
      const med = [...this.wHist].sort((a, b) => a - b)[Math.floor(this.wHist.length / 2)];
      if (!this.targetReached && this.wHist.length >= 5 && med <= target) {
        this.targetReached = true;
        this.batch.reachedAt = Date.now();
        this.batch.water = waterTarget;
        this.weight = target;
      }
    } else {
      this.weight = 0;
      this.targetReached = false;
      this.wHist.length = 0;
    }
    this.rawWeight = Math.round(this.weight * 1000);
    this.control();
    this.seq += 1;
  }

  control() {
    const f = this.config.fan;
    const t = this.config.tec;
    const temp = this.temperature;
    const rh = this.humidity;

    if (!this.sensorOk) {
      this.fan = true;
      this.fanReason = 'sensor_error';
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'sensor_error';
      return;
    }

    // Kipas
    if (temp >= f.tempOn) this.hot = true;
    else if (temp <= f.tempOff) this.hot = false;
    const warmEnough = temp >= f.humidityMinTemp;
    if (rh >= f.humidityOn && warmEnough) this.humid = true;
    else if (rh <= f.humidityOff || !warmEnough) this.humid = false;

    if (temp >= f.tempSafe) {
      this.fan = true;
      this.fanReason = 'safety';
    } else if (this.mode.fan === 'MANUAL') {
      this.fan = this.manual.fan;
      this.fanReason = this.fan ? 'manual_on' : 'manual_off';
    } else if (this.hot) {
      this.fan = true;
      this.fanReason = 'temp_high';
    } else if (this.humid) {
      this.fan = true;
      this.fanReason = 'rh_high';
    } else if (rh >= f.humidityOn && !warmEnough) {
      this.fan = false;
      this.fanReason = 'rh_cold';
    } else {
      this.fan = false;
      this.fanReason = 'idle';
    }

    // TEC
    if (temp >= t.tempOff) this.heat = false;
    else if (temp <= t.tempOn) this.heat = true;

    if (temp >= SOFTWARE_TEMP_LIMIT || temp >= f.tempSafe) {
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'safety';
      return;
    }

    if (this.mode.tec === 'MANUAL') {
      this.tec = this.manual.tec;
      this.tecPWM = this.tec ? t.power : 0;
      this.tecReason = this.tec ? 'manual_on' : 'manual_off';
      return;
    }

    if (!this.batch) {
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'no_batch';
    } else if (t.nightOnly && !this.night()) {
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'day';
    } else if (this.fan && (this.fanReason === 'temp_high' || this.fanReason === 'safety')) {
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'fan_hot';
    } else if (this.heat) {
      this.tec = true;
      this.tecPWM = t.power;
      this.tecReason = 'temp_low';
    } else {
      this.tec = false;
      this.tecPWM = 0;
      this.tecReason = 'temp_ok';
    }
  }

  targetWeight() {
    if (!this.batch) return 0;
    return this.batch.dryMass / (1 - this.batch.kaTarget / 100);
  }

  telemetry() {
    const f = this.config.fan;
    return {
      ts: Date.now(),
      deviceId: this.deviceId,
      seq: this.seq,
      fw: '4.0.0-lab',
      sensorOk: this.sensorOk,
      temperature: this.sensorOk ? round(this.temperature, 1) : null,
      humidity: this.sensorOk ? round(this.humidity, 1) : null,
      activeHumidity: this.sensorOk ? round(this.humidity, 1) : null,
      weight: round(this.weight, 3),
      weightUnit: 'kg',
      rawWeight: this.rawWeight,
      fan: this.fan,
      fanReason: this.fanReason,
      fanMode: this.mode.fan,
      tec: this.tec,
      tecPWM: this.tecPWM,
      tecReason: this.tecReason,
      tecMode: this.mode.tec,
      tecPower: this.config.tec.power,
      tempSafe: f.tempSafe,
      night: this.night(),
      batchActive: Boolean(this.batch),
      batchId: this.batch?.id ?? null,
      batch: this.batch
        ? {
            id: this.batch.id,
            product: this.batch.product,
            w0: this.batch.w0,
            kaAwal: this.batch.kaAwal,
            kaTarget: this.batch.kaTarget,
            startedAt: this.batch.startedAt,
            reachedAt: this.batch.reachedAt,
            targetWeight: round(this.targetWeight(), 3),
          }
        : null,
      targetWeight: round(this.targetWeight(), 3),
      targetReached: this.targetReached,
      rssi: this.wifiOnline ? -58 - Math.round(Math.random() * 6) : null,
      uptime: this.uptime(),
    };
  }

  statePayload() {
    return {
      seq: this.seq,
      ts: Date.now(),
      fan: this.fan,
      fanMode: this.mode.fan,
      fanReason: this.fanReason,
      tec: this.tec,
      tecPWM: this.tecPWM,
      tecMode: this.mode.tec,
      tecReason: this.tecReason,
      sensorOk: this.sensorOk,
      configVersion: this.configVersion,
      safety: {
        fanForced: this.fanReason === 'safety' || this.fanReason === 'sensor_error',
        tecLocked: this.tecReason === 'safety' || this.tecReason === 'sensor_error',
        reason: this.tecReason === 'safety' ? 'Suhu melewati batas aman'
          : this.tecReason === 'sensor_error' ? 'Sensor suhu error'
          : null,
      },
    };
  }

  configPayload() {
    return {
      version: this.configVersion,
      ts: Date.now(),
      fan: { ...this.config.fan },
      tec: { ...this.config.tec },
    };
  }

  presencePayload() {
    return {
      online: this.wifiOnline,
      ts: Date.now(),
      ip: `192.168.1.${42 + this.variant}`,
      ssid: 'Lab-BIO-CURE',
      rssi: this.wifiOnline ? -58 + this.variant - Math.round(Math.random() * 6) : null,
      fw: '4.0.0-lab',
      uptime: this.uptime(),
      mode: this.wifiOnline ? 'station' : 'offline',
    };
  }

  applyCommand(cmd) {
    const type = cmd?.type;
    const p = cmd?.payload ?? {};
    if (type === 'setFan') {
      if (!['AUTO', 'MANUAL'].includes(p.mode)) return { ok: false, error: 'mode kipas tidak dikenal' };
      this.mode.fan = p.mode;
      if (p.mode === 'MANUAL') this.manual.fan = Boolean(p.state);
      this.control();
      return { ok: true, applied: { fan: this.fan, fanMode: this.mode.fan, fanReason: this.fanReason } };
    }
    if (type === 'setTec') {
      if (!['AUTO', 'MANUAL'].includes(p.mode)) return { ok: false, error: 'mode TEC tidak dikenal' };
      if (p.power != null) {
        const power = num(p.power, this.config.tec.power);
        if (power < 0 || power > 100) return { ok: false, error: 'daya TEC harus 0–100%' };
        this.config.tec.power = Math.round(power);
        this.configVersion += 1;
      }
      this.mode.tec = p.mode;
      if (p.mode === 'MANUAL') this.manual.tec = Boolean(p.state);
      this.control();
      return { ok: true, applied: { tec: this.tec, tecPWM: this.tecPWM, tecMode: this.mode.tec, tecReason: this.tecReason } };
    }
    if (type === 'setConfig') {
      const next = structuredClone(this.config);
      if (p.fan) Object.assign(next.fan, p.fan);
      if (p.tec) Object.assign(next.tec, p.tec);
      const err = validateConfig(next);
      if (err) return { ok: false, error: err };
      this.config = next;
      this.configVersion += 1;
      this.control();
      return { ok: true, applied: { configVersion: this.configVersion, config: this.configPayload() } };
    }
    if (type === 'tare') {
      if (this.batch) return { ok: false, error: 'rak masih berisi ikan' };
      this.weight = 0;
      this.rawWeight = 0;
      return { ok: true, applied: { weight: 0 } };
    }
    if (type === 'calibrate') {
      if (this.batch) return { ok: false, error: 'rak masih berisi ikan' };
      return { ok: true, applied: { scaleCalibrated: true } };
    }
    if (type === 'reboot') {
      return { ok: true, applied: { reboot: true } };
    }
    if (type === 'getStatus') {
      return { ok: true, applied: { state: this.statePayload(), config: this.configPayload() } };
    }
    if (type === 'sim') {
      return this.simulate(p);
    }
    return { ok: false, error: `perintah tidak dikenal: ${type}` };
  }

  simulate(p = {}) {
    const action = p.action;
    if (action === 'sensorError') {
      this.sensorOk = !this.sensorOk;
      this.control();
      return { ok: true, applied: { sensorOk: this.sensorOk } };
    }
    if (action === 'wifiDrop') {
      this.wifiOnline = !this.wifiOnline;
      return { ok: true, applied: { wifiOnline: this.wifiOnline } };
    }
    if (action === 'forceNight') {
      this.forceNight = !this.forceNight;
      this.control();
      return { ok: true, applied: { forceNight: this.forceNight } };
    }
    if (action === 'fishOn') {
      if (this.batch) return { ok: false, error: 'sudah ada ikan di rak' };
      const w0 = num(p.weight, 3);
      const kaAwal = num(p.kaAwal, 75);
      const kaTarget = num(p.kaTarget, 40);
      if (!(w0 > 0.1 && kaAwal > kaTarget && kaTarget >= 5 && kaAwal <= 95)) {
        return { ok: false, error: 'data ikan tidak masuk akal' };
      }
      const dryMass = w0 * (1 - kaAwal / 100);
      this.batch = {
        id: (this.batch?.id ?? 0) + 1,
        active: true,
        product: p.product ?? 'Ikan Asin Teri',
        w0,
        kaAwal,
        kaTarget,
        startedAt: Date.now(),
        reachedAt: null,
        dryMass,
        water: w0 - dryMass,
      };
      this.weight = w0;
      this.targetReached = false;
      this.wHist.length = 0;
      this.control();
      return { ok: true, applied: { batch: { id: this.batch.id, w0, target: round(this.targetWeight(), 3) } } };
    }
    if (action === 'fishOff') {
      const id = this.batch?.id ?? null;
      this.batch = null;
      this.weight = 0;
      this.targetReached = false;
      this.wHist.length = 0;
      this.control();
      return { ok: true, applied: { batchEnded: id } };
    }
    if (action === 'setTemp') {
      const v = num(p.value, this.temperature);
      if (v < 0 || v > 90) return { ok: false, error: 'suhu simulasi 0–90 °C' };
      this.temperature = v;
      this.control();
      return { ok: true, applied: { temperature: v } };
    }
    return { ok: false, error: `aksi simulasi tidak dikenal: ${action}` };
  }
}

function round(v, digits) {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

export function validateConfig(c) {
  const f = c.fan;
  const t = c.tec;
  if (!(f.humidityOn >= 0 && f.humidityOn <= 100 && f.humidityOff >= 0 && f.humidityOff <= 100)) {
    return 'Kelembapan harus 0–100%.';
  }
  if (!(f.humidityOff < f.humidityOn)) return 'Kelembapan mati harus lebih kecil dari kelembapan nyala.';
  if (!(f.tempOff < f.tempOn && f.tempOn < f.tempSafe)) return 'Urutan suhu: mati < nyala < batas aman.';
  if (!(f.humidityMinTemp >= 0 && f.humidityMinTemp < f.tempOn)) return 'Suhu minimum buang lembap harus di bawah suhu buang panas.';
  if (!(t.power >= 0 && t.power <= 100)) return 'Daya TEC harus 0–100%.';
  if (!(t.tempOn < t.tempOff)) return 'Suhu TEC nyala harus lebih kecil dari suhu mati.';
  if (!(t.tempOff <= Math.min(f.tempSafe, SOFTWARE_TEMP_LIMIT))) return 'Suhu TEC mati melewati batas aman.';
  if (!(hhmm(t.nightStart) && hhmm(t.nightEnd))) return 'Jam malam harus berformat HH:MM.';
  return null;
}
