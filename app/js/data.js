// app/js/data.js — data aplikasi di ThingsBoard
//  • jenis ikan & batch  → atribut SERVER perangkat (JSON): bcProducts, bcBatches (tidak terlihat oleh ESP32)
//  • status batch untuk ESP32 → atribut SHARED: batchActive, batchId, targetWeight
//  • pengaturan kipas        → atribut SHARED (controlMode, humidityOn, …) + configVersion
import { tb } from './tb.js';

export const P_KEY = 'bcProducts';
export const B_KEY = 'bcBatches';

export const DEFAULT_PRODUCTS = [
  { id: 1, name: 'Ikan Asin Teri', ka_awal: 75, ka_target: 40, note: 'KA awal masih perkiraan; ukur dengan metode oven' },
  { id: 2, name: 'Ikan Asin Belah', ka_awal: 75, ka_target: 40, note: 'KA awal masih perkiraan; ukur dengan metode oven' },
  { id: 3, name: 'Ikan Asin Rebon', ka_awal: 75, ka_target: 40, note: 'KA awal masih perkiraan; ukur dengan metode oven' },
  { id: 4, name: 'Ikan Asin Gabus', ka_awal: 75, ka_target: 40, note: 'KA awal masih perkiraan; ukur dengan metode oven' },
];

// pengaturan bawaan (sama dengan nilai awal di firmware)
export const DEFAULT_SETTINGS = {
  controlMode: 'AUTO', manualFanState: false, humiditySource: 'SENSOR', manualHumidity: 50,
  humidityOn: 65, humidityOff: 55, humidityMinTemp: 35, tempOn: 55, tempOff: 50, tempSafe: 65,
  tecMode: 'AUTO', tecManualState: false, tecPower: 50, tecTempOn: 50, tecTempOff: 55,
  tecNightOnly: true, tecNightStart: '18:00', tecNightEnd: '06:00',
};

export class DataError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const nextId = (list) => list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
export const targetWeight = (w0, kaAwal, kaTarget) => Math.round(((w0 * (1 - kaAwal / 100)) / (1 - kaTarget / 100)) * 1000) / 1000;

// baca – ubah – tulis. Selalu ambil versi terbaru dulu supaya perubahan anggota lain tidak tertimpa.
async function mutate(key, fallback, fn) {
  const cur = (await tb.attributes('SERVER_SCOPE', [key]))[key];
  const list = Array.isArray(cur) ? cur : structuredClone(fallback);
  const next = fn(list);
  await tb.saveAttributes('SERVER_SCOPE', { [key]: next });
  return next;
}

// ---------- jenis ikan ----------
export const products = {
  async list() {
    const v = (await tb.attributes('SERVER_SCOPE', [P_KEY]))[P_KEY];
    return Array.isArray(v) ? v : structuredClone(DEFAULT_PRODUCTS);
  },
  async save(p) {
    let saved = null;
    await mutate(P_KEY, DEFAULT_PRODUCTS, (list) => {
      if (p.id) {
        const i = list.findIndex((x) => x.id === p.id);
        if (i < 0) throw new DataError('NOT_FOUND', 'Jenis ikan tidak ditemukan.');
        list[i] = saved = { ...list[i], ...p };
      } else {
        saved = { ...p, id: nextId(list) };
        list.push(saved);
      }
      return list;
    });
    return saved;
  },
  remove: (id) => mutate(P_KEY, DEFAULT_PRODUCTS, (list) => list.filter((x) => x.id !== id)),
};

// ---------- batch ----------
function find(list, id) {
  const b = list.find((x) => x.id === Number(id));
  if (!b) throw new DataError('NOT_FOUND', 'Batch tidak ditemukan.');
  return b;
}

// beri tahu ESP32 batch mana yang berjalan (dipakai untuk menolak tare & mendeteksi target kering)
const tellDevice = (b) => tb.saveAttributes('SHARED_SCOPE', b
  ? { batchActive: true, batchId: b.id, targetWeight: b.w_target }
  : { batchActive: false, batchId: 0, targetWeight: 0 });

export const batches = {
  async list() {
    const v = (await tb.attributes('SERVER_SCOPE', [B_KEY]))[B_KEY];
    return Array.isArray(v) ? v : [];
  },

  async get(id) { return find(await this.list(), id); },

  // batch baru masuk antrean; berat ditimbang nanti saat dimulai
  async add(row) {
    let saved = null;
    await mutate(B_KEY, [], (list) => {
      saved = {
        id: nextId(list), status: 'planned', product_id: row.product_id ?? null, product_name: row.product_name,
        ka_awal: row.ka_awal, ka_target: row.ka_target, note: row.note ?? null,
        w0: null, w_target: null, created_at: new Date().toISOString(), started_at: null, reached_at: null, ended_at: null,
      };
      list.push(saved);
      return list;
    });
    return saved;
  },

  // ubah batch yang masih antre
  async updatePlanned(id, patch) {
    let saved = null;
    await mutate(B_KEY, [], (list) => {
      const b = find(list, id);
      if (b.status !== 'planned') throw new DataError('STARTED', `Batch #${b.id} sudah dimulai, jadi tidak bisa diubah dari antrean.`);
      Object.assign(b, patch);
      saved = b;
      return list;
    });
    return saved;
  },

  async setNote(id, note) {
    await mutate(B_KEY, [], (list) => { find(list, id).note = note; return list; });
  },

  async remove(id, { onlyPlanned = false } = {}) {
    await mutate(B_KEY, [], (list) => {
      const b = find(list, id);
      if (b.status === 'running') throw new DataError('RUNNING', 'Batch yang sedang berjalan tidak bisa dihapus. Akhiri dulu.');
      if (onlyPlanned && b.status !== 'planned') throw new DataError('STARTED', 'Batch ini sudah dimulai.');
      return list.filter((x) => x !== b);
    });
  },

  // mulai pengeringan: hanya boleh satu batch berjalan karena alatnya satu
  async start(id, { w0, ka_awal, ka_target }) {
    let saved = null;
    await mutate(B_KEY, [], (list) => {
      const other = list.find((x) => x.status === 'running' && x.id !== Number(id));
      if (other) throw new DataError('RUNNING_EXISTS', `Batch #${other.id} (${other.product_name}) masih berjalan. Akhiri dulu di Beranda.`);
      const b = find(list, id);
      if (b.status !== 'planned') throw new DataError('STARTED', 'Batch ini sudah dimulai atau selesai.');
      Object.assign(b, {
        status: 'running', w0, ka_awal, ka_target, w_target: targetWeight(w0, ka_awal, ka_target),
        started_at: new Date().toISOString(), reached_at: null, ended_at: null,
      });
      saved = b;
      return list;
    });
    await tellDevice(saved);
    return saved;
  },

  async end(id, status) {
    await mutate(B_KEY, [], (list) => {
      const b = find(list, id);
      if (b.status !== 'running') throw new DataError('NOT_RUNNING', 'Batch ini sudah tidak berjalan.');
      Object.assign(b, { status, ended_at: new Date().toISOString() });
      return list;
    });
    await tellDevice(null);
  },

  // dipanggil saat aplikasi melihat berat sudah ≤ target
  async markReached(id, ts) {
    await mutate(B_KEY, [], (list) => {
      const b = find(list, id);
      if (!b.reached_at) b.reached_at = new Date(ts).toISOString();
      return list;
    });
  },
};

// ---------- pengaturan kipas (dikirim ke ESP32) ----------
export async function saveSettings(patch) {
  const cur = await tb.attributes('SHARED_SCOPE', ['configVersion']);
  await tb.saveAttributes('SHARED_SCOPE', { ...patch, configVersion: (Number(cur.configVersion) || 0) + 1 });
}
