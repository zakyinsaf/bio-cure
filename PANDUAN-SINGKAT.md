# BIO-CURE · Panduan singkat (versi ThingsBoard)

Aplikasi web BIO-CURE terhubung ke **ThingsBoard Cloud**, platform yang sama dengan kode ESP32 kelompok.
Rancangan awal (Supabase) ada di [README.md](README.md). Filenya disimpan di `arsip/versi-supabase/` dan tidak dipakai lagi.

## Isi folder

| Folder | Isi |
|---|---|
| `app/` | Aplikasi web (PWA): Beranda, Riwayat, Pengaturan + panduan Mulai pengeringan & Kalibrasi timbangan |
| `firmware/BIO-CURE/` | Kode ESP32: DHT22 + relay kipas + load cell HX711 + OLED → ThingsBoard MQTT |
| `tools/` | `serve.mjs` (server lokal), `simulate-device.mjs` (ESP32 tiruan), `make-icons.mjs` |
| `arsip/versi-supabase/` | Versi lama berbasis Supabase (referensi laporan) |

## Cara kerja

```
ESP32 ──MQTT──▶ ThingsBoard Cloud ◀──HTTPS (REST)── Aplikasi web di HP
  ▲  telemetri tiap 10 dtk           │  login akun ThingsBoard
  └── atribut shared & RPC ◀─────────┘  (pengaturan kipas, tare, kalibrasi)
```

| Data | Disimpan sebagai | Diisi oleh |
|---|---|---|
| `temperature`, `humidity`, `weight`, `fan`, `fanState`, `fanReason`, `wifiRSSI`, `targetReached` | Telemetri | ESP32 |
| `controlMode`, `manualFanState`, `humidityOn/Off`, `humidityMinTemp`, `tempOn/Off`, `tempSafe`, `humiditySource`, `manualHumidity`, `configVersion` | Atribut **shared** | Aplikasi (halaman Perangkat) |
| `batchActive`, `batchId`, `targetWeight` | Atribut **shared** | Aplikasi (saat batch mulai/selesai) |
| `firmwareVersion`, `scaleCalibrated`, `appliedConfigVersion` | Atribut **client** | ESP32 |
| `bcBatches` (antrean & riwayat batch), `bcProducts` (jenis ikan) | Atribut **server** (JSON) | Aplikasi |
| Tare, kalibrasi, restart | **RPC** dua arah | Aplikasi → ESP32 |
| Notifikasi | **Alarm** ThingsBoard | Aturan alarm (langkah 3) |

Hanya satu pengeringan yang bisa berjalan karena alatnya satu. Ikan lain bisa dicatat sebagai **rencana** dan menunggu di **Antrean** (dari Beranda).

## Tampilan aplikasi (ramah pemula)

- **Menu bawah 3:** Beranda · Riwayat · Pengaturan.
- **Beranda** menjawab satu pertanyaan, yaitu bagaimana kondisi ikan:
  - lingkaran progres menuju kering;
  - status ikan dalam satu kalimat;
  - perkiraan waktu kering;
  - 3 kotak kondisi ruang (suhu, kelembapan, kipas).
- **Persiapan pertama:** daftar 3 langkah muncul sampai semuanya selesai: sambungkan alat → kalibrasi timbangan → keringkan ikan pertama.
- **Mulai pengeringan** dipandu satu langkah per layar: pilih ikan → kosongkan rak (nol-kan timbangan) → masukkan ikan → mulai.
- **Kalibrasi timbangan** juga dipandu: kosongkan rak → letakkan beban acuan → cek hasil.
- **Pengaturan** berupa menu. Yang sering dipakai (status alat, mode kipas, kalibrasi) ada di atas; yang teknis (batas suhu & kelembapan, mode uji, info alat, nyalakan ulang) ada di bagian **Lanjutan**.
- **Tema** bawaan mengikuti pengaturan HP (terang/gelap). Bisa diganti di Pengaturan.

## 1. Firmware ESP32

1. Salin `firmware/BIO-CURE/secrets.example.h` menjadi `firmware/BIO-CURE/secrets.h`, lalu isi:
   - `WIFI_SSID` dan `WIFI_PASSWORD`
   - `TB_TOKEN`: access token perangkat (ThingsBoard → Entities → Devices → BIO-CURE-ESP32 → *Copy access token*)

   `secrets.h` sudah masuk `.gitignore`, jadi tidak ikut terbagikan.
2. Arduino IDE → board **ESP32 Dev Module**. Pasang library: PubSubClient, ArduinoJson (v7), DHT sensor library + Adafruit Unified Sensor, **HX711 Arduino Library (Bogdan Necula)**, Adafruit SSD1306 + Adafruit GFX.
3. Cek pin di bagian `2. PIN ESP32`:

   | Komponen | Pin |
   |---|---|
   | DHT22 | GPIO 18 |
   | Relay kipas (aktif-LOW) | GPIO 23 |
   | OLED SDA / SCL | GPIO 21 / 22 |
   | **HX711 DT / SCK** | **GPIO 16 / 17** (ubah `HX_DT`/`HX_SCK` bila kabel Anda di pin lain) |

4. Upload, lalu buka Serial Monitor (115200). Pesan `MQTT connected!` berarti ESP32 sudah tersambung ke ThingsBoard.

### Kalibrasi load cell (sekali, diulang bila load cell dipindah)

Di aplikasi → **Pengaturan → Kalibrasi timbangan** (atau tombol di daftar "Persiapan pertama" di Beranda). Aplikasi memandu 3 langkah:
1. Kosongkan rak bawah, tekan **Nol-kan timbangan**.
2. Letakkan beban yang beratnya pasti (mis. 1.000 g), isi beratnya dalam gram, tekan **Kalibrasi**.
3. Cek hasil: bacaan harus mendekati berat acuan. Angkat beban, bacaan kembali ±0,000 kg.

Faktor kalibrasi tersimpan di memori ESP32 (NVS), jadi tidak hilang saat restart. Sebelum dikalibrasi, ESP32 tidak mengirim berat, dan Beranda menampilkan "Menunggu data berat ikan".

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

Simulator mengirim data tiap 5 detik (1 detik = 1 menit simulasi). Ia juga menjawab perintah nol-kan timbangan dan kalibrasi dari aplikasi. Setelah timbangan di-nol-kan, simulator "memasukkan" 3 kg ikan.

## Perubahan dibanding kode ESP32 lama

- **Load cell HX711**: berat ikan (`weight`, kg), tare dan kalibrasi dari aplikasi lewat RPC.
- **Kipas tetap diatur saat WiFi/MQTT putus.** Dulu kipas dipaksa mati dan loop berhenti menunggu sambungan.
- **Sambung ulang WiFi/MQTT tanpa memblokir** pembacaan sensor dan OLED.
- **Pengaturan terakhir disimpan di NVS**, jadi tetap dipakai setelah restart tanpa internet.
- **Kipas juga membuang panas** (suhu ≥ `tempOn`), dan ada **batas aman** `tempSafe` yang menyalakan kipas walau mode manual (sesuai README bagian 5).
- **Buang lembap hanya bila ruang cukup hangat** (`humidityMinTemp`), supaya kipas tidak menyala semalaman menarik udara malam yang sama lembapnya.
- **Sensor DHT22 error → kipas dinyalakan** (mode aman). Dulu kipas dimatikan.
- **Validasi ambang berpasangan.** Dulu menurunkan `humidityOn` dan `humidityOff` sekaligus bisa ditolak sebagian.
- **Data saat offline disimpan sementara** (maks. 1 jam di RAM), lalu dikirim ulang dengan waktu aslinya.
- **Telemetri tiap 10 detik** (dulu 3 detik) untuk menghemat kuota ThingsBoard; berat stabil terdeteksi dalam ±40 detik.
- **WiFi password dan token dipindah** ke `secrets.h`.

## Keamanan

- API key ThingsBoard tidak dipakai aplikasi; aplikasi memakai token login yang kedaluwarsa sendiri.
- Bila API key atau access token pernah dibagikan (chat, foto layar, laporan), buat ulang di ThingsBoard: API key di profil akun, access token di halaman perangkat. Setelah membuat token baru, perbarui `secrets.h`.

## Status pengujian

- Semua halaman diuji di browser dengan ThingsBoard tiruan (lebar HP, tema gelap dan terang):
  - login (password salah/benar), pembaruan token otomatis;
  - rencana & antrean, panduan mulai pengeringan (pilih ikan → nol-kan timbangan lewat RPC → timbang → mulai), akhiri pengeringan, panduan kalibrasi;
  - jenis ikan, mode kipas & ambang ("Tersinkron"), mode uji;
  - riwayat, detail & CSV, notifikasi/alarm;
  - keadaan offline dan load cell belum dikalibrasi.
- Modul `tb.js` diuji membaca ThingsBoard asli (hanya baca): perangkat, atribut, telemetri, riwayat, alarm.
- Simulator diuji terhadap server ThingsBoard tiruan lokal.
- **Belum diuji:** firmware belum di-compile atau di-upload ke ESP32 (Arduino IDE tidak tersedia di komputer pengembangan); menulis ke ThingsBoard asli (simpan pengaturan, batch, RPC) belum dicoba; aturan alarm belum dibuat.
