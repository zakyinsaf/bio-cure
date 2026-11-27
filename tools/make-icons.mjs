// tools/make-icons.mjs — buat app/icons/icon-192.png & icon-512.png tanpa library (Node 18+)
// node tools/make-icons.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

const BG = [11, 18, 32], TEAL = [20, 184, 166], SUN = [250, 178, 25], INK = [226, 232, 240];

function draw(size) {
  const px = Buffer.alloc(size * size * 3);
  const set = (x, y, c) => { const i = (y * size + x) * 3; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let c = BG;
    // matahari
    if ((u - 0.72) ** 2 + (v - 0.27) ** 2 < 0.011) c = SUN;
    // atap kotak pengering (segitiga)
    if (v > 0.30 && v < 0.46 && Math.abs(u - 0.5) < (v - 0.30) * 2.0 + 0.02 && Math.abs(u - 0.5) < 0.34) c = TEAL;
    // badan kotak
    if (v >= 0.46 && v < 0.74 && u > 0.18 && u < 0.82) c = TEAL;
    // ikan (elips + ekor) di dalam kotak
    const fx = (u - 0.46) / 0.17, fy = (v - 0.60) / 0.065;
    if (fx * fx + fy * fy < 1) c = INK;
    if (u > 0.61 && u < 0.71 && Math.abs(v - 0.60) < (u - 0.61) * 0.9) c = INK;
    if ((u - 0.36) ** 2 + (v - 0.59) ** 2 < 0.00018) c = BG;   // mata
    // kaki / alas
    if (v >= 0.74 && v < 0.79 && u > 0.14 && u < 0.86) c = INK;
    set(x, y, c);
  }
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const dir = new URL('../app/icons/', import.meta.url);
fs.mkdirSync(dir, { recursive: true });
for (const s of [192, 512]) fs.writeFileSync(new URL(`icon-${s}.png`, dir), draw(s));
console.log('ikon dibuat di app/icons/');
