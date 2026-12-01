# Kontrak MQTT BIO-CURE v1

Kontrak ini dipakai oleh web baru, simulator ESP32, dan nantinya firmware. Semua topik memakai prefix:

```
biocure/v1/{deviceId}
```

`deviceId` di lab: `biocure-01`, `biocure-02`, `biocure-03` (bisa diatur lewat `DEVICES`). Web berlangganan wildcard `biocure/v1/+/<topik>` sehingga alat baru langsung terdeteksi tanpa daftar tetap.

## Topik

| Topik | Arah | Retain | Isi |
| --- | --- | --- | --- |
| `.../telemetry` | alat → semua | tidak | Data sensor & batch, dikirim tiap 1–3 detik. |
| `.../state` | alat → semua | ya | Status relay/PWM yang benar-benar diterapkan alat. |
| `.../config` | alat → semua | ya | Konfigurasi aktif di alat. |
| `.../presence` | alat → semua | ya | Online/offline, IP, SSID, RSSI, firmware, uptime. |
| `.../cmd` | web → alat | tidak | Perintah dengan `id` unik. |
| `.../ack` | alat → web | tidak | Balasan perintah, termasuk latensi dan hasil terapan. |
| `.../event` | alat → semua | tidak | Kejadian penting (target, sensor, jaringan, batch). |

Web hanya mengubah tampilan status aktuator setelah menerima `state`/`ack` dari alat. Web tidak memakai status optimistis.

Alat dianggap **online** hanya bila `presence.online` bernilai `true` dan telemetri terakhir tidak lebih tua dari 8 detik. Bila data berhenti, panel menampilkan *Tidak terhubung*, mengosongkan status aktuator, dan menonaktifkan kontrol. Pesan `state`/`config` retained tetap dipakai untuk mengisi form setelah alat kembali.

## Perintah (`.../cmd`)

```json
{
  "id": "cmd_lx3k_1",
  "type": "setFan",
  "payload": { "mode": "MANUAL", "state": true },
  "issuedAt": 1764560000000
}
```

Tipe perintah:

| `type` | `payload` | Keterangan |
| --- | --- | --- |
| `setFan` | `{ "mode": "AUTO" }` atau `{ "mode": "MANUAL", "state": true|false }` | Kipas exhaust. |
| `setTec` | `{ "mode": "AUTO" }` atau `{ "mode": "MANUAL", "state": true|false, "power": 0..100 }` | TEC. `power` opsional. |
| `setConfig` | `{ "fan": { ... }, "tec": { ... } }` | Simpan ambang batas. |
| `getStatus` | `{}` | Minta `state` dan `config` terbaru. |
| `tare` | `{}` | Nol-kan timbangan (hanya saat rak kosong). |
| `calibrate` | `{}` | Kalibrasi timbangan (alur firmware). |
| `reboot` | `{}` | Mulai ulang alat. |
| `sim` | `{ "action": "..." }` | **Hanya lab**, tidak boleh ada di firmware produksi. |

## Balasan (`.../ack`)

```json
{
  "id": "cmd_lx3k_1",
  "ok": true,
  "ts": 1764560000120,
  "issuedAt": 1764560000000,
  "latencyMs": 120,
  "applied": { "fan": true, "fanMode": "MANUAL", "fanReason": "manual_on" },
  "error": null
}
```

Jika perintah ditolak, `ok` bernilai `false` dan `error` berisi alasan yang bisa ditampilkan ke pengguna. Jika alat tidak menjawab dalam ±3 detik, web menandai perintah sebagai `timeout` dan tidak mengubah status.

## Telemetri (`.../telemetry`)

```json
{
  "ts": 1764560000000,
  "deviceId": "biocure-01",
  "seq": 42,
  "fw": "4.0.0-lab",
  "sensorOk": true,
  "temperature": 49.2,
  "humidity": 25.3,
  "weight": 0.0,
  "weightUnit": "kg",
  "rawWeight": 0,
  "fan": false,
  "fanReason": "idle",
  "fanMode": "AUTO",
  "tec": false,
  "tecPWM": 0,
  "tecReason": "no_batch",
  "tecMode": "AUTO",
  "tecPower": 50,
  "night": false,
  "batchActive": false,
  "batch": null,
  "targetWeight": 0,
  "targetReached": false,
  "rssi": -59,
  "uptime": 120
}
```

Saat ada batch, `batch` berisi:

```json
{
  "id": 1,
  "product": "Ikan Asin Teri",
  "w0": 3.0,
  "kaAwal": 75,
  "kaTarget": 40,
  "startedAt": 1764560000000,
  "reachedAt": null,
  "targetWeight": 1.25
}
```

## Status aktuator (`.../state`, retained)

```json
{
  "seq": 42,
  "ts": 1764560000000,
  "fan": true,
  "fanMode": "AUTO",
  "fanReason": "temp_high",
  "tec": false,
  "tecPWM": 0,
  "tecMode": "AUTO",
  "tecReason": "fan_hot",
  "sensorOk": true,
  "configVersion": 1,
  "safety": {
    "fanForced": false,
    "tecLocked": false,
    "reason": null
  }
}
```

Alasan yang dipakai UI:

- Kipas: `idle`, `rh_high`, `rh_cold`, `temp_high`, `safety`, `manual_on`, `manual_off`, `sensor_error`.
- TEC: `temp_low`, `temp_ok`, `no_batch`, `day`, `fan_hot`, `safety`, `manual_on`, `manual_off`, `sensor_error`.

## Konfigurasi (`.../config`, retained)

```json
{
  "version": 1,
  "ts": 1764560000000,
  "fan": {
    "humidityOn": 65,
    "humidityOff": 55,
    "humidityMinTemp": 35,
    "tempOn": 55,
    "tempOff": 50,
    "tempSafe": 65
  },
  "tec": {
    "power": 50,
    "tempOn": 50,
    "tempOff": 55,
    "nightOnly": true,
    "nightStart": "18:00",
    "nightEnd": "06:00"
  }
}
```

Validasi minimal:

- `humidityOff < humidityOn`
- `tempOff < tempOn < tempSafe`
- `humidityMinTemp < tempOn`
- `tec.tempOn < tec.tempOff <= min(tempSafe, 70)`
- `nightStart`/`nightEnd` berformat `HH:MM`

## Presence (`.../presence`, retained)

```json
{
  "online": true,
  "ts": 1764560000000,
  "ip": "192.168.1.42",
  "ssid": "Lab-BIO-CURE",
  "rssi": -59,
  "fw": "4.0.0-lab",
  "uptime": 120,
  "mode": "station"
}
```

Saat alat terputus, MQTT *last will* mengirim `{ "online": false, ... }` ke topik ini.

## Kejadian (`.../event`)

```json
{
  "id": "evt_1764560000000_1",
  "ts": 1764560000000,
  "type": "sensor",
  "level": "danger",
  "title": "Sensor suhu error",
  "body": "Kipas dinyalakan, TEC dikunci."
}
```

`type`: `target`, `sensor`, `network`, `system`, `batch`, `command`, `config`, `clock`.
`level`: `info`, `success`, `warn`, `danger`.

## Aturan keselamatan

- Sensor suhu error → kipas dipaksa nyala, TEC dimatikan.
- Suhu ≥ batas aman (`tempSafe`, maksimum firmware 70 °C) → kipas nyala, TEC dikunci.
- Mode manual TEC tetap tunduk pada pengaman suhu.
- TEC hanya menyala otomatis jika ada batch, di luar pembatasan malam (jika aktif), dan kipas tidak sedang membuang panas.
