// tools/lab/simulator.mjs — ESP32 tiruan yang bicara MQTT ke broker lokal.
// Topik mengikuti kontrak di docs/kontrak-mqtt.md.
import fs from 'node:fs';
import path from 'node:path';
import mqtt from 'mqtt';
import { DeviceModel } from './device-model.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startSimulator({
  url = 'mqtt://127.0.0.1:1883',
  deviceId = 'biocure-01',
  variant = 0,
  persistPath = path.resolve('.local/device.json'),
  reset = false,
} = {}) {
  if (reset) {
    try { fs.rmSync(persistPath, { force: true }); } catch { /* abaikan */ }
  }

  let persisted = null;
  try { persisted = JSON.parse(fs.readFileSync(persistPath, 'utf8')); } catch { /* mulai baru */ }

  const model = new DeviceModel({ deviceId, speed: 60, persisted, variant });
  const tag = `[sim ${deviceId}]`;
  const prefix = `biocure/v1/${deviceId}`;
  const topics = {
    telemetry: `${prefix}/telemetry`,
    state: `${prefix}/state`,
    config: `${prefix}/config`,
    presence: `${prefix}/presence`,
    cmd: `${prefix}/cmd`,
    ack: `${prefix}/ack`,
    event: `${prefix}/event`,
  };

  let eventSeq = 0;
  let saveTimer = null;
  let connected = false;
  let lastStateJson = '';
  let lastConfigJson = '';

  const client = mqtt.connect(url, {
    clientId: `biocure-sim-${deviceId}`,
    clean: true,
    reconnectPeriod: 2000,
    connectTimeout: 5000,
    will: {
      topic: topics.presence,
      payload: JSON.stringify({ online: false, ts: Date.now(), fw: '4.0.0-lab', mode: 'offline' }),
      qos: 1,
      retain: true,
    },
  });

  const publish = (topic, payload, { retain = false, qos = 1 } = {}) => {
    if (!connected) return;
    client.publish(topic, JSON.stringify(payload), { qos, retain });
  };

  const event = (type, title, body = null, level = 'info') => {
    publish(topics.event, {
      id: `evt_${Date.now()}_${++eventSeq}`,
      ts: Date.now(),
      type,
      level,
      title,
      body,
    });
  };

  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(persistPath), { recursive: true });
        fs.writeFileSync(persistPath, JSON.stringify(model.snapshotPersist(), null, 2));
      } catch (e) {
        console.error(`${tag} gagal menyimpan state:`, e.message);
      }
    }, 250);
  };

  const publishState = ({ force = false } = {}) => {
    const payload = model.statePayload();
    const json = JSON.stringify(payload);
    if (!force && json === lastStateJson) return;
    lastStateJson = json;
    publish(topics.state, payload, { retain: true });
  };

  const publishConfig = ({ force = false } = {}) => {
    const payload = model.configPayload();
    const json = JSON.stringify(payload);
    if (!force && json === lastConfigJson) return;
    lastConfigJson = json;
    publish(topics.config, payload, { retain: true });
  };

  const publishPresence = () => {
    publish(topics.presence, model.presencePayload(), { retain: true });
  };

  const publishTelemetry = () => {
    if (!model.wifiOnline) return;
    publish(topics.telemetry, model.telemetry());
  };

  let rebootTimer = null;
  const handleCommand = async (cmd) => {
    if (!cmd || !cmd.id) return;
    const isSim = cmd.type === 'sim';
    if (!model.wifiOnline && !isSim) {
      // Alat tidak menerima perintah saat jaringan putus. Web akan timeout.
      return;
    }

    const issuedAt = Number(cmd.issuedAt) || Date.now();
    const delay = isSim ? 20 : 45 + Math.round(Math.random() * 120);
    await sleep(delay);

    const result = model.applyCommand(cmd);
    const latencyMs = Date.now() - issuedAt;

    if (cmd.type === 'setConfig' && result.ok) {
      publishConfig({ force: true });
      event('config', 'Pengaturan diterapkan alat', `Versi konfigurasi ${model.configVersion}`, 'success');
      persist();
    }
    if ((cmd.type === 'setFan' || cmd.type === 'setTec') && result.ok) {
      const applied = result.applied ?? {};
      const body = cmd.type === 'setFan'
        ? `Kipas ${applied.fan ? 'nyala' : 'mati'} · ${applied.fanMode ?? ''}`
        : `TEC ${applied.tec ? 'nyala' : 'mati'} · PWM ${applied.tecPWM ?? 0}% · ${applied.tecMode ?? ''}`;
      event('command', cmd.type === 'setFan' ? 'Perintah kipas diterapkan' : 'Perintah TEC diterapkan', body, 'success');
      persist();
    }
    if (cmd.type === 'sim' && result.ok) {
      const a = cmd.payload?.action;
      if (a === 'sensorError') event('sensor', result.applied.sensorOk ? 'Sensor suhu normal' : 'Sensor suhu error', result.applied.sensorOk ? null : 'Kipas dinyalakan, TEC dikunci.', result.applied.sensorOk ? 'success' : 'danger');
      if (a === 'wifiDrop') event('network', result.applied.wifiOnline ? 'Jaringan tersambung' : 'Jaringan diputus', result.applied.wifiOnline ? null : 'Perintah dari web tidak akan dijawab sampai tersambung lagi.', result.applied.wifiOnline ? 'success' : 'warn');
      if (a === 'forceNight') event('clock', result.applied.forceNight ? 'Mode malam dipaksa' : 'Mode malam normal', null, 'info');
      if (a === 'fishOn') event('batch', 'Ikan dimasukkan ke rak', `Target ${result.applied.batch.target} kg`, 'info');
      if (a === 'fishOff') event('batch', 'Ikan diangkat dari rak', null, 'info');
      if (a === 'wifiDrop') publishPresence();
      if (a === 'setTemp') event('sensor', 'Suhu simulasi diubah', `${result.applied.temperature} °C`, 'info');
      persist();
    }
    if (cmd.type === 'reboot' && result.ok) {
      event('system', 'Alat dimulai ulang', null, 'warn');
      model.wifiOnline = false;
      publishPresence();
      clearTimeout(rebootTimer);
      rebootTimer = setTimeout(() => {
        model.wifiOnline = true;
        publishPresence();
        event('system', 'Alat kembali online', null, 'success');
        publishTelemetry();
      }, 2500);
    }

    publishState({ force: true });
    publish(topics.ack, {
      id: cmd.id,
      ok: result.ok,
      ts: Date.now(),
      issuedAt,
      latencyMs,
      applied: result.applied ?? null,
      error: result.error ?? null,
    });
  };

  client.on('connect', () => {
    connected = true;
    console.log(`${tag} tersambung ke ${url}`);
    client.subscribe(topics.cmd, { qos: 1 });
    publishPresence();
    publishState({ force: true });
    publishConfig({ force: true });
    event('system', 'ESP32 tiruan siap', `Firmware 4.0.0-lab · ${deviceId}`, 'success');
    persist();
  });

  client.on('message', (topic, buf) => {
    if (topic !== topics.cmd) return;
    let cmd;
    try { cmd = JSON.parse(buf.toString()); } catch { return; }
    handleCommand(cmd).catch((e) => console.error(`${tag} command error:`, e.message));
  });

  client.on('close', () => { connected = false; });
  client.on('error', (e) => console.error(`${tag} MQTT error:`, e.message));

  const TICK_MS = 1000;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const dt = (now - last) / 1000;
    last = now;
    const wasReached = model.targetReached;
    model.tick(dt * model.speed);
    if (!wasReached && model.targetReached) {
      event('target', 'Target kering tercapai', `Berat ${model.weight.toFixed(3)} kg · target ${model.targetWeight().toFixed(3)} kg`, 'success');
      persist();
    }
    publishTelemetry();
    publishState();
  }, TICK_MS);

  const saveLoop = setInterval(() => persist(), 5000);

  return {
    model,
    topics,
    close() {
      clearInterval(timer);
      clearInterval(saveLoop);
      clearTimeout(saveTimer);
      clearTimeout(rebootTimer);
      persist();
      return new Promise((resolve) => client.end(false, {}, resolve));
    },
  };
}
