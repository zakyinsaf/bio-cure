# Panel web BIO-CURE v2 (ThingsBoard)

Panel di `web/` sekarang berbicara langsung ke **ThingsBoard Cloud** seperti aplikasi
`app/` dan firmware BIO-CURE V2.1. Tidak ada broker MQTT di browser dan tidak ada
data contoh: semua angka berasal dari telemetri/atribut perangkat, dan status
aktuator menunggu balasan alat.

## Menjalankan

```bash
npm run serve:web            # http://localhost:5600
```

Buka panel, lalu masuk dengan akun ThingsBoard yang punya akses ke perangkat
BIO-CURE. Token disimpan di `localStorage` dengan kunci `biocure-auth`, sama
seperti aplikasi lama.

Untuk menguji tanpa alat dan tanpa kredensial cloud:

```bash
npm run mock:tb             # ThingsBoard tiruan di http://127.0.0.1:8081
npm run serve:web
```

Buka <http://localhost:5600/?tb=http://127.0.0.1:8081> dan masuk dengan email +
kata sandi apa saja. Mock menyediakan dua alat: `BIO-CURE 01` (sedang ada batch)
dan `BIO-CURE 02` (rak kosong) sehingga tare/kalibrasi bisa dicoba.

## Data yang dipakai

| Sumber | Kegunaan |
| --- | --- |
| Telemetri | `temperature`, `humidity`, `activeHumidity`, `weight`, `rawWeight`, `fan`, `fanState`, `fanReason`, `tec`, `tecState`, `tecPWM`, `tecReason`, `tecMode`, `tecOverTemperature`, `wifiRSSI`, `targetReached` |
| Atribut SHARED | mode kipas/TEC, ambang batas, daya TEC, mode malam, status batch, `configVersion` |
| Atribut CLIENT | `firmwareVersion`, `weightUnit`, `scaleCalibrated`, `appliedConfigVersion`, `hardwareStatus` |
| Atribut SERVER | `active`, `lastActivityTime`, `bcBatches`, `bcProducts` |
| RPC dua arah | `tare`, `calibrate { knownGram }`, `getStatus`, `reboot` |

Berat selalu ditampilkan dalam **kg**. Firmware V2.1 mengirim kg; bila atribut
`weightUnit` bernilai `g` (firmware V2.0), nilai dibagi 1000.

## Status dan konfirmasi

- **Online/offline** mengikuti atribut SERVER `active`; `lastActivityTime`
  dipakai sebagai waktu terakhir alat terlihat. Telemetri dianggap segar bila
  umurnya ≤ 35 detik (alat mengirim tiap ±10 detik).
- **Perintah aktuator/pengaturan** dikirim sebagai atribut SHARED bersama
  `configVersion` yang dinaikkan. Panel menunggu `appliedConfigVersion` dari
  alat. Bila alat tidak menjawab, panel menulis “menunggu konfirmasi alat”,
  bukan menganggap perintah berhasil.
- **Tare/kalibrasi/reboot** memakai RPC dua arah. Balasan `busy` dari firmware
  (mis. saat batch berjalan) ditampilkan sebagai penolakan yang jelas.

## Kalibrasi timbangan

1. Buka **Pengaturan → Kalibrasi timbangan** (atau tombol cepat di Beranda/Kontrol).
2. Letakkan alas/tatakan kosong, angkat semua ikan, lalu tekan **Nol-kan sekarang**.
   Ini menghapus berat alas yang terpasang sehingga timbangan membaca 0,000 kg.
3. Bila angka masih jauh dari berat sebenarnya, letakkan beban acuan yang
   beratnya pasti (mis. 1 kg) dan tekan **Kalibrasi**. Firmware membutuhkan
   tare sebelum kalibrasi dan menolak kalibrasi saat beban nol.
4. Tare/kalibrasi ditolak saat `batchActive` agar berat batch tidak rusak.

## Multi-perangkat

Panel mengambil daftar perangkat dari `/api/user/devices` (customer user) atau
`/api/tenant/devices` (tenant admin). Bila akun hanya punya satu perangkat,
perangkat itu tetap bisa dipakai lewat ID bawaan di `web/js/config.js`.
Perangkat aktif disimpan di browser; alat lain tetap dipoll di latar belakang
agar status online-nya tidak hilang. Laci perangkat menyediakan tombol muat ulang.

## Tema

Pilihan tema (Catppuccin, GitHub, macOS, ikut sistem) disimpan di browser dan
tidak mengubah perangkat. Semua warna memakai variabel CSS yang sama sehingga
kalibrasi, login, dan kontrol tetap konsisten di tema terang/gelap.

## Batasan

- Verifikasi end-to-end di repo ini memakai mock ThingsBoard
  (`tools/mock-thingsboard.mjs`), bukan perangkat fisik.
- Panel tidak mengubah konfigurasi WiFi dari jauh; WiFi tetap diatur lewat
  hotspot `BIO-CURE-Setup` di alat.
- Pembuatan/penjadwalan batch masih dilakukan dari aplikasi ThingsBoard lain;
  panel ini menampilkan batch berjalan dan riwayatnya.
