# BIO-CURE · Panduan singkat (versi ThingsBoard)

Aplikasi web BIO-CURE terhubung ke **ThingsBoard Cloud**, platform yang sama dengan kode ESP32 kelompok.
Rancangan awal (Supabase) ada di [README.md](README.md). Filenya disimpan di `arsip/versi-supabase/` dan tidak dipakai lagi.

## Isi folder

| Folder | Isi |
|---|---|
| `app/` | Aplikasi web (PWA): Beranda, Riwayat, Pengaturan + panduan Mulai pengeringan & Kalibrasi timbangan |
| `firmware/BIO-CURE/` | Kode ESP32 V2.1: DHT22 + relay kipas + pemanas TEC (PWM) + load cell HX711 + OLED → ThingsBoard MQTT |
| `tools/` | `serve.mjs` (server lokal), `simulate-device.mjs` (ESP32 tiruan), `make-icons.mjs` |
| `arsip/versi-supabase/` | Versi lama berbasis Supabase (referensi laporan) |

## Cara kerja

```
ESP32 ──MQTT──▶ ThingsBoard Cloud ◀──HTTPS (REST)── Aplikasi web di HP
  ▲  telemetri tiap 10 dtk           │  login akun ThingsBoard
  └── atribut shared & RPC ◀─────────┘  (pengaturan kipas & pemanas, tare, kalibrasi)
```

| Data | Disimpan sebagai | Diisi oleh |
|---|---|---|
| `temperature`, `humidity`, `activeHumidity`, `weight` (kg), `rawWeight`, `fan`, `fanState`, `fanReason`, `wifiRSSI`, `targetReached` | Telemetri | ESP32 |
| `tec` (0/1), `tecState`, `tecPWM` (%), `tecReason`, `tecMode`, `tecOverTemperature` | Telemetri | ESP32 |
| `controlMode`, `manualFanState`, `humidityOn/Off`, `humidityMinTemp`, `tempOn/Off`, `tempSafe`, `humiditySource`, `manualHumidity` | Atribut **shared** | Aplikasi (Pengaturan) |
| `tecMode`, `tecManualState`, `tecPower`, `tecTempOn/Off`, `tecNightOnly`, `tecNightStart/End`, `configVersion` | Atribut **shared** | Aplikasi (Pengaturan) |
| `batchActive`, `batchId`, `targetWeight` | Atribut **shared** | Aplikasi (saat pengeringan mulai/selesai) |
| `firmwareVersion`, `scaleCalibrated`, `appliedConfigVersion`, `loadCellCalibration`, pin | Atribut **client** | ESP32 |
| `bcBatches` (antrean & riwayat), `bcProducts` (jenis ikan) | Atribut **server** (JSON) | Aplikasi |
| Tare, kalibrasi, restart | **RPC** dua arah | Aplikasi → ESP32 |
| Notifikasi | **Alarm** ThingsBoard | Aturan alarm (langkah 3) |

Hanya satu pengeringan yang bisa berjalan karena alatnya satu. Ikan lain bisa dicatat sebagai **rencana** dan menunggu di **Antrean** (dari Beranda).

## Tampilan aplikasi (ramah pemula)

- **Menu bawah 3:** Beranda · Riwayat · Pengaturan.
- **Beranda** menjawab satu pertanyaan, yaitu bagaimana kondisi ikan:
  - lingkaran progres menuju kering;
  - status ikan dalam satu kalimat;
  - perkiraan waktu kering;
  - 4 kotak kondisi ruang: suhu, kelembapan, kipas, pemanas (daya % saat menyala).
- **Persiapan pertama:** daftar 3 langkah muncul sampai semuanya selesai: sambungkan alat → kalibrasi timbangan → keringkan ikan pertama.
- **Mulai pengeringan** dipandu satu langkah per layar: pilih ikan → kosongkan rak (nol-kan timbangan) → masukkan ikan → mulai.
- **Kalibrasi timbangan** juga dipandu: kosongkan rak → letakkan beban acuan → cek hasil.
- **Pengaturan** berupa menu:
  - di atas: status alat, mode kipas, mode pemanas (Otomatis/Nyala/Mati), kalibrasi;
  - di **Lanjutan** (teknis): batas suhu & kelembapan, pengaturan pemanas, mode uji, info alat, nyalakan ulang.
- **Tema** bawaan mengikuti pengaturan HP (terang/gelap). Bisa diganti di Pengaturan.

## 1. Firmware ESP32 (V2.1)

1. Salin `firmware/BIO-CURE/secrets.example.h` menjadi `firmware/BIO-CURE/secrets.h`, lalu isi:
   - `WIFI_SSID` dan `WIFI_PASSWORD`
   - `TB_TOKEN`: access token perangkat (ThingsBoard → Entities → Devices → BIO-CURE-ESP32 → *Copy access token*)

   `secrets.h` sudah masuk `.gitignore`, jadi tidak ikut terbagikan.
2. Arduino IDE → board **ESP32 Dev Module**, paket board **esp32 by Espressif versi 3.x** (kode memakai `ledcAttach`/`ledcWrite` versi 3).
   Pasang library: PubSubClient, ArduinoJson (v7), DHT sensor library + Adafruit Unified Sensor, **HX711 Arduino Library (Bogdan Necula)**, Adafruit SSD1306 + Adafruit GFX.
3. Pin sama dengan kode V2.0 kelompok (bagian `3. PIN CONFIGURATION`):

   | Komponen | Pin |
   |---|---|
   | DHT22 | GPIO 18 |
   | OLED SDA / SCL | GPIO 21 / 22 |
   | HX711 DT / SCK | GPIO 32 / 33 |
   | Relay kipas (**aktif-HIGH**) | GPIO 23 |
   | MOSFET PWM pemanas TEC (TEC1-12706) | GPIO 26 (PWM 1 kHz) |

   Relay aktif-LOW? Ubah `RELAY_ACTIVE_HIGH` menjadi `false`.
4. Upload, lalu buka Serial Monitor (115200). Pesan `MQTT CONNECTED` berarti ESP32 sudah tersambung ke ThingsBoard.

> Masih memakai kode V2.0 (`BIO-CURE-2.ino`)? Kode itu mengirim berat dalam **gram**. Aplikasi mengenalinya dari versi firmware `2.0.x` lalu mengubahnya ke kg, jadi bacaan tetap benar (cek di Pengaturan → Info alat → "Satuan berat dari alat").
> Tetapi V2.0 tidak menjawab perintah dari aplikasi: tombol **Nol-kan timbangan** dan **Kalibrasi timbangan** tidak akan berhasil, dan pada Mulai pengeringan pilih "Lewati, timbangan sudah nol". Untuk fitur lengkap, upload V2.1.

### Kalibrasi load cell

Faktor kalibrasi kelompok (**204,45 per gram**) sudah dipakai sebagai nilai awal, jadi berat langsung terbaca dalam kg.
Kalibrasi ulang bila bacaan meleset atau load cell dipindah. Caranya lewat aplikasi → **Pengaturan → Kalibrasi timbangan**, yang memandu 3 langkah:
1. Kosongkan rak bawah, tekan **Nol-kan timbangan**.
2. Letakkan beban yang beratnya pasti (mis. 1.000 g), isi beratnya dalam gram, tekan **Kalibrasi**.
3. Cek hasil: bacaan harus mendekati berat acuan. Angkat beban, bacaan kembali ±0,000 kg.

Faktor kalibrasi dan titik nol (tare) tersimpan di memori ESP32 (NVS). Keduanya tidak hilang saat ESP restart, termasuk di tengah pengeringan.
Tare otomatis hanya terjadi sekali, saat pertama kali menyala dengan kode ini (rak harus kosong). Setelah itu tare hanya dari aplikasi.

### Pemanas TEC

Diatur di **Pengaturan → Pemanas (TEC)** dan **Pengaturan → Lanjutan → Pengaturan pemanas**.

| Mode | Perilaku |
|---|---|
| **Otomatis** (bawaan) | Menyala hanya bila: ada pengeringan berjalan · jam malam (bawaan 18.00–06.00, bila "Hanya malam hari" aktif) · suhu ≤ `tecTempOn` (bawaan 50 °C). Mati lagi setelah suhu ≥ `tecTempOff` (bawaan 55 °C). Daya sesuai `tecPower` (bawaan 50%). |
| **Nyala** / **Mati** | Manual, untuk menguji pemanas. |

Di semua mode, pemanas **dipaksa mati** saat:
- suhu ≥ batas aman (`tempSafe`, bawaan 65 °C) atau ≥ 70 °C (batas mutlak di kode);
- sensor DHT22 error.

Pada mode Otomatis, pemanas juga mati selama kipas membuang panas.
Kotak **Pemanas** di Beranda menampilkan daya saat menyala.

Jam malam memakai jam internet (WIB). Selama jam belum tersinkron (`tecReason = no_clock`), pemanas otomatis tidak menyala.

> TEC1-12706 menarik arus besar (hingga ±6 A pada 12 V). Pastikan modul MOSFET bisa menyala penuh dari sinyal 3,3 V ESP32 (jenis *logic-level*). MOSFET yang panas berarti belum menyala penuh.

## 2. Aplikasi web

1. `app/js/config.js` sudah berisi alamat ThingsBoard Cloud dan Device ID perangkat. **Jangan** menaruh API key (`tb_…`) atau access token di sana: siapa pun yang membuka aplikasi bisa membaca isi file web.
2. Jalankan server lokal:
   ```bash
   node tools/serve.mjs
   ```
3. Buka alamat yang tercetak di terminal (biasanya <http://localhost:5500>), lalu masuk dengan **email dan kata sandi akun ThingsBoard** (sama dengan login di thingsboard.cloud).

Anggota lain bisa masuk dengan akun yang sama, atau dibuatkan akun sendiri di ThingsBoard (Users → tambah user). Akun dengan verifikasi dua langkah (2FA) belum didukung.

Untuk dipasang di HP: unggah isi folder `app/` ke Netlify/Vercel/GitHub Pages (HTTPS), buka di HP, lalu pilih "Tambahkan ke layar utama".

## 3. Aturan alarm (notifikasi saat aplikasi ditutup)

ThingsBoard → **Profiles → Device profiles →** profil perangkat BIO-CURE (biasanya `default`) → **Alarm rules → Add alarm rule**:

| Nama alarm (Alarm type) | Syarat munculnya alarm | Tingkat |
|---|---|---|
| `Target kering tercapai` | Telemetri `targetReached` = `true` | Minor |
| `Suhu terlalu tinggi` | Telemetri `temperature` ≥ `65` (hapus alarm bila < `60`) | Critical |
| `ESP32 offline` | Atribut `active` = `false` | Major |

Alarm muncul di halaman **Notifikasi**, dan jumlah yang belum dibaca tampil di lonceng.
Agar sampai ke HP saat aplikasi ditutup, atur **Notification center → Rules** untuk alarm tersebut, lalu kirim lewat email atau aplikasi *ThingsBoard* di HP. Telegram bisa ditambahkan lewat *Rule chain* (node REST API Call ke `api.telegram.org`).

## 4. Coba tanpa alat (simulator)

Matikan ESP32 asli dulu, karena keduanya memakai perangkat yang sama. Lalu di PowerShell:

```powershell
$env:TB_TOKEN="<access token perangkat>"; node tools/simulate-device.mjs
```

Simulator mengirim data tiap 5 detik (1 detik = 1 menit simulasi), termasuk kipas dan pemanas TEC dengan jam malam.
Ia juga menjawab perintah nol-kan timbangan dan kalibrasi dari aplikasi. Setelah timbangan di-nol-kan, simulator "memasukkan" 3 kg ikan.

## Perubahan dibanding kode V2.0 kelompok (`BIO-CURE-2.ino`)

Pin, relay aktif-HIGH, PWM TEC, dan faktor kalibrasi tetap sama. Yang diubah:

- **Berat dikirim dalam kg** (`weight`), sesuai aplikasi. Nilai mentah tetap dikirim sebagai `rawWeight`.
- **Tare tidak lagi setiap ESP menyala.** Dulu, bila ESP restart di tengah pengeringan, berat ikan di rak dianggap nol. Kini titik nol disimpan di NVS.
- **Tare & kalibrasi dari aplikasi** lewat RPC (`tare`, `calibrate`, `reboot`, `getStatus`). Tare ditolak saat pengeringan berjalan.
- **`tecNightOnly` diperbaiki:** kini berarti pemanas *hanya boleh* menyala pada jam malam dan tetap mengikuti suhu. Dulu pemanas malah dipaksa nyala di malam hari walau ruang sudah hangat.
- **Pemanas otomatis hanya saat ada pengeringan berjalan**, dan mati selama kipas membuang panas (supaya tidak saling melawan).
- **Target kering dideteksi alat** (`targetReached`, median 5 berat terakhir ≤ `targetWeight`) dan memicu notifikasi.
- **Kipas & pemanas tetap diatur saat WiFi/MQTT putus**; sambung ulang tidak memblokir sensor dan OLED.
- **Pengaturan terakhir disimpan di NVS**, jadi tetap dipakai setelah restart tanpa internet. Ambang yang tidak masuk akal ditolak per kelompok (kipas / pemanas).
- **Data saat offline disimpan sementara** (maks. 1 jam di RAM), lalu dikirim ulang dengan waktu aslinya.
- **Sensor DHT22 error → kipas nyala, pemanas mati** (mode aman).
- **WiFi password dan token dipindah** ke `secrets.h`.

## Keamanan

- API key ThingsBoard tidak dipakai aplikasi; aplikasi memakai token login yang kedaluwarsa sendiri.
- Bila API key atau access token pernah dibagikan (chat, foto layar, laporan), buat ulang di ThingsBoard: API key di profil akun, access token di halaman perangkat. Setelah membuat token baru, perbarui `secrets.h`.

## Status pengujian

- Semua halaman diuji di browser dengan ThingsBoard tiruan (lebar HP, tema gelap dan terang):
  - login (password salah/benar), pembaruan token otomatis;
  - rencana & antrean, panduan mulai pengeringan (pilih ikan → nol-kan timbangan lewat RPC → timbang → mulai), akhiri pengeringan, panduan kalibrasi;
  - jenis ikan, mode kipas & ambang ("Tersinkron"), mode uji;
  - mode pemanas, pengaturan pemanas (daya, suhu nyala/mati, jam malam, penolakan nilai salah), kotak Pemanas di Beranda;
  - riwayat, detail & CSV, notifikasi/alarm;
  - keadaan offline dan load cell belum dikalibrasi.
- Modul `tb.js` diuji membaca ThingsBoard asli (hanya baca): perangkat, atribut, telemetri, riwayat, alarm.
- Simulator (termasuk pemanas TEC) diuji terhadap server ThingsBoard tiruan lokal.
- **Belum diuji:**
  - firmware V2.1 belum di-compile atau di-upload ke ESP32 (Arduino IDE tidak tersedia di komputer pengembangan);
  - pemanas TEC dan relay belum dicoba di alat;
  - menulis ke ThingsBoard asli (simpan pengaturan, batch, RPC) belum dicoba;
  - aturan alarm belum dibuat.
