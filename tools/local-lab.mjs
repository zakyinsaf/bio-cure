// tools/local-lab.mjs — lab lokal BIO-CURE: broker MQTT + ESP32 tiruan + web baru.
//
//   npm run lab
//   buka http://localhost:5600
//
// Broker MQTT TCP  : mqtt://localhost:1883  (untuk simulator / ESP32 asli nanti)
// Broker MQTT WS   : ws://localhost:5600/mqtt (dipakai browser)
// Web              : http://localhost:5600
//
// Beberapa alat tiruan dijalankan sekaligus. Atur daftarnya lewat env DEVICES:
//   DEVICES=biocure-01,biocure-02 npm run lab
//
// Semua data lab disimpan di .local/ (tidak masuk git). Hapus dengan npm run lab:reset.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { startSimulator } from './lab/simulator.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT ?? 5600);
const MQTT_PORT = Number(process.env.MQTT_PORT ?? 1883);
const DEVICE_IDS = (process.env.DEVICES ?? process.env.DEVICE_IDS ?? 'biocure-01,biocure-02,biocure-03')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);
if (!DEVICE_IDS.length) {
  console.error('Daftar DEVICES kosong. Contoh: DEVICES=biocure-01,biocure-02 npm run lab');
  process.exit(1);
}
const RESET = process.argv.includes('--reset');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

if (!existsSync(path.join(WEB, 'index.html'))) {
  console.error(`Folder web tidak ditemukan: ${WEB}`);
  process.exit(1);
}

const broker = await Aedes.createBroker();
const mqttServer = net.createServer(broker.handle);
mqttServer.listen(MQTT_PORT, '127.0.0.1', () => {
  console.log(`[mqtt] broker TCP  mqtt://localhost:${MQTT_PORT}`);
});
mqttServer.on('error', (err) => {
  console.error(`[mqtt] gagal membuka port ${MQTT_PORT}: ${err.message}`);
  console.error('Hentikan broker lain (mis. Mosquitto) atau set MQTT_PORT.');
  process.exit(1);
});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, broker: 'aedes', devices: DEVICE_IDS, mqttPort: MQTT_PORT }));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(WEB, '.' + rel);
    if (!file.startsWith(WEB + path.sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const body = await fs.readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('tidak ditemukan');
  }
});

const wss = new WebSocketServer({ server, path: '/mqtt' });
wss.on('connection', (socket) => {
  const stream = createWebSocketStream(socket);
  broker.handle(stream);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[web] port ${PORT} sudah dipakai. Coba: PORT=5601 npm run lab`);
  } else {
    console.error(`[web] gagal: ${err.message}`);
  }
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', async () => {
  console.log(`[web] http://localhost:${PORT}`);
  console.log(`[mqtt] broker WS   ws://localhost:${PORT}/mqtt`);
  const sims = [];
  for (const [index, deviceId] of DEVICE_IDS.entries()) {
    const sim = await startSimulator({
      url: `mqtt://127.0.0.1:${MQTT_PORT}`,
      deviceId,
      variant: index,
      persistPath: path.join(ROOT, '.local', 'devices', `${deviceId}.json`),
      reset: RESET,
    });
    sims.push(sim);
    console.log(`[sim] ESP32 tiruan ${deviceId} siap`);
  }
  console.log(`\nBuka http://localhost:${PORT} — ${DEVICE_IDS.length} alat tiruan aktif. Tekan Ctrl+C untuk berhenti.\n`);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\n[lab] menutup…');
    await Promise.all(sims.map((sim) => sim.close().catch(() => {})));
    wss.close();
    server.close();
    mqttServer.close();
    broker.close();
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
});
