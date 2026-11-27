// tools/serve.mjs — server statis kecil untuk folder app/ (pengganti `python -m http.server`)
// node tools/serve.mjs                 → http://localhost:5500 (folder app/)
// node tools/serve.mjs app 8080        → folder & port lain
// HOST=0.0.0.0 node tools/serve.mjs    → bisa dibuka dari HP di WiFi yang sama
// Bila port sudah dipakai (mis. server lain masih jalan), port berikutnya dicoba otomatis.
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [argDir, argPort] = process.argv.slice(2);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', argDir ?? process.env.APP_DIR ?? 'app');
const PORT = Number(argPort ?? process.env.PORT ?? 5500);
const HOST = process.env.HOST ?? '127.0.0.1';
const MAX_TRIES = 10;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

if (!existsSync(path.join(ROOT, 'index.html'))) {
  console.error(`Folder aplikasi tidak ditemukan: ${ROOT}\nJalankan dari folder proyek: node tools/serve.mjs`);
  process.exit(1);
}
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`Port tidak valid: ${argPort ?? process.env.PORT}`);
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, '.' + rel);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end('forbidden'); return; }
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('tidak ditemukan');
  }
});

let port = PORT;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && port < PORT + MAX_TRIES - 1) {
    console.log(`Port ${port} sedang dipakai program lain, mencoba port ${port + 1}…`);
    port += 1;
    server.listen(port, HOST);
    return;
  }
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT}–${port} semuanya sedang dipakai.\n`
      + 'Hentikan server lain dengan Ctrl+C di terminalnya, atau pilih port lain: node tools/serve.mjs app 8080');
  } else if (err.code === 'EACCES') {
    console.error(`Tidak diizinkan memakai port ${port}. Coba port lain: node tools/serve.mjs app 8080`);
  } else {
    console.error(`Server gagal jalan: ${err.message}`);
  }
  process.exit(1);
});

server.on('listening', () => {
  console.log(`BIO-CURE app: http://localhost:${port}`);
  if (HOST === '0.0.0.0') {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`Dari HP di WiFi yang sama: http://${a.address}:${port}`);
      }
    }
  }
  console.log('Tekan Ctrl+C untuk berhenti.');
});

server.listen(port, HOST);
