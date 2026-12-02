// web/js/config.js — alamat ThingsBoard + alat bawaan untuk panel BIO-CURE v2.
// Panel ini berbicara langsung ke ThingsBoard Cloud lewat REST, sama seperti
// aplikasi `app/` (firmware V2.1). Tidak ada broker MQTT di browser.
const params = new URLSearchParams(location.search);

export const TB_URL = (params.get('tb') || 'https://thingsboard.cloud').replace(/\/+$/, '');

// Dipakai hanya bila akun tidak boleh/ tidak bisa mendaftar perangkat lewat REST.
// Sama dengan DEVICE_ID di app/js/config.js.
export const DEFAULT_DEVICE_IDS = ['00d86960-e516-11f1-8e11-2108febb02be'];

export const IS_LOCAL = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
// Nama tampilan: pakai nama perangkat ThingsBoard; bila kosong, rapikan ID.
export function deviceLabel(id, name = '') {
  const text = String(name ?? '').trim();
  if (text) return text;
  const raw = String(id ?? '').trim();
  if (!raw) return 'Alat';
  const m = /bio[-_ ]?cure[-_ ]?(\d+)/i.exec(raw);
  if (m) return `BIO-CURE ${m[1].padStart(2, '0')}`;
  return `BIO-CURE ${raw.slice(0, 8)}`;
}
