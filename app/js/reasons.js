// app/js/reasons.js — kode dari aplikasi/ESP32 → teks Indonesia (tabel 6.3 dan 7.4)
export const STATUS_LABEL = {
  collecting: '… Mengumpulkan data',
  drying: '↓ Mengering',
  slow: '→ Melambat',
  paused: '‖ Tertunda',
  absorbing: '↑ Menyerap lembap',
  done: '✓ Target tercapai',
};

const n = (x) => String(x ?? '—').replace('.', ',');

// kode alasan kipas (telemetri fanReason dari firmware) → teks
export function reasonText(code, th = {}) {
  const text = {
    idle: 'Suhu dan kelembapan dalam batas',
    rh_high: `Membuang lembap (berhenti di RH ≤ ${n(th.humidityOff)}%)`,
    rh_cold: `Udara lembap, tapi ruang di bawah ${n(th.humidityMinTemp)} °C, kipas ditahan`,
    temp_high: `Membuang panas (berhenti di ≤ ${n(th.tempOff)} °C)`,
    safety: `Pengaman: suhu ≥ ${n(th.tempSafe)} °C`,
    manual_on: 'Manual: nyala',
    manual_off: 'Manual: mati',
    sensor_error: 'Sensor DHT22 error, kipas dinyalakan (mode aman)',
  };
  return text[code] ?? (code ? code : 'Alasan belum dikirim ESP32');
}

// status batch: label + ikon + nada warna (status selalu tampil sebagai ikon + teks, bukan warna saja)
export const STATUS_META = {
  collecting: { label: 'Mengumpulkan data', icon: 'dots', tone: 'info' },
  drying: { label: 'Mengering', icon: 'trendDown', tone: 'accent' },
  slow: { label: 'Melambat', icon: 'flat', tone: 'warn' },
  paused: { label: 'Tertunda', icon: 'pause', tone: 'warn' },
  absorbing: { label: 'Menyerap lembap', icon: 'trendUp', tone: 'serious' },
  done: { label: 'Target tercapai', icon: 'checkCircle', tone: 'good' },
};

// status data batch di database
export const BATCH_STATUS = {
  planned: { label: 'Antre', icon: 'list', tone: 'neutral' },
  running: { label: 'Berjalan', icon: 'play', tone: 'accent' },
  done: { label: 'Selesai', icon: 'checkCircle', tone: 'good' },
  cancelled: { label: 'Dibatalkan', icon: 'stop', tone: 'neutral' },
};

// kode alasan pemanas TEC (telemetri tecReason dari firmware V2.1) → teks
export function tecReasonText(code, s = {}) {
  const text = {
    temp_low: `Memanaskan sampai ${n(s.tecTempOff)} °C`,
    temp_ok: `Ruang cukup hangat (menyala bila ≤ ${n(s.tecTempOn)} °C)`,
    no_batch: 'Tidak ada ikan yang dikeringkan',
    day: `Hanya menyala malam (${s.tecNightStart ?? '18:00'}–${s.tecNightEnd ?? '06:00'})`,
    no_clock: 'Menunggu jam alat tersinkron',
    fan_hot: 'Ditahan: kipas sedang membuang panas',
    safety: `Pengaman: suhu ≥ ${n(s.tempSafe)} °C`,
    sensor_error: 'Sensor suhu error, pemanas dimatikan',
    manual_on: 'Manual: nyala',
    manual_off: 'Manual: mati',
  };
  return text[code] ?? (code ? code : 'Alasan belum dikirim alat');
}
