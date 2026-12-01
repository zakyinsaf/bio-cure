# BIO-CURE · Inkubator Pengering Ikan Asin Pintar

> **Catatan implementasi:** aplikasi dan firmware di folder ini memakai **ThingsBoard Cloud** (sama dengan kode ESP32 kelompok), bukan Supabase seperti rancangan di bawah. Lihat [PANDUAN-SINGKAT.md](PANDUAN-SINGKAT.md). Versi Supabase disimpan di `arsip/versi-supabase/`.
>
> **Lab lokal MQTT (tahap baru):** web baru ada di `web/` dan beberapa perangkat tiruan ada di `tools/lab/`. Jalankan `npm install && npm run lab`, lalu buka <http://localhost:5600>. Secara bawaan ada tiga alat (`biocure-01`–`03`), bisa diatur lewat `DEVICES`. Panel mendukung 2–5 alat, tanpa data contoh, dengan pilihan tema Catppuccin/GitHub/macOS. Lihat [docs/lab-lokal.md](docs/lab-lokal.md) dan [docs/kontrak-mqtt.md](docs/kontrak-mqtt.md). Aplikasi ThingsBoard lama di `app/` tidak diubah.

Panduan membangun sistem aplikasi BIO-CURE: firmware ESP32, backend Supabase, dan aplikasi web (PWA) yang bisa dipasang di HP.

Proyek Kelompok 8, Kelas 11, Program Studi Teknik Komputer, Universitas Syiah Kuala.

---

## Daftar isi

1. [Gambaran sistem](#1-gambaran-sistem)
2. [Fitur](#2-fitur)
3. [Arsitektur](#3-arsitektur)
4. [Perangkat keras](#4-perangkat-keras)
5. [Logika kontrol di ESP32](#5-logika-kontrol-di-esp32)
6. [Logika pengeringan](#6-logika-pengeringan)
7. [Kontrak data ESP32 ↔ backend](#7-kontrak-data-esp32--backend)
8. [Backend Supabase](#8-backend-supabase)
9. [Aplikasi web (PWA)](#9-aplikasi-web-pwa)
10. [Simulator perangkat](#10-simulator-perangkat)
11. [Menjalankan proyek](#11-menjalankan-proyek)
12. [Kalibrasi dan pengujian](#12-kalibrasi-dan-pengujian)
13. [Struktur repositori](#13-struktur-repositori)
14. [Rencana pengembangan](#14-rencana-pengembangan)
15. [Referensi](#15-referensi)

---

## 1. Gambaran sistem

Pembuatan ikan asin di Aceh masih bergantung pada penjemuran terbuka. Prosesnya terhambat saat mendung atau hujan, ikan terpapar debu dan lalat, dan tingkat kering hanya ditentukan dari aroma dan tekstur.

BIO-CURE adalah kotak pengering akrilik yang menangkap panas matahari lewat efek rumah kaca. Komponennya:
- **DHT22** mengukur suhu dan kelembapan (RH) ruang.
- **Load cell + HX711** menimbang penyusutan berat ikan.
- **Kipas exhaust** membuang udara lembap dan udara yang terlalu panas.
- **TEC (Peltier)** memanaskan ruang saat suhu kurang.
- **Panel surya** mengisi baterai yang menghidupkan seluruh sistem.

Aplikasi memantau proses secara real-time dan memberi tahu pengguna saat ikan mencapai target kering.

**Alur satu batch pengeringan**

1. Pengguna memilih jenis ikan, melakukan tare pada rak kosong, memasukkan ikan, lalu aplikasi mencatat berat awal.
2. Aplikasi menghitung berat target dari kadar air awal dan kadar air target (default ≤ 40%, sesuai SNI 8273:2016).
3. ESP32 menjaga suhu dan RH secara otomatis, lalu mengirim data setiap 30 detik.
4. Saat berat ≤ target, notifikasi "Target kering tercapai" muncul di aplikasi dan Telegram.

---

## 2. Fitur

- **Monitoring real-time:** suhu, RH, berat, tegangan baterai, serta status kipas dan TEC beserta alasan keduanya menyala atau mati.
- **Batch pengeringan (CRUD):** wizard batch baru, riwayat, catatan, dan hapus.
- **Jenis produk (CRUD):** kadar air awal dan target untuk tiap jenis ikan.
- **Perhitungan otomatis:** berat target dari kadar air, perkiraan kadar air saat ini, dan perkiraan waktu selesai.
- **Kontrol aktuator:**
  - Mode Auto / Nyala / Mati untuk kipas exhaust dan TEC.
  - Pengaturan ambang batas.
  - Tombol darurat yang mematikan semua aktuator.
- **Load cell dari aplikasi:** tare dan kalibrasi skala.
- **Notifikasi di aplikasi dan Telegram:** target tercapai, berat naik (ikan menyerap lembap), suhu berlebih, baterai rendah, serta ESP32 offline atau tersambung lagi.
- **Tahan WiFi putus:** ESP32 tetap mengontrol dan menyimpan data di buffer, lalu mengirimnya ulang tanpa data dobel.
- **Riwayat per batch:** grafik dan ekspor CSV untuk laporan.
- **PWA:** aplikasi bisa di-install ke layar utama HP.

---

## 3. Arsitektur

```
          ┌──────────── Kotak elektronik ────────────┐
[Panel surya]→[Solar charge controller]→[Baterai 12 V]─┬─→[LM2596 → 5 V]→[ESP32]←─ DHT22 (suhu, RH)
                                                       │                     ├──── HX711 + load cell (berat)
                                                       │                     ├──── OLED mini (tampilan lokal)
                                                       │                     └──── ADC: tegangan baterai
                                                       ├─→[MOSFET 1]→ Kipas exhaust 12 V   (GPIO 25)
                                                       └─→[MOSFET 2]→ TEC 12 V             (GPIO 26)

ESP32 ──HTTPS POST /rpc/ingest tiap 30 dtk──▶ Supabase (Postgres + Realtime + Auth)
   ▲                                             │  ├─ simpan telemetri, nilai batch, buat notifikasi
   └──── respons: konfigurasi + perintah ◀──────┘  └─ trigger → pg_net → Telegram Bot → HP
                                                 │
                                    Realtime     ▼
                                   Aplikasi web (PWA) di HP / laptop
```

**Prinsip pembagian tugas**

- **ESP32 memegang kendali.** Kipas dan TEC diatur di ESP32 dengan histeresis, jadi pengeringan tetap aman saat internet putus.
- **Backend mencatat dan menilai.** Backend menyimpan data, menandai target tercapai, dan membuat notifikasi, termasuk saat aplikasi ditutup.
- **Aplikasi hanya tampilan dan pengaturan.** Aplikasi tidak menyalakan aktuator secara langsung. Aplikasi hanya mengubah konfigurasi di database, lalu ESP32 mengambilnya di setiap pengiriman data.

| Bagian | Teknologi |
|---|---|
| Firmware | ESP32 (Arduino core), DHT22, HX711, OLED SSD1306, ArduinoJson, LittleFS |
| Backend | Supabase: Postgres, fungsi RPC (PostgREST), Realtime, Auth, `pg_net`, `pg_cron` |
| Aplikasi | HTML, CSS, JavaScript murni (ES modules, tanpa build); `supabase-js` dan Chart.js dari CDN; manifest + service worker (PWA) |
| Notifikasi | Telegram Bot API |

> Alternatif tanpa Supabase: ESP32 → broker MQTT (misalnya HiveMQ Cloud) → service kecil (Node.js) yang menyimpan data dan mengirim notifikasi. Kontrak data di bagian 7 tetap bisa dipakai sebagai payload MQTT. Kekurangannya, service tersebut harus menyala 24 jam.

---

## 4. Perangkat keras

### 4.1 Komponen

| Komponen | Fungsi | Catatan |
|---|---|---|
| ESP32 DevKit | Pusat kendali dan WiFi | Diberi daya 5 V dari LM2596 |
| DHT22 | Suhu dan RH ruang pengering | Setinggi rak ikan, tidak menempel ke dinding akrilik (rawan embun) dan tidak terkena matahari langsung |
| Load cell + HX711 | Berat ikan | Load cell di bawah baki bawah, sehingga yang terukur adalah **berat sampel rak bawah**. HX711 di kotak elektronik |
| OLED 0,96" I2C (SSD1306) | Tampilan lokal | Alamat I2C 0x3C |
| Kipas exhaust 12 V DC | Membuang udara lembap dan panas berlebih | Dipasang di sisi atas, dengan dioda flyback (mis. 1N4007) |
| TEC (mis. TEC1-12706) | Pemanas cadangan | Sisi panas menghadap ke dalam, sisi dingin di luar; heatsink di kedua sisi |
| Panel surya + solar charge controller | Mengisi baterai | Controller wajib dipasang di antara panel dan baterai |
| Baterai 12 V | Sumber daya | Lewat sekring dan sakelar utama |
| LM2596 | Menurunkan 12 V → 5 V | Hanya untuk ESP32, sensor, dan OLED |
| 2× MOSFET logic-level / modul MOSFET | Saklar kipas dan TEC | Untuk TEC, pilih modul ≥ 10 A yang bisa dipicu 3,3 V |
| Resistor 100 kΩ + 22 kΩ | Pembagi tegangan baterai | **Tambahan**, diperlukan untuk pengaman baterai TEC |

### 4.2 Alur daya

```
Panel surya → Solar charge controller → Baterai 12 V → Sekring + sakelar
   ├── LM2596 (12 V → 5 V) → ESP32 → DHT22, HX711 + load cell, OLED
   ├── MOSFET 1 → Kipas exhaust 12 V
   └── MOSFET 2 → TEC 12 V (+ kipas kecil heatsink sisi panas)
GND semua bagian disambung jadi satu.
```

### 4.3 Pemetaan pin

| Fungsi | GPIO | Catatan |
|---|---|---|
| DHT22 data | 4 | Pull-up 10 kΩ (modul DHT22 biasanya sudah ada) |
| HX711 DT | 18 | |
| HX711 SCK | 19 | |
| OLED SDA | 21 | I2C |
| OLED SCL | 22 | I2C |
| Gate MOSFET kipas exhaust | 25 | |
| Gate MOSFET TEC | 26 | Dulu dipakai untuk kipas masuk di skematik lama |
| Tegangan baterai (ADC) | 34 | Wajib pin ADC1. Pin ADC2 tidak bisa dibaca saat WiFi aktif |

### 4.4 Hal penting sebelum merakit

1. **TEC dan kipas mengambil daya langsung dari baterai 12 V lewat MOSFET.** Jangan mengambilnya dari LM2596. Modul TEC umum seperti TEC1-12706 menarik sekitar 5–6 A pada 12 V, sedangkan LM2596 hanya sanggup maksimal 3 A.
2. **Hitung anggaran energi TEC.** TEC adalah beban terbesar (±60 W), padahal panas paling dibutuhkan saat matahari tidak ada:
   ```
   Energi panel per hari ≈ Wp × jam matahari puncak × 0,75
   Beban dasar          ≈ 1 W (ESP32 + sensor + OLED) × 24 jam ≈ 24 Wh
   Jam TEC per hari     ≈ (energi panel − beban dasar − energi kipas) ÷ daya TEC
   ```
   Contoh: panel 20 Wp × 4,5 jam × 0,75 ≈ 67 Wh. Dikurangi 24 Wh beban dasar dan ±11 Wh untuk kipas, sisanya ±32 Wh, atau hanya **±30 menit TEC per hari**.

   Aki 12 V 7 Ah (≈ 84 Wh, efektif ±50%) akan habis setelah ±40 menit TEC menyala terus. Karena itu TEC hanya cocok untuk dorongan panas singkat dan wajib punya pengaman baterai (bagian 5). Pemanasan semalaman butuh panel dan baterai yang jauh lebih besar.
3. **Pasang TEC dengan benar.** Sisi panas menghadap ke dalam kotak dengan heatsink dan kipas kecil. Sisi dingin di luar kotak dengan heatsink. Tanpa heatsink di sisi dingin, TEC cepat panas dan tidak efektif.
4. **TEC cukup dikontrol on/off dengan histeresis.** Tidak perlu PWM. Jeda antar-pergantian berkisar menit, jadi TEC tidak nyala-mati terus.
5. **Baca tegangan baterai dengan pembagi tegangan:** Vbaterai = Vadc × (100 k + 22 k) / 22 k. Tegangan 14,4 V saat mengisi menjadi ±2,6 V di pin, masih aman untuk ESP32.
6. **Load cell akan bergeser (drift) saat ruang mencapai 50–60 °C.** HX711 ditaruh di kotak elektronik, tare dilakukan sebelum setiap batch, dan data berat dihaluskan dengan median (bagian 6).

---

## 5. Logika kontrol di ESP32

### 5.1 Ambang default

Nilai di bawah adalah titik awal. Tentukan ulang dari hasil uji, lalu ubah lewat halaman **Perangkat** di aplikasi.

| Kunci JSON | Default | Arti |
|---|---|---|
| `tec_on` | 35 °C | TEC menyala bila suhu ≤ nilai ini |
| `tec_off` | 40 °C | TEC mati bila suhu ≥ nilai ini |
| `fan_temp_on` | 55 °C | Kipas membuang panas bila suhu ≥ nilai ini |
| `fan_temp_off` | 50 °C | Kipas berhenti membuang panas bila suhu ≤ nilai ini |
| `fan_rh_on` | 65 % | Kipas membuang lembap bila RH ≥ nilai ini… |
| `fan_rh_min_temp` | 35 °C | …dan ruang cukup hangat (di malam dingin, udara luar sama lembapnya) |
| `fan_rh_off` | 55 % | Kipas berhenti membuang lembap bila RH ≤ nilai ini |
| `t_safe` | 65 °C | Batas aman: kipas dipaksa nyala, TEC dikunci, dan muncul notifikasi |
| `v_cut` | 11,9 V | TEC dikunci bila tegangan baterai di bawah nilai ini |
| `v_resume` | 12,3 V | TEC boleh menyala lagi bila tegangan di atas nilai ini |

Validasi wajib (di aplikasi): `tec_on < tec_off < fan_temp_off < fan_temp_on < t_safe`, `fan_rh_off < fan_rh_on`, dan `v_cut < v_resume`.

> Suhu terlalu tinggi ditambah udara terlalu kering membuat permukaan ikan cepat mengeras sementara bagian dalamnya masih basah. Ini sesuai keluhan narasumber tentang ikan yang "luarnya kering, dalamnya basah". Karena itu kipas juga dipakai untuk membuang panas, bukan hanya lembap.

### 5.2 Aturan prioritas

**Kipas exhaust** (aturan di atas mengalahkan aturan di bawahnya):
1. Mode darurat → mati.
2. Suhu ≥ `t_safe` → nyala (pengaman, berlaku juga di mode manual).
3. Mode manual Nyala/Mati → ikuti mode tersebut.
4. Auto → nyala bila sedang membuang panas atau membuang lembap (masing-masing dengan histeresis).

**Pemanas TEC:**
1. Mode darurat → mati.
2. Suhu ≥ `t_safe` → mati.
3. Baterai terkunci (< `v_cut`, terbuka lagi ≥ `v_resume`) → mati.
4. Mode manual Mati/Nyala → ikuti mode tersebut.
5. Auto: tidak ada batch berjalan → mati.
6. Auto: kipas sedang membuang panas → mati, supaya tidak saling melawan.
7. Auto: suhu ≤ `tec_on` → nyala sampai suhu ≥ `tec_off`.

Jika DHT22 gagal dibaca, aktifkan mode aman: TEC mati dan kipas nyala.

### 5.3 Kode kontrol (C++)

Fungsi ini murni (tanpa I/O), jadi mudah diuji. Panggil setiap kali sensor selesai dibaca (tiap 5 detik), lalu tulis `s.fan` dan `s.tec` ke pin MOSFET.

```cpp
// firmware/control.h — logika kontrol kipas exhaust & TEC (dipanggil tiap 5 detik)
#pragma once
#include <math.h>

struct Thresholds {
  float tecOn = 35, tecOff = 40;               // °C
  float fanTempOn = 55, fanTempOff = 50;       // °C
  float fanRhOn = 65, fanRhOff = 55;           // %
  float fanRhMinTemp = 35;                     // °C
  float tSafe = 65;                            // °C
  float vCut = 11.9f, vResume = 12.3f;         // V
};

enum class Mode { Auto, On, Off };

struct CtrlState {
  // latch histeresis
  bool hot = false, humid = false, heat = false, batLock = false;
  // keluaran
  bool fan = false, tec = false;
  const char* fanWhy = "idle";
  const char* tecWhy = "no_batch";
};

inline void control(CtrlState& s, float t, float rh, float v, const Thresholds& th,
                    Mode fanMode, Mode tecMode, bool estop, bool batchActive) {
  if (isnan(t) || isnan(rh)) {                 // DHT22 gagal dibaca → mode aman
    s.tec = false; s.tecWhy = estop ? "estop" : "sensor_error";
    s.fan = !estop; s.fanWhy = estop ? "estop" : "sensor_error";
    return;
  }

  // 1) perbarui latch histeresis (di semua mode, supaya kembali ke Auto tetap konsisten)
  if (t >= th.fanTempOn) s.hot = true;
  else if (t <= th.fanTempOff) s.hot = false;

  if (rh >= th.fanRhOn && t >= th.fanRhMinTemp) s.humid = true;
  else if (rh <= th.fanRhOff || t < th.fanRhMinTemp) s.humid = false;

  if (t <= th.tecOn) s.heat = true;
  else if (t >= th.tecOff) s.heat = false;

  if (!s.batLock && v < th.vCut) s.batLock = true;
  else if (s.batLock && v >= th.vResume) s.batLock = false;

  const bool overSafe = t >= th.tSafe;

  // 2) kipas exhaust
  if (estop)                     { s.fan = false; s.fanWhy = "estop"; }
  else if (overSafe)             { s.fan = true;  s.fanWhy = "safety"; }
  else if (fanMode == Mode::On)  { s.fan = true;  s.fanWhy = "manual_on"; }
  else if (fanMode == Mode::Off) { s.fan = false; s.fanWhy = "manual_off"; }
  else if (s.hot)                { s.fan = true;  s.fanWhy = "temp_high"; }
  else if (s.humid)              { s.fan = true;  s.fanWhy = "rh_high"; }
  else                           { s.fan = false; s.fanWhy = "idle"; }

  // 3) pemanas TEC
  if (estop)                     { s.tec = false; s.tecWhy = "estop"; }
  else if (overSafe)             { s.tec = false; s.tecWhy = "temp_safe"; }
  else if (s.batLock)            { s.tec = false; s.tecWhy = "battery_low"; }
  else if (tecMode == Mode::Off) { s.tec = false; s.tecWhy = "manual_off"; }
  else if (tecMode == Mode::On)  { s.tec = true;  s.tecWhy = "manual_on"; }
  else if (!batchActive)         { s.tec = false; s.tecWhy = "no_batch"; }
  else if (s.hot)                { s.tec = false; s.tecWhy = "fan_hot"; }
  else if (s.heat)               { s.tec = true;  s.tecWhy = "temp_low"; }
  else                           { s.tec = false; s.tecWhy = "temp_ok"; }
}
```

### 5.4 Siklus firmware

| Tugas | Interval | Keterangan |
|---|---|---|
| Baca DHT22, HX711 (rata-rata 10 sampel), dan ADC baterai (rata-rata 16 sampel) | 5 dtk | DHT22 minimal 2 dtk per pembacaan |
| `control()` lalu tulis pin MOSFET | 5 dtk | Tetap berjalan walau WiFi putus |
| Perbarui OLED | 5 dtk | Suhu, RH, berat, status kipas/TEC, ikon WiFi, dan status batch |
| Kirim telemetri (`POST /rest/v1/rpc/ingest`) | 30 dtk | Maksimal 50 data per kiriman (data buffer + data terbaru) |
| Simpan ke buffer LittleFS saat gagal kirim | — | File `/buf.jsonl` (satu JSON per baris). Batas ±4.000 baris ≈ 33 jam |

Tambahan:
- **Waktu:** `configTime(7 * 3600, 0, "pool.ntp.org", "time.google.com")`. Kirim `ts` sebagai detik epoch UTC dari `time(nullptr)`. Jangan mencatat data sebelum jam tersinkron; kalau perlu, pakai `server_time` dari respons terakhir.
- **Konfigurasi:** simpan JSON konfigurasi terakhir di NVS (`Preferences`). Setelah restart tanpa internet, ESP32 tetap memakai mode dan ambang terakhir.
- **Library:**
  - DHT sensor library (Adafruit) + Adafruit Unified Sensor
  - HX711 Arduino Library (bogde)
  - Adafruit SSD1306 + Adafruit GFX
  - ArduinoJson v7
  - Bawaan ESP32: `WiFi`, `WiFiClientSecure`, `HTTPClient`, `LittleFS`, `Preferences`

Konfigurasi perangkat:

```cpp
// firmware/config.example.h — salin menjadi config.h (jangan di-commit)
#pragma once
#define WIFI_SSID      "nama-wifi"
#define WIFI_PASS      "password-wifi"
#define SUPABASE_URL   "https://<project-ref>.supabase.co"
#define SUPABASE_KEY   "<publishable key / anon key>"
#define DEVICE_ID      "biocure-01"
#define DEVICE_KEY     "<device_key dari seed.sql>"

#define PIN_DHT        4
#define PIN_HX_DT      18
#define PIN_HX_SCK     19
#define PIN_FAN        25
#define PIN_TEC        26
#define PIN_VBAT       34
#define VBAT_RATIO     ((100.0f + 22.0f) / 22.0f)   // pembagi 100 kΩ + 22 kΩ

#define READ_EVERY_MS  5000
#define SEND_EVERY_MS  30000
#define BUFFER_MAX     4000                         // baris di /buf.jsonl
```

Contoh pengiriman:

```cpp
// firmware/ingest.cpp — kirim telemetri, terima konfigurasi + perintah
#include "config.h"
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

bool postIngest(const String& body, JsonDocument& resp) {
  WiFiClientSecure client;
  client.setInsecure();                       // prototipe; versi akhir: client.setCACert(ROOT_CA)
  HTTPClient http;
  http.begin(client, String(SUPABASE_URL) + "/rest/v1/rpc/ingest");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_KEY);                         // publishable / anon key
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);
  http.setTimeout(10000);
  const int code = http.POST(body);
  const bool ok = (code == 200) && !deserializeJson(resp, http.getString());
  http.end();
  return ok;   // false → simpan data ke /buf.jsonl, coba lagi 30 detik kemudian
}
```

---

## 6. Logika pengeringan

### 6.1 Kadar air dan berat target

Massa padatan (bagian kering) ikan tetap; yang hilang hanya airnya. Karena itu berat target dihitung dari kadar air (KA, basis basah):

```
berat_target = berat_awal × (1 − KA_awal) / (1 − KA_target)
```

| Berat awal | KA awal | KA target | Berat target | Penyusutan |
|---|---|---|---|---|
| 3,00 kg | 70% | 40% | 1,50 kg | 50% |
| 3,00 kg | 75% | 40% | 1,25 kg | 58% |
| 3,00 kg | 80% | 40% | 1,00 kg | 67% |

- **KA target:** default 40%, batas maksimal kadar air ikan asin kering menurut SNI 8273:2016. Produk setengah kering memakai standar lain (SNI 3461:2013 untuk teri nasi asin setengah kering: maks. 60%). Karena itu KA target disimpan per jenis produk.
- **KA awal:** berbeda untuk tiap jenis ikan dan lama penggaraman. Ukur sekali per jenis ikan dengan metode oven (bagian 12). Sebelum diukur, 75% hanya angka perkiraan.
- Jangan memakai patokan "penyusutan 60%" untuk semua ikan. Kalau KA awal sebenarnya 70%, patokan itu membuat ikan dikeringkan jauh melewati standar.

### 6.2 Perkiraan kadar air saat ini

```
KA_sekarang = 1 − (berat_awal × (1 − KA_awal)) / berat_sekarang
```

Tampilkan di aplikasi sebagai "Perkiraan kadar air 58% → target ≤ 40%". Bagi penjual, ini lebih bermakna daripada persentase susut berat.

### 6.3 Status batch

Status dihitung di aplikasi dari data 60 menit terakhir. Berat dihaluskan dengan median 5 data terakhir.

| Kode | Kondisi | Label di aplikasi | Warna |
|---|---|---|---|
| `collecting` | Data < 25 menit | Mengumpulkan data | Netral |
| `drying` | Berat turun > 0,2% berat awal per jam | Mengering | Aksen teal |
| `slow` | Berat stagnan, padahal suhu dan RH mendukung | Melambat | Kuning |
| `paused` | Berat stagnan, suhu < `tec_on` + 3 °C atau RH > 70% | Tertunda | Kuning |
| `absorbing` | Berat naik > 0,15% berat awal per jam | Menyerap lembap | Oranye |
| `done` | Median berat ≤ berat target | Target tercapai | Hijau |

> **"Berat konstan" saja tidak berarti kering.** Di malam hari atau saat mendung, berat juga berhenti turun. Berat bahkan bisa naik karena garam menyerap uap air dari udara lembap. Karena itu status "kering" hanya diberikan saat berat ≤ target.

Setiap status ditampilkan dengan ikon + label, jangan warna saja.

### 6.4 Perkiraan waktu selesai

Laju pengeringan melambat seiring berkurangnya air (model Lewis/Newton untuk lapisan tipis):

```
dX/dt = −k (X − Xe)      X = kadar air basis kering, Xe ≈ 0,1
```

Nilai `k` diperkirakan dari laju 60 menit terakhir. Waktu selesai = ln((X − Xe)/(Xt − Xe)) / k. Tampilkan sebagai "perkiraan bila kondisi seperti sekarang". Sembunyikan saat status bukan `drying`.

### 6.5 Kode (JavaScript, dipakai aplikasi)

```js
// app/js/drying.js — perhitungan kadar air, target, status, dan perkiraan selesai
export function targetWeight(w0, kaAwal, kaTarget) {
  return (w0 * (1 - kaAwal / 100)) / (1 - kaTarget / 100);
}

export function moistureNow(w0, kaAwal, w) {
  const dry = w0 * (1 - kaAwal / 100);          // massa padatan, tetap selama pengeringan
  return w > dry ? (1 - dry / w) * 100 : 0;     // % basis basah
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// kemiringan regresi linear berat terhadap waktu (kg per jam)
function slopePerHour(rows) {
  const t0 = rows[0].ts;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const r of rows) {
    const x = (r.ts - t0) / 3.6e6;
    sx += x; sy += r.w; sxx += x * x; sxy += x * r.w;
  }
  const n = rows.length, den = n * sxx - sx * sx;
  return den ? (n * sxy - sx * sy) / den : 0;
}

/**
 * batch: { w0, wTarget, kaAwal, reachedAt }       (kg, kg, %, tanggal|null)
 * rows : data batch terurut waktu: { ts (ms), t (°C), rh (%), w (kg) }
 * th   : ambang perangkat, minimal { tec_on }
 */
export function assessBatch(batch, rows, th) {
  const out = { status: 'collecting', wNow: null, kaNow: null, progress: 0, rateKgH: null, etaH: null };
  if (!rows.length) return out;

  const last = rows[rows.length - 1];
  const wNow = median(rows.slice(-5).map((r) => r.w));
  out.wNow = wNow;
  out.kaNow = moistureNow(batch.w0, batch.kaAwal, wNow);
  out.progress = Math.min(1, Math.max(0, (batch.w0 - wNow) / (batch.w0 - batch.wTarget)));
  if (batch.reachedAt) return { ...out, status: 'done', etaH: 0 };

  const win = rows.filter((r) => r.ts >= last.ts - 60 * 60e3);     // 60 menit terakhir
  if (win.length < 8 || last.ts - win[0].ts < 25 * 60e3) return out; // data belum cukup

  const rate = slopePerHour(win);
  const rel = rate / batch.w0;                                      // fraksi berat awal per jam
  out.rateKgH = rate;

  if (rel < -0.002) {
    out.status = 'drying';
    const dry = batch.w0 * (1 - batch.kaAwal / 100);
    const X = wNow / dry - 1, Xt = batch.wTarget / dry - 1, Xe = 0.1;
    if (X <= Xt) out.etaH = 0;
    else if (Xt - Xe > 0) {
      const k = -(rate / dry) / (X - Xe);                            // model Lewis
      out.etaH = Math.log((X - Xe) / (Xt - Xe)) / k;
    } else out.etaH = (wNow - batch.wTarget) / -rate;               // cadangan: linear
  } else if (rel > 0.0015) {
    out.status = 'absorbing';
  } else {
    const poor = last.t < th.tec_on + 3 || last.rh > 70;
    out.status = poor ? 'paused' : 'slow';
  }
  return out;
}
```

Data dari Supabase memakai `ts` berupa teks ISO, jadi ubah dulu dengan `new Date(r.ts).getTime()`.

### 6.6 Notifikasi

Notifikasi dibuat di database supaya tetap terkirim saat aplikasi ditutup.

| Jenis | Pemicu | Jeda minimum | Dibuat oleh |
|---|---|---|---|
| `target` | Median 5 data terakhir ≤ berat target | Sekali per batch | `evaluate_device()` |
| `absorbing` | Median berat > rata-rata 10 menit terendah dalam 1 jam terakhir × 1,01 | 6 jam | `evaluate_device()` |
| `overtemp` | Suhu ≥ `t_safe` | 1 jam | `evaluate_device()` |
| `battery_low` | ESP32 melaporkan `tec_why = battery_low` | 6 jam | `evaluate_device()` |
| `offline` | Tidak ada data > 2 menit | Setiap kejadian | `check_offline()` via `pg_cron` |
| `online` | Data masuk lagi setelah offline | Setiap kejadian | `ingest()` |

---

## 7. Kontrak data ESP32 ↔ backend

### 7.1 Permintaan

```
POST https://<project-ref>.supabase.co/rest/v1/rpc/ingest
Content-Type: application/json
apikey: <publishable key / anon key>
Authorization: Bearer <key yang sama>
```

```json
{
  "p_device_id": "biocure-01",
  "p_device_key": "kunci-rahasia-perangkat",
  "p_readings": [
    { "ts": 1763380200, "t": 47.3, "rh": 31.2, "w": 2.184, "v": 12.41,
      "fan": 1, "tec": 0, "fan_why": "rh_high", "tec_why": "temp_ok", "cfg": 7 }
  ],
  "p_acks": [ { "id": 12, "result": "ok" } ],
  "p_meta": { "ip": "192.168.1.45", "rssi": -61, "fw": "0.1.0", "uptime": 86400 }
}
```

| Field telemetri | Tipe | Arti |
|---|---|---|
| `ts` | int | Detik epoch UTC (NTP). Kunci unik bersama `device_id`, jadi data buffer tidak tercatat dobel |
| `t`, `rh` | float | Suhu °C dan RH % dari DHT22 |
| `w` | float | Berat bersih (kg) setelah tare, 3 desimal |
| `v` | float | Tegangan baterai (V) |
| `fan`, `tec` | 0/1 | Status aktuator setelah `control()` |
| `fan_why`, `tec_why` | string | Alasan status (tabel 7.4) |
| `cfg` | int | Versi konfigurasi yang sedang dipakai ESP32 |

### 7.2 Respons

```json
{
  "server_time": 1763380201,
  "config": {
    "version": 7, "fan_mode": "auto", "tec_mode": "auto", "estop": false,
    "batch_active": true, "batch_id": 12,
    "thresholds": { "tec_on": 35, "tec_off": 40, "fan_temp_on": 55, "fan_temp_off": 50,
                    "fan_rh_on": 65, "fan_rh_off": 55, "fan_rh_min_temp": 35,
                    "t_safe": 65, "v_cut": 11.9, "v_resume": 12.3 }
  },
  "commands": [ { "id": 13, "type": "tare", "payload": {} } ]
}
```

Jika `config.version` berbeda dari yang tersimpan, ESP32 menerapkan konfigurasi baru dan menyimpannya ke NVS. Setiap perintah dijalankan sekali, lalu hasilnya dikirim di `p_acks` pada pengiriman berikutnya. Perintah yang belum di-ack dalam 2 menit akan dikirim ulang.

### 7.3 Perintah

| `type` | `payload` | Yang dilakukan ESP32 |
|---|---|---|
| `tare` | `{}` | `scale.tare(20)` lalu simpan offset ke NVS. Ditolak (`result: "busy"`) bila ada batch berjalan |
| `calibrate` | `{ "known_g": 1000 }` | Hitung faktor skala dari beban acuan di rak kosong, lalu simpan ke NVS |
| `reboot` | `{}` | `ESP.restart()` setelah ack terkirim |

### 7.4 Kode alasan → teks di aplikasi

| Kode | Untuk | Teks |
|---|---|---|
| `idle` | Kipas | Suhu dan RH dalam batas |
| `temp_high` | Kipas | Membuang panas (berhenti di ≤ `fan_temp_off` °C) |
| `rh_high` | Kipas | Membuang lembap (berhenti di RH ≤ `fan_rh_off`%) |
| `safety` | Kipas | Pengaman: suhu ≥ `t_safe` °C |
| `temp_low` | TEC | Memanaskan (berhenti di ≥ `tec_off` °C) |
| `temp_ok` | TEC | Suhu cukup (menyala bila ≤ `tec_on` °C) |
| `no_batch` | TEC | Tidak ada batch berjalan |
| `battery_low` | TEC | Baterai rendah, dikunci sampai ≥ `v_resume` V |
| `temp_safe` | TEC | Pengaman suhu aktif |
| `fan_hot` | TEC | Ditahan: kipas sedang membuang panas |
| `manual_on` / `manual_off` | Keduanya | Manual: nyala / Manual: mati |
| `estop` | Keduanya | Mode darurat |
| `sensor_error` | Keduanya | Sensor DHT22 error, mode aman |

---

## 8. Backend Supabase

### 8.1 Langkah

1. Buat proyek di [supabase.com](https://supabase.com). Pilih region Singapore supaya dekat dari Aceh.
2. Buka **Database → Extensions**, lalu aktifkan `pg_net` dan `pg_cron`.
3. Buka **SQL Editor**, tempel seluruh isi `supabase/schema.sql` (8.2), lalu Run.
4. Jalankan isi `supabase/seed.sql` (8.3). Salin `device_key` yang muncul ke `config.h` firmware.
5. Ambil URL proyek dan publishable key (atau anon key) dari **Project Settings → API Keys**.
6. Buka **Authentication → Users**. Tambahkan akun untuk tiap anggota kelompok, lalu matikan pendaftaran publik (*Allow new users to sign up*).

> Proyek paket gratis Supabase di-pause bila aktivitas database terlalu sedikit selama seminggu. Data dari ESP32 terhitung aktivitas. Kalau alat lama dimatikan, buka proyek dari dashboard untuk mengaktifkannya lagi.

### 8.2 Skema

```sql
-- supabase/schema.sql — skema BIO-CURE (jalankan sekali di SQL Editor)

create extension if not exists pg_net;      -- kirim notifikasi Telegram dari database

-- ============ Tabel ============

create table public.devices (
  id              text primary key,                 -- contoh: 'biocure-01'
  name            text not null default 'BIO-CURE',
  last_seen       timestamptz,
  online          boolean not null default false,
  ip              text,
  rssi            int,
  fw              text,
  uptime_s        bigint,
  -- konfigurasi yang diinginkan aplikasi; dikirim ke ESP32 di setiap respons ingest
  fan_mode        text not null default 'auto' check (fan_mode in ('auto', 'on', 'off')),
  tec_mode        text not null default 'auto' check (tec_mode in ('auto', 'on', 'off')),
  estop           boolean not null default false,
  thresholds      jsonb not null default '{
    "tec_on": 35, "tec_off": 40,
    "fan_temp_on": 55, "fan_temp_off": 50,
    "fan_rh_on": 65, "fan_rh_off": 55, "fan_rh_min_temp": 35,
    "t_safe": 65, "v_cut": 11.9, "v_resume": 12.3
  }'::jsonb,
  config_version  int not null default 1,           -- naik otomatis saat konfigurasi berubah
  applied_config  int                               -- versi yang terakhir dilaporkan ESP32
);

-- kunci perangkat dipisah supaya tidak pernah terbaca dari aplikasi
create table public.device_secrets (
  device_id   text primary key references public.devices (id) on delete cascade,
  device_key  text not null
);

create table public.products (
  id          bigint generated always as identity primary key,
  name        text not null,
  ka_awal     numeric(4, 1) not null check (ka_awal between 40 and 95),   -- % basis basah
  ka_target   numeric(4, 1) not null check (ka_target between 5 and 70),
  note        text,
  created_at  timestamptz not null default now(),
  check (ka_target < ka_awal)
);

create table public.batches (
  id            bigint generated always as identity primary key,
  device_id     text not null references public.devices (id),
  product_id    bigint references public.products (id) on delete set null,
  product_name  text not null,                    -- salinan, riwayat aman walau produk dihapus
  ka_awal       numeric(4, 1) not null,
  ka_target     numeric(4, 1) not null,
  w0            numeric(7, 3) not null check (w0 > 0),                     -- kg
  w_target      numeric(7, 3) generated always as
                  (round(w0 * (1 - ka_awal / 100) / (1 - ka_target / 100), 3)) stored,
  status        text not null default 'running' check (status in ('running', 'done', 'cancelled')),
  started_at    timestamptz not null default now(),
  reached_at    timestamptz,
  ended_at      timestamptz,
  note          text,
  check (ka_target < ka_awal)
);
-- satu perangkat hanya boleh punya satu batch berjalan
create unique index batches_one_running on public.batches (device_id) where status = 'running';

create table public.readings (
  device_id  text not null references public.devices (id),
  ts         timestamptz not null,
  batch_id   bigint references public.batches (id) on delete cascade,
  t          real,
  rh         real,
  w          real,
  vbat       real,
  fan        boolean,
  tec        boolean,
  fan_why    text,
  tec_why    text,
  primary key (device_id, ts)                       -- data buffer yang terkirim ulang tidak dobel
);
create index readings_batch_ts on public.readings (batch_id, ts);

create table public.commands (
  id          bigint generated always as identity primary key,
  device_id   text not null references public.devices (id),
  type        text not null check (type in ('tare', 'calibrate', 'reboot')),
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  acked_at    timestamptz,
  result      text
);

create table public.notifications (
  id          bigint generated always as identity primary key,
  device_id   text references public.devices (id),
  batch_id    bigint references public.batches (id) on delete cascade,
  type        text not null,
  title       text not null,
  body        text,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_recent on public.notifications (created_at desc);

-- rahasia server (token bot Telegram); tanpa policy → tidak terbaca dari aplikasi
create table public.app_secrets (
  key    text primary key,
  value  text not null
);

-- ============ Versi konfigurasi ============

create or replace function public.bump_config_version()
returns trigger language plpgsql as $$
begin
  if (new.fan_mode, new.tec_mode, new.estop, new.thresholds)
     is distinct from (old.fan_mode, old.tec_mode, old.estop, old.thresholds) then
    new.config_version := old.config_version + 1;
  end if;
  return new;
end $$;

create trigger devices_bump_config
before update on public.devices
for each row execute function public.bump_config_version();

-- ============ Notifikasi ============

-- angka gaya Indonesia untuk teks notifikasi: 1.25 → '1,25'
create or replace function public.id_num(x numeric, d int)
returns text language sql immutable as $$ select replace(round(x, d)::text, '.', ',') $$;

-- buat notifikasi, kecuali jenis yang sama sudah dibuat dalam rentang p_gap
create or replace function public.notify(
  p_device text, p_batch bigint, p_type text, p_title text, p_body text,
  p_gap interval default interval '1 hour')
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from notifications
     where device_id = p_device and type = p_type
       and batch_id is not distinct from p_batch
       and created_at > now() - p_gap
  ) then
    return;
  end if;
  insert into notifications (device_id, batch_id, type, title, body)
  values (p_device, p_batch, p_type, p_title, p_body);
end $$;

-- kirim setiap notifikasi baru ke Telegram (bila token sudah diisi)
create or replace function public.notifications_to_telegram()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  tok   text;
  chat  text;
begin
  select value into tok  from app_secrets where key = 'telegram_token';
  select value into chat from app_secrets where key = 'telegram_chat_id';
  if tok is null or chat is null then
    return new;
  end if;
  perform net.http_post(
    url  := 'https://api.telegram.org/bot' || tok || '/sendMessage',
    body := jsonb_build_object(
              'chat_id', chat,
              'text', 'BIO-CURE · ' || new.title || E'\n' || coalesce(new.body, ''))
  );
  return new;
end $$;

create trigger notifications_telegram
after insert on public.notifications
for each row execute function public.notifications_to_telegram();

-- ============ Evaluasi setelah data masuk ============

create or replace function public.evaluate_device(p_device text)
returns void language plpgsql security definer set search_path = public as $$
declare
  th      jsonb;
  last_r  readings;
  b       batches;
  w_med   double precision;
  w_low   double precision;
begin
  select thresholds into th from devices where id = p_device;
  select * into last_r from readings where device_id = p_device order by ts desc limit 1;
  if not found then
    return;
  end if;

  if last_r.t >= (th ->> 't_safe')::real then
    perform notify(p_device, null, 'overtemp', 'Suhu ruang terlalu tinggi',
      format('Suhu %s °C melewati batas aman %s °C. Kipas dipaksa menyala dan TEC dikunci.',
             id_num(last_r.t::numeric, 1), id_num((th ->> 't_safe')::numeric, 1)));
  end if;

  if last_r.tec_why = 'battery_low' then
    perform notify(p_device, null, 'battery_low', 'Baterai rendah',
      format('Baterai %s V. Pemanas TEC dikunci sampai baterai terisi kembali.',
             id_num(last_r.vbat::numeric, 2)),
      interval '6 hours');
  end if;

  select * into b from batches where device_id = p_device and status = 'running';
  if not found then
    return;
  end if;

  -- median 5 data terakhir supaya tidak terpicu derau load cell
  select percentile_cont(0.5) within group (order by s.w) into w_med
    from (select w from readings where batch_id = b.id order by ts desc limit 5) s;

  if b.reached_at is null and w_med <= b.w_target then
    update batches set reached_at = now() where id = b.id;
    perform notify(p_device, b.id, 'target', 'Target kering tercapai',
      format('Batch #%s (%s) mencapai %s kg (target %s kg). Perkiraan kadar air ≤ %s%%. Ikan bisa diangkat.',
             b.id, b.product_name, id_num(w_med::numeric, 2), id_num(b.w_target, 2), trim_scale(b.ka_target)),
      interval '100 years');
  end if;

  -- berat naik > 1% dari rata-rata 10 menit terendah dalam 1 jam terakhir → ikan menyerap lembap
  -- (rata-rata per 10 menit, bukan titik terendah, supaya tidak keliru saat berat sedang turun)
  select min(avg_w) into w_low from (
    select avg(w) as avg_w from readings
     where batch_id = b.id and ts > last_r.ts - interval '1 hour'
     group by date_bin(interval '10 minutes', ts, timestamptz '2000-01-01 00:00:00+00')
  ) s;
  if w_med > w_low * 1.01 then
    perform notify(p_device, b.id, 'absorbing', 'Berat ikan naik',
      format('Berat naik %s g dalam 1 jam terakhir (RH %s%%). Ikan sedang menyerap lembap dari udara.',
             round(((w_med - w_low) * 1000)::numeric), round(last_r.rh::numeric)),
      interval '6 hours');
  end if;
end $$;

-- ============ Endpoint ESP32 ============

create or replace function public.ingest(
  p_device_id   text,
  p_device_key  text,
  p_readings    jsonb,
  p_acks        jsonb default '[]'::jsonb,
  p_meta        jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  dev       devices;
  run_b     batches;
  r         jsonb;
  r_ts      timestamptz;
  n_in      int := 0;
  last_cfg  int;
  cmds      jsonb;
begin
  -- 1) autentikasi perangkat
  if not exists (select 1 from device_secrets
                  where device_id = p_device_id and device_key = p_device_key) then
    raise exception 'perangkat tidak dikenal atau kunci salah' using errcode = '28000';
  end if;
  select * into dev from devices where id = p_device_id for update;
  select * into run_b from batches where device_id = p_device_id and status = 'running';

  -- 2) simpan telemetri, termasuk data buffer saat WiFi putus
  for r in select value from jsonb_array_elements(coalesce(p_readings, '[]'::jsonb)) loop
    r_ts := to_timestamp((r ->> 'ts')::double precision);
    insert into readings (device_id, ts, batch_id, t, rh, w, vbat, fan, tec, fan_why, tec_why)
    values (p_device_id, r_ts,
            case when run_b.id is not null and r_ts >= run_b.started_at then run_b.id end,
            (r ->> 't')::real, (r ->> 'rh')::real, (r ->> 'w')::real, (r ->> 'v')::real,
            coalesce((r ->> 'fan')::int, 0) = 1, coalesce((r ->> 'tec')::int, 0) = 1,
            r ->> 'fan_why', r ->> 'tec_why')
    on conflict (device_id, ts) do nothing;
    n_in := n_in + 1;
    last_cfg := coalesce((r ->> 'cfg')::int, last_cfg);
  end loop;

  -- 3) catat perintah yang sudah dijalankan ESP32
  update commands c
     set acked_at = now(), result = a.elem ->> 'result'
    from jsonb_array_elements(coalesce(p_acks, '[]'::jsonb)) as a (elem)
   where c.id = (a.elem ->> 'id')::bigint and c.device_id = p_device_id;

  -- 4) status perangkat
  if not dev.online and dev.last_seen is not null then
    perform notify(p_device_id, null, 'online', 'ESP32 tersambung lagi',
      format('%s data diterima, termasuk data yang tertahan di buffer.', n_in),
      interval '1 minute');
  end if;
  update devices set
    last_seen      = now(),
    online         = true,
    ip             = coalesce(p_meta ->> 'ip', ip),
    rssi           = coalesce((p_meta ->> 'rssi')::int, rssi),
    fw             = coalesce(p_meta ->> 'fw', fw),
    uptime_s       = coalesce((p_meta ->> 'uptime')::bigint, uptime_s),
    applied_config = coalesce(last_cfg, applied_config)
  where id = p_device_id;

  -- 5) evaluasi batch & notifikasi
  if n_in > 0 then
    perform evaluate_device(p_device_id);
  end if;

  -- 6) perintah yang belum dikirim, atau belum di-ack lebih dari 2 menit
  with pending as (
    update commands set sent_at = now()
     where device_id = p_device_id and acked_at is null
       and (sent_at is null or sent_at < now() - interval '2 minutes')
    returning id, type, payload
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'payload', payload)), '[]'::jsonb)
    into cmds from pending;

  return jsonb_build_object(
    'server_time', floor(extract(epoch from now())),
    'config', jsonb_build_object(
      'version',      dev.config_version,
      'fan_mode',     dev.fan_mode,
      'tec_mode',     dev.tec_mode,
      'estop',        dev.estop,
      'batch_active', run_b.id is not null,
      'batch_id',     run_b.id,
      'thresholds',   dev.thresholds),
    'commands', cmds);
end $$;

-- ============ Deteksi offline (dijadwalkan pg_cron tiap menit) ============

create or replace function public.check_offline()
returns void language plpgsql security definer set search_path = public as $$
declare
  d record;
begin
  for d in
    update devices set online = false
     where online and last_seen < now() - interval '2 minutes'
    returning id, last_seen
  loop
    perform notify(d.id, null, 'offline', 'ESP32 offline',
      format('Tidak ada data sejak %s WIB. Data disimpan di buffer perangkat dan dikirim saat tersambung lagi.',
             to_char(d.last_seen at time zone 'Asia/Jakarta', 'DD/MM HH24:MI')),
      interval '1 minute');
  end loop;
end $$;

-- ============ Data grafik riwayat (rata-rata per interval) ============

create or replace function public.batch_series(p_batch bigint, p_bucket interval default interval '5 minutes')
returns table (ts timestamptz, t real, rh real, w real, vbat real, fan_ratio real, tec_ratio real)
language sql stable set search_path = public as $$
  select date_bin(p_bucket, r.ts, timestamptz '2000-01-01 00:00:00+00'),
         avg(r.t)::real, avg(r.rh)::real, avg(r.w)::real, avg(r.vbat)::real,
         avg(r.fan::int)::real, avg(r.tec::int)::real
    from readings r
   where r.batch_id = p_batch
   group by 1
   order by 1
$$;

-- ============ Hak akses ============

-- fungsi internal tidak boleh dipanggil dari luar
revoke execute on function public.notify(text, bigint, text, text, text, interval) from public, anon, authenticated;
revoke execute on function public.evaluate_device(text) from public, anon, authenticated;
revoke execute on function public.check_offline() from public, anon, authenticated;
grant execute on function public.ingest(text, text, jsonb, jsonb, jsonb) to anon, authenticated;

alter table public.devices        enable row level security;
alter table public.device_secrets enable row level security;
alter table public.products       enable row level security;
alter table public.batches        enable row level security;
alter table public.readings       enable row level security;
alter table public.commands       enable row level security;
alter table public.notifications  enable row level security;
alter table public.app_secrets    enable row level security;

-- anggota kelompok yang login boleh melihat & mengatur; device_secrets dan app_secrets tanpa policy
create policy "anggota: lihat perangkat" on public.devices       for select to authenticated using (true);
create policy "anggota: atur perangkat"  on public.devices       for update to authenticated using (true) with check (true);
create policy "anggota: kelola produk"   on public.products      for all    to authenticated using (true) with check (true);
create policy "anggota: kelola batch"    on public.batches       for all    to authenticated using (true) with check (true);
create policy "anggota: lihat data"      on public.readings      for select to authenticated using (true);
create policy "anggota: kirim perintah"  on public.commands      for all    to authenticated using (true) with check (true);
create policy "anggota: notifikasi"      on public.notifications for all    to authenticated using (true) with check (true);

-- ============ Realtime ============

alter publication supabase_realtime
  add table public.readings, public.devices, public.notifications, public.batches, public.commands;
```

### 8.3 Data awal, Telegram, dan jadwal

```sql
-- supabase/seed.sql — perangkat, kunci perangkat, dan jenis produk awal
insert into public.devices (id, name) values ('biocure-01', 'BIO-CURE Kelompok 8');

insert into public.device_secrets (device_id, device_key)
values ('biocure-01', gen_random_uuid()::text)
returning device_key;                                   -- salin nilai ini ke firmware/config.h

insert into public.products (name, ka_awal, ka_target, note) values
  ('Ikan Asin Teri',  75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Belah', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Rebon', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Gabus', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven');

-- Telegram (opsional): token dari @BotFather, chat_id dari getUpdates
-- insert into public.app_secrets (key, value) values
--   ('telegram_token', '123456789:ABC-isi-token-bot'),
--   ('telegram_chat_id', '123456789');

-- cek perangkat offline tiap menit (setelah pg_cron aktif)
-- select cron.schedule('biocure-cek-offline', '* * * * *', 'select public.check_offline()');
```

**Menyiapkan bot Telegram**

1. Di Telegram, chat ke **@BotFather**, kirim `/newbot`, lalu salin token yang diberikan.
2. Kirim satu pesan apa saja ke bot baru tersebut.
3. Buka `https://api.telegram.org/bot<TOKEN>/getUpdates` dan salin `chat.id`. Untuk grup, tambahkan bot ke grup dulu; `chat.id` grup bernilai negatif.
4. Isi tabel `app_secrets` seperti contoh di atas.

---

## 9. Aplikasi web (PWA)

Aplikasi dibuat dengan **HTML, CSS, dan JavaScript murni**. Tidak ada framework, npm, atau proses build. Library diambil dari CDN:
- `supabase-js` untuk data, login, dan realtime.
- Chart.js untuk grafik.

Aplikasi tetap bisa di-install di HP sebagai PWA lewat `manifest.json` dan service worker.

### 9.1 Struktur folder

```
app/
├── index.html            # kerangka: header, <main id="app">, navigasi bawah
├── manifest.json         # identitas PWA (nama, ikon, warna)
├── sw.js                 # service worker: menyimpan file aplikasi di cache
├── icons/                # icon-192.png, icon-512.png
├── css/
│   └── style.css         # token warna dari mockup + komponen
└── js/
    ├── config.js         # URL Supabase, publishable key, DEVICE_ID
    ├── supabase.js       # membuat client Supabase
    ├── main.js           # titik awal: daftar halaman, cek login, service worker
    ├── router.js         # routing berbasis hash (#/dashboard, #/riwayat/12, …)
    ├── store.js          # data bersama + satu langganan realtime
    ├── drying.js         # rumus & status batch (bagian 6.5)
    ├── reasons.js        # kode status/alasan → teks Indonesia
    ├── format.js         # angka & waktu gaya Indonesia (WIB)
    ├── ui.js             # helper DOM aman, toast, dialog, unduh CSV
    ├── charts.js         # grafik waktu dengan Chart.js
    └── pages/
        ├── login.js
        ├── dashboard.js
        ├── batch-baru.js
        ├── riwayat.js
        ├── batch-detail.js
        ├── perangkat.js
        └── notifikasi.js
```

Semua file JS adalah ES module (`import`/`export`). Karena itu aplikasi harus dibuka lewat server lokal, tidak bisa dengan klik dua kali `index.html` (bagian 11).

### 9.2 Kerangka halaman

```html
<!-- app/index.html -->
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0b1220">
  <title>BIO-CURE Monitor</title>
  <link rel="manifest" href="manifest.json">
  <link rel="icon" href="icons/icon-192.png">
  <link rel="stylesheet" href="css/style.css">
  <!-- library dari CDN, versi dikunci supaya tidak berubah tiba-tiba -->
  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js"></script>
  <script type="module" src="js/main.js"></script>
</head>
<body>
  <header class="top">
    <div>
      <p class="eyebrow">BIO-CURE</p>
      <h1 id="page-title">Dashboard</h1>
    </div>
    <div class="chips">
      <span id="chip-esp" class="chip">ESP32</span>
      <span id="chip-bat" class="chip">—</span>
      <a id="chip-notif" class="chip" href="#/notifikasi">Notifikasi</a>
    </div>
  </header>
  <main id="app"></main>
  <nav class="tabs" aria-label="Menu utama">
    <a href="#/dashboard">Dashboard</a>
    <a href="#/batch-baru">Batch Baru</a>
    <a href="#/riwayat">Riwayat</a>
    <a href="#/perangkat">Perangkat</a>
  </nav>
  <div id="toast" role="status" aria-live="polite"></div>
</body>
</html>
```

```css
/* app/css/style.css — tema gelap mengikuti mockup kelompok (navy + teal) */
:root {
  color-scheme: dark;
  --bg: #0b1220;
  --surface: #111b2d;
  --line: #1e293b;
  --ink: #e2e8f0;
  --ink-2: #94a3b8;
  --accent: #14b8a6;
  --good: #0ca30c;
  --warn: #fab219;
  --serious: #ec835a;
  --crit: #d03b3b;
  --radius: 16px;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); }
.top {
  position: sticky; top: 0; z-index: 10;
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
  padding: max(12px, env(safe-area-inset-top)) 16px 12px;
  background: var(--bg); border-bottom: 1px solid var(--line);
}
.top h1 { margin: 0; font-size: 20px; }
.eyebrow { margin: 0; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.chip {
  padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px;
  font-size: 12px; color: var(--ink-2); text-decoration: none;
}
.chip[data-online="true"] { color: var(--ink); border-color: var(--accent); }
.chip[data-online="false"] { color: var(--ink); border-color: var(--crit); }
main { max-width: 560px; margin: 0 auto; padding: 16px 16px 96px; display: grid; gap: 12px; }
.card {
  display: grid; gap: 8px; padding: 16px;
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
}
.card h2 { margin: 0; font-size: 15px; }
.hero { margin: 0; font-size: 40px; font-weight: 700; }
.muted { margin: 0; color: var(--ink-2); font-size: 14px; }
.pill {
  justify-self: start; padding: 3px 10px; border-radius: 999px;
  font-size: 12px; font-weight: 600; background: var(--line);
}
.pill[data-status="drying"]    { background: color-mix(in srgb, var(--accent) 22%, transparent); }
.pill[data-status="done"]      { background: color-mix(in srgb, var(--good) 28%, transparent); }
.pill[data-status="slow"],
.pill[data-status="paused"]    { background: color-mix(in srgb, var(--warn) 25%, transparent); }
.pill[data-status="absorbing"] { background: color-mix(in srgb, var(--serious) 28%, transparent); }
.chart-box { position: relative; height: 160px; }          /* Chart.js butuh wadah ber-tinggi tetap */
.row { display: flex; gap: 8px; justify-content: flex-end; }
.btn {
  padding: 12px 16px; border-radius: 12px; border: 1px solid var(--line);
  background: transparent; color: var(--ink); font: inherit; font-weight: 600; cursor: pointer;
}
.btn.primary { background: var(--accent); border-color: var(--accent); color: #042f2a; }
.btn.danger { border-color: var(--crit); color: #fca5a5; }
label { font-size: 13px; color: var(--ink-2); }
input, select, textarea {
  width: 100%; padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--line); background: var(--bg); color: var(--ink); font: inherit;
}
.error { margin: 0; color: #fca5a5; font-size: 14px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
dialog { color: var(--ink); max-width: 360px; }
dialog::backdrop { background: rgb(0 0 0 / .6); }
.tabs {
  position: fixed; inset: auto 0 0 0;
  display: grid; grid-template-columns: repeat(4, 1fr);
  background: var(--surface); border-top: 1px solid var(--line);
  padding-bottom: env(safe-area-inset-bottom);
}
.tabs a { padding: 14px 4px; text-align: center; font-size: 12px; color: var(--ink-2); text-decoration: none; }
.tabs a[aria-current="page"] { color: var(--accent); font-weight: 700; }
body[data-route="login"] .tabs,
body[data-route="login"] .chips { display: none; }
#toast {
  position: fixed; left: 50%; bottom: 84px; transform: translateX(-50%);
  padding: 10px 14px; border-radius: 12px; background: var(--ink); color: var(--bg);
  font-size: 14px; opacity: 0; pointer-events: none; transition: opacity .2s;
}
#toast.show { opacity: 1; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
```

### 9.3 Koneksi Supabase

```js
// app/js/config.js — publishable key memang boleh ada di browser; datanya dijaga RLS
export const SUPABASE_URL = 'https://<project-ref>.supabase.co';
export const SUPABASE_KEY = '<publishable key / anon key>';   // JANGAN pakai secret key / service_role
export const DEVICE_ID = 'biocure-01';
```

```js
// app/js/supabase.js — window.supabase berasal dari <script> CDN di index.html
import { SUPABASE_URL, SUPABASE_KEY, DEVICE_ID } from './config.js';

export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
export { DEVICE_ID };
```

### 9.4 Routing dan titik awal

Setiap halaman adalah fungsi `render(root, params)`. Fungsi ini membangun DOM dan boleh mengembalikan fungsi *cleanup* (melepas langganan, menghapus grafik). Router memanggil cleanup itu saat pengguna pindah halaman.

```js
// app/js/router.js — routing berbasis hash: #/dashboard, #/riwayat/12, …
const routes = [];
let cleanup = null;
let seq = 0;

export function route(pattern, title, render) {
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
  routes.push({ re, title, render });
}

export function startRouter(root, guard = async () => null) {
  async function go() {
    const my = ++seq;
    const path = location.hash.slice(1) || '/dashboard';
    const redirect = await guard(path);
    if (my !== seq) return;                       // sudah ada navigasi yang lebih baru
    if (redirect) { location.hash = '#' + redirect; return; }
    const hit = routes.find((r) => r.re.test(path));
    if (!hit) { location.hash = '#/dashboard'; return; }

    if (cleanup) cleanup();                       // lepas langganan & grafik halaman lama
    cleanup = null;
    root.replaceChildren();
    document.body.dataset.route = path.split('/')[1];
    document.getElementById('page-title').textContent = hit.title;
    for (const a of document.querySelectorAll('.tabs a')) {
      if (path.startsWith(a.getAttribute('href').slice(1))) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    cleanup = (await hit.render(root, path.match(hit.re).groups ?? {})) ?? null;
  }
  window.addEventListener('hashchange', go);
  go();
}
```

```js
// app/js/main.js — titik awal aplikasi
import { supabase } from './supabase.js';
import { route, startRouter } from './router.js';
import { initStore } from './store.js';
import { renderLogin } from './pages/login.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderNewBatch } from './pages/batch-baru.js';
import { renderHistory } from './pages/riwayat.js';
import { renderBatchDetail } from './pages/batch-detail.js';
import { renderDevice } from './pages/perangkat.js';
import { renderNotifications } from './pages/notifikasi.js';

route('/login', 'Masuk', renderLogin);
route('/dashboard', 'Dashboard', renderDashboard);
route('/batch-baru', 'Batch Baru', renderNewBatch);
route('/riwayat', 'Riwayat', renderHistory);
route('/riwayat/:id', 'Detail Batch', renderBatchDetail);
route('/perangkat', 'Perangkat', renderDevice);
route('/notifikasi', 'Notifikasi', renderNotifications);

const { data } = await supabase.auth.getSession();
if (data.session) await initStore();

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') location.hash = '#/login';
});

// semua halaman kecuali login wajib masuk dulu
startRouter(document.getElementById('app'), async (path) => {
  const { data } = await supabase.auth.getSession();
  return !data.session && path !== '/login' ? '/login' : null;
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
```

```js
// app/js/pages/login.js — masuk dengan akun anggota (dibuat di Supabase → Authentication)
import { supabase } from '../supabase.js';
import { initStore } from '../store.js';
import { el } from '../ui.js';

export function renderLogin(root) {
  const email = el('input', { id: 'email', type: 'email', autocomplete: 'username', required: true });
  const pass = el('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const msg = el('p', { class: 'error', role: 'alert' });
  const form = el('form', { class: 'card' },
    el('label', { for: 'email' }, 'Email'), email,
    el('label', { for: 'password' }, 'Kata sandi'), pass,
    el('button', { type: 'submit', class: 'btn primary' }, 'Masuk'), msg);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    const { error } = await supabase.auth.signInWithPassword({ email: email.value, password: pass.value });
    if (error) { msg.textContent = 'Email atau kata sandi salah.'; return; }
    await initStore();
    location.hash = '#/dashboard';
  });
  root.append(form);
}
```

### 9.5 Data bersama dan realtime

Semua halaman membaca data dari satu `store`, dan hanya ada satu langganan realtime untuk seluruh aplikasi. Halaman cukup mendaftar ke `onChange` lalu memperbarui tampilannya.

```js
// app/js/store.js — data bersama + satu langganan realtime untuk seluruh aplikasi
import { supabase, DEVICE_ID } from './supabase.js';
import { toast } from './ui.js';

export const store = { device: null, live: [], batch: null, unread: 0 };
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn(store));
const LIVE_MS = 6 * 3600e3;           // 6 jam ≈ 720 baris (API Supabase maksimal 1.000 baris per permintaan)
let channel = null;

async function loadBatch() {
  const { data } = await supabase.from('batches').select('*')
    .eq('device_id', DEVICE_ID).eq('status', 'running').maybeSingle();
  store.batch = data;
}

export async function initStore() {
  const since = new Date(Date.now() - LIVE_MS).toISOString();
  const [dev, live, unread] = await Promise.all([
    supabase.from('devices').select('*').eq('id', DEVICE_ID).single(),
    supabase.from('readings').select('*').eq('device_id', DEVICE_ID).gte('ts', since).order('ts'),
    supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
    loadBatch(),
  ]);
  store.device = dev.data;
  store.live = live.data ?? [];
  store.unread = unread.count ?? 0;
  emit();

  if (channel) return;
  channel = supabase.channel('biocure')
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'readings', filter: `device_id=eq.${DEVICE_ID}` },
      ({ new: r }) => {
        store.live.push(r);
        const cut = Date.now() - LIVE_MS;
        while (store.live.length && Date.parse(store.live[0].ts) < cut) store.live.shift();
        emit();
      })
    .on('postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'devices', filter: `id=eq.${DEVICE_ID}` },
      ({ new: d }) => { store.device = d; emit(); })
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'batches', filter: `device_id=eq.${DEVICE_ID}` },
      async () => { await loadBatch(); emit(); })
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications' },
      ({ new: n }) => { store.unread += 1; emit(); toast(n.title); })
    .subscribe();
}
```

### 9.6 Helper

```js
// app/js/ui.js — helper DOM; teks selalu masuk lewat text node, jadi aman dari XSS
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

export function toast(text) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 4000);
}

// dialog konfirmasi memakai elemen <dialog> bawaan browser
export function confirmDialog(message, okText = 'Ya') {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'card' },
      el('p', {}, message),
      el('form', { method: 'dialog', class: 'row' },
        el('button', { value: 'cancel', class: 'btn' }, 'Batal'),
        el('button', { value: 'ok', class: 'btn primary' }, okText)));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'ok'); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// rows dari rpc('batch_series'); Excel berbahasa Indonesia: buka lewat Data → From Text/CSV
export function downloadCsv(filename, rows) {
  const wib = (ts) => new Date(Date.parse(ts) + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const lines = rows.map((r) => [wib(r.ts), r.t, r.rh, r.w, r.vbat, r.fan_ratio, r.tec_ratio].join(','));
  const csv = ['waktu_wib,suhu_c,rh_persen,berat_kg,baterai_v,kipas_ratio,tec_ratio', ...lines].join('\n');
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
```

```js
// app/js/format.js — angka & waktu gaya Indonesia, zona WIB
const clock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const dayClock = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

export const fmtClock = (ms) => clock.format(ms);            // 15.30
export const fmtDayClock = (ms) => dayClock.format(ms);      // Sel, 17 Nov, 15.30
export const fmtNum = (v, digits = 1) => (v == null || !Number.isFinite(+v) ? '—'
  : (+v).toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const fmtKg = (v) => `${fmtNum(v, 2)} kg`;            // 1,82 kg

export function fmtDuration(hours) {
  if (hours == null || !Number.isFinite(hours)) return '—';
  const m = Math.round(hours * 60), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? `${d} hari ${h} jam` : h ? `${h} jam ${mm} mnt` : `${mm} mnt`;
}
```

```js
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

export function reasonText(code, th = {}) {
  const text = {
    idle: 'Suhu dan RH dalam batas',
    temp_high: `Membuang panas (berhenti di ≤ ${n(th.fan_temp_off)} °C)`,
    rh_high: `Membuang lembap (berhenti di RH ≤ ${n(th.fan_rh_off)}%)`,
    safety: `Pengaman: suhu ≥ ${n(th.t_safe)} °C`,
    temp_low: `Memanaskan (berhenti di ≥ ${n(th.tec_off)} °C)`,
    temp_ok: `Suhu cukup (menyala bila ≤ ${n(th.tec_on)} °C)`,
    no_batch: 'Tidak ada batch berjalan',
    battery_low: `Baterai rendah, dikunci sampai ≥ ${n(th.v_resume)} V`,
    temp_safe: 'Pengaman suhu aktif',
    fan_hot: 'Ditahan: kipas sedang membuang panas',
    manual_on: 'Manual: nyala',
    manual_off: 'Manual: mati',
    estop: 'Mode darurat',
    sensor_error: 'Sensor DHT22 error, mode aman',
  };
  return text[code] ?? code ?? '—';
}
```

### 9.7 Grafik

Grafik memakai sumbu X `linear` berisi milidetik, jadi tidak perlu adapter tanggal. Berat, suhu, dan RH dibuat sebagai tiga grafik terpisah, jangan satu grafik dengan dua sumbu Y.

```js
// app/js/charts.js — grafik garis berbasis waktu dengan Chart.js (window.Chart dari CDN)
import { fmtClock } from './format.js';

const GRID = '#1e293b';
const INK2 = '#94a3b8';
const HOUR = 3600e3;
const WIB = 7 * HOUR;
export const COLORS = { w: '#14b8a6', t: '#e0663a', rh: '#3f8ce8', fan: '#9085e9', tec: '#d55181' };

// tick di jam bulat WIB (tiap 1/2/3/6/12/24 jam, maksimal ±6 tick); tengah malam diberi nama hari
const dayName = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric' });
function wibTicks(min, max) {
  const step = [1, 2, 3, 6, 12, 24].map((h) => h * HOUR).find((s) => (max - min) / s <= 6) ?? 24 * HOUR;
  const ticks = [];
  for (let v = Math.ceil((min + WIB) / step) * step - WIB; v <= max; v += step) ticks.push({ value: v });
  return ticks;
}
const tickLabel = (v) => ((v + WIB) % (24 * HOUR) === 0 ? dayName.format(v) : fmtClock(v));

export function timeChart(canvas, { color, unit, digits = 1 }) {
  return new window.Chart(canvas, {
    type: 'line',
    data: { datasets: [{ data: [], borderColor: color, backgroundColor: color + '1a', fill: true,
      borderWidth: 2, pointRadius: 0, tension: 0.2 }] },
    options: {
      animation: false,
      maintainAspectRatio: false,
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.datasetIndex === 0,
          callbacks: {
            title: (items) => fmtClock(items[0].parsed.x),
            label: (item) => `${item.parsed.y.toLocaleString('id-ID', { maximumFractionDigits: digits })} ${unit}`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear', bounds: 'data', grid: { color: GRID },
          afterBuildTicks: (axis) => { axis.ticks = wibTicks(axis.min, axis.max); },
          ticks: { color: INK2, callback: tickLabel },
        },
        y: { grid: { color: GRID }, ticks: { color: INK2 } },
      },
    },
  });
}

// rows: [{ ts, ... }] dari Supabase; key: 'w' | 't' | 'rh'; target: garis putus-putus (opsional)
export function setSeries(chart, rows, key, target = null) {
  const pts = rows.map((r) => ({ x: Date.parse(r.ts), y: r[key] })).filter((p) => p.y != null);
  chart.data.datasets[0].data = pts;
  chart.data.datasets.length = 1;
  if (target != null && pts.length) {
    chart.data.datasets.push({
      data: [{ x: pts[0].x, y: target }, { x: pts.at(-1).x, y: target }],
      borderColor: INK2, borderDash: [6, 4], borderWidth: 1, pointRadius: 0, fill: false,
    });
  }
  chart.update('none');
}
```

### 9.8 Contoh halaman: Dashboard

Pola yang sama dipakai halaman lain. DOM dibangun sekali, isinya diperbarui setiap `store` berubah, dan halaman mengembalikan fungsi cleanup.

```js
// app/js/pages/dashboard.js — DOM dibangun sekali, isinya diperbarui saat store berubah
import { store, onChange } from '../store.js';
import { el } from '../ui.js';
import { assessBatch } from '../drying.js';
import { fmtKg, fmtNum, fmtDuration } from '../format.js';
import { timeChart, setSeries, COLORS } from '../charts.js';
import { STATUS_LABEL, reasonText } from '../reasons.js';

export function renderDashboard(root) {
  const title = el('p', { class: 'eyebrow' });
  const pill = el('span', { class: 'pill' });
  const weight = el('p', { class: 'hero' });
  const facts = el('p', { class: 'muted' });
  const box = el('div', { class: 'chart-box' }, el('canvas', { 'aria-label': 'Grafik berat 6 jam terakhir' }));
  const climate = el('p', { class: 'muted' });
  const fanRow = el('p', { class: 'muted' });
  const tecRow = el('p', { class: 'muted' });
  root.append(
    el('section', { class: 'card' }, title, pill, weight, facts, box),
    el('section', { class: 'card' }, el('h2', {}, 'Ruang pengering'), climate),
    el('section', { class: 'card' }, el('h2', {}, 'Aktuator'), fanRow, tecRow),
  );
  const chart = timeChart(box.querySelector('canvas'), { color: COLORS.w, unit: 'kg', digits: 2 });

  function update({ batch, live, device }) {
    const th = device?.thresholds ?? {};
    const last = live.at(-1);

    // header
    const espChip = document.getElementById('chip-esp');
    espChip.dataset.online = String(Boolean(device?.online));
    espChip.textContent = device?.online ? 'ESP32 online' : 'ESP32 offline';
    document.getElementById('chip-bat').textContent = last ? `${fmtNum(last.vbat, 2)} V` : '—';
    document.getElementById('chip-notif').textContent = store.unread ? `Notifikasi (${store.unread})` : 'Notifikasi';

    climate.textContent = last ? `Suhu ${fmtNum(last.t)} °C · RH ${fmtNum(last.rh, 0)}%` : 'Belum ada data';
    fanRow.textContent = last ? `Kipas exhaust: ${last.fan ? 'Nyala' : 'Mati'} · ${reasonText(last.fan_why, th)}` : '';
    tecRow.textContent = last ? `Pemanas TEC: ${last.tec ? 'Nyala' : 'Mati'} · ${reasonText(last.tec_why, th)}` : '';

    if (!batch) {
      title.textContent = 'Belum ada batch berjalan';
      pill.hidden = true;
      weight.textContent = last ? fmtKg(last.w) : '—';
      facts.replaceChildren(el('a', { href: '#/batch-baru' }, 'Mulai batch baru'));
      setSeries(chart, live, 'w');
      return;
    }
    const rows = live.filter((r) => r.batch_id === batch.id);
    const a = assessBatch(
      { w0: +batch.w0, wTarget: +batch.w_target, kaAwal: +batch.ka_awal, reachedAt: batch.reached_at },
      rows.map((r) => ({ ...r, ts: Date.parse(r.ts) })), th);
    title.textContent = `Batch #${batch.id} · ${batch.product_name}`;
    pill.hidden = false;
    pill.dataset.status = a.status;
    pill.textContent = STATUS_LABEL[a.status];
    weight.textContent = fmtKg(a.wNow);
    facts.textContent = `Awal ${fmtKg(+batch.w0)} · Target ${fmtKg(+batch.w_target)} · `
      + `Perkiraan kadar air ${fmtNum(a.kaNow, 0)}% → ≤ ${fmtNum(+batch.ka_target, 0)}%`
      + (a.etaH != null ? ` · selesai ±${fmtDuration(a.etaH)} lagi` : '');
    setSeries(chart, rows, 'w', +batch.w_target);
  }

  update(store);
  const off = onChange(update);
  return () => { off(); chart.destroy(); };          // dipanggil router saat pindah halaman
}
```

### 9.9 Contoh operasi data

```js
// Contoh di dalam halaman
import { supabase, DEVICE_ID } from '../supabase.js';

// mulai batch (w_target dihitung otomatis oleh database)
const { data: batch, error } = await supabase.from('batches')
  .insert({ device_id: DEVICE_ID, product_id, product_name, ka_awal, ka_target, w0 })
  .select().single();

// akhiri batch
await supabase.from('batches')
  .update({ status: 'done', ended_at: new Date().toISOString() }).eq('id', batch.id);

// ubah mode / ambang / darurat → config_version naik, ESP32 menerapkan ≤ 30 detik
await supabase.from('devices').update({ fan_mode: 'on' }).eq('id', DEVICE_ID);
await supabase.from('devices').update({ estop: true }).eq('id', DEVICE_ID);

// perintah tare; tunggu acked_at (realtime tabel commands atau cek ulang tiap beberapa detik)
const { data: cmd } = await supabase.from('commands')
  .insert({ device_id: DEVICE_ID, type: 'tare' }).select().single();

// produk (CRUD)
await supabase.from('products').insert({ name: 'Ikan Asin Kembung', ka_awal: 74, ka_target: 40 });
await supabase.from('products').update({ ka_awal: 72.5 }).eq('id', 5);
await supabase.from('products').delete().eq('id', 5);

// grafik riwayat: rata-rata 5 menit (batch 2 hari ≈ 576 titik, di bawah batas 1.000 baris)
const { data: series } = await supabase.rpc('batch_series', { p_batch: batch.id, p_bucket: '5 minutes' });

// tandai semua notifikasi dibaca
await supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
```

### 9.10 PWA

`app/manifest.json`:

```json
{
  "name": "BIO-CURE Monitor",
  "short_name": "BIO-CURE",
  "lang": "id",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "theme_color": "#0b1220",
  "background_color": "#0b1220",
  "icons": [
    { "src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

```js
// app/sw.js — simpan file aplikasi di cache supaya cepat & tetap terbuka saat sinyal lemah
const CACHE = 'biocure-v1';                 // naikkan (v2, v3, …) setiap kali file aplikasi diubah
const ASSETS = [
  './', './index.html', './manifest.json', './css/style.css',
  './js/config.js', './js/supabase.js', './js/main.js', './js/router.js', './js/store.js',
  './js/drying.js', './js/reasons.js', './js/format.js', './js/ui.js', './js/charts.js',
  './js/pages/login.js', './js/pages/dashboard.js', './js/pages/batch-baru.js', './js/pages/riwayat.js',
  './js/pages/batch-detail.js', './js/pages/perangkat.js', './js/pages/notifikasi.js',
  './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const isApp = url.origin === self.location.origin || url.origin === 'https://cdn.jsdelivr.net';
  if (e.request.method !== 'GET' || !isApp) return;        // data Supabase selalu lewat jaringan
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    })),
  );
});
```

Daftar `ASSETS` harus sesuai dengan file yang benar-benar ada. Satu file saja hilang membuat service worker gagal terpasang.

### 9.11 Halaman

Navigasi bawah: **Dashboard · Batch Baru · Riwayat · Perangkat**. Chip di header membuka **Notifikasi**. Semua halaman wajib login (Supabase Auth, email + password).

**Dashboard** (contoh kode di 9.8)

- **Header:** chip ESP32 (Online/Offline dari `devices.online`), chip baterai (V dan %), dan chip notifikasi dengan jumlah yang belum dibaca.
- **Kartu batch aktif:**
  - Nama produk, nomor batch, dan status (ikon + label, tabel 6.3).
  - Lama berjalan dan perkiraan selesai (jam dan sisa waktu).
  - Berat sekarang sebagai angka besar.
  - Bar progres dari berat awal ke target, dengan keterangan "Awal 3,00 kg · Target 1,25 kg".
  - "Perkiraan kadar air 58% → ≤ 40%".
- **Grafik mini:** berat 6 jam terakhir, dengan garis target putus-putus.
- **Ubin:**
  - Suhu ruang dan RH ruang, masing-masing dengan grafik kecil 2 jam.
  - Baterai (V dan perkiraan %). Untuk aki 12 V tanpa beban: 12,7 V ≈ penuh, 12,1 V ≈ setengah. Nilai ≥ 13,0 V berarti sedang diisi panel. Sesuaikan bila memakai baterai Li-ion 3S (12,6 V penuh).
  - Data terakhir ("12 dtk lalu"), dihitung dari `devices.last_seen`.
- **Aktuator:** baris Kipas exhaust dan Pemanas TEC. Masing-masing menampilkan status Nyala/Mati, mode (Auto/Manual), dan teks alasan (`reasons.js`).
- **Tombol "Akhiri batch":** `confirmDialog` dengan pilihan *Selesai* atau *Batalkan batch*.
- **Tanpa batch:** tautan "Mulai batch baru". Data ruang dan aktuator tetap tampil.
- **Banner:** "ESP32 offline sejak 15.20" dan "Mode darurat aktif".
- **Tidak ada tombol Tare di Dashboard.** Tare saat batch berjalan membuat berat ikan menjadi nol.

**Batch Baru** (wizard 4 langkah dalam satu halaman, langkah aktif ditampilkan bergantian)

1. **Produk:** daftar kartu jenis ikan (nama, KA awal, KA target), tombol tambah/ubah/hapus, dan catatan "KA awal masih perkiraan" bila belum diukur.
2. **Tare:**
   - Tampilkan instruksi "Kosongkan rak, lalu tekan Tare" dan pembacaan rak secara live dari `store.live`.
   - Tombol Tare membuat baris `commands`, lalu aplikasi menunggu `acked_at` dan menampilkan "Rak siap (0,000 kg)".
3. **Timbang:**
   - Pengguna memasukkan ikan, lalu berat tampil secara live dengan indikator **Stabil** (selisih maks–min 4 data terakhir ≤ 10 g, ±2 menit).
   - Tombol "Pakai berat ini" memakai median 4 data terakhir. Tombol hanya aktif bila stabil dan ≥ 0,05 kg.
4. **Target:**
   - KA awal dan KA target bisa diubah untuk batch ini.
   - Tampilkan berat target beserta rumusnya ("3,00 × (1 − 0,75) ÷ (1 − 0,40) = 1,25 kg"), persentase penyusutan, dan catatan SNI 8273:2016.
   - Kolom catatan, lalu tombol **Mulai pengeringan**.

Jika masih ada batch berjalan, tampilkan pemberitahuan dan tautan ke Dashboard. Database juga menolaknya lewat indeks `batches_one_running`.

**Riwayat**

- **Daftar batch:** produk, nomor, status (Berjalan/Selesai/Dibatalkan), waktu mulai, durasi, berat awal → akhir, KA akhir, dan tanda target tercapai. Tiap baris menautkan ke `#/riwayat/<id>`.
- **Detail batch:**
  - Ringkasan: durasi, penyusutan, KA akhir, suhu maksimum, serta lama kipas dan TEC menyala (dari `fan_ratio` dan `tec_ratio`).
  - Tiga grafik `timeChart` terpisah berbagi rentang waktu: berat (dengan garis target), suhu, dan RH. Datanya dari `rpc('batch_series')`.
  - Strip status kipas dan TEC di bawah grafik.
  - Tampilan **Tabel** (`<table>`), sebagai pengganti tooltip yang juga bisa dibaca tanpa hover.
  - Tombol **Unduh CSV** (`downloadCsv`).
  - Ubah catatan, serta hapus batch (tidak bisa untuk batch yang masih berjalan).
- **Warna seri yang sama di semua grafik** (`COLORS`): berat teal, suhu oranye, RH biru, kipas ungu, TEC magenta.

**Perangkat**

- **Status ESP32:**
  - Online/Offline, terakhir terlihat, IP, RSSI (dengan label kualitas), firmware, dan uptime.
  - Konfigurasi "Tersinkron" bila `applied_config = config_version`, atau "Menunggu ESP32…" bila belum.
- **Kontrol:** tiga tombol radio Auto / Nyala / Mati untuk kipas exhaust dan TEC. Beri catatan bahwa mode manual tetap dibatasi pengaman suhu dan baterai.
- **Ambang batas:** form 10 `<input type="number">` (tabel 5.1) dengan validasi urutan. Tombol simpan memperbarui `devices.thresholds`.
- **Sensor:**
  - Tombol Tare, dinonaktifkan selama batch berjalan dengan penjelasannya.
  - Tombol Kalibrasi skala: dialog berat acuan (gram) yang mengirim `commands` bertipe `calibrate`.
- **Darurat:** tombol "Matikan semua aktuator" (`estop = true`) dan "Pulihkan" (`estop = false`). Keduanya memakai `confirmDialog`.

**Notifikasi**

- Daftar terbaru dengan ikon per jenis. Notifikasi belum dibaca ditandai.
- Tombol "Tandai semua dibaca" mengisi `read_at`.
- Notifikasi baru lewat realtime muncul sebagai toast (sudah ditangani `store.js`).

### 9.12 Tampilan

- **Warna:** token di `style.css` mengikuti mockup kelompok, yaitu navy gelap dengan aksen teal. Status memakai warna hijau, kuning, oranye, dan merah, selalu bersama label teks.
- **Huruf:** satu font sans untuk semua teks, termasuk angka besar.
- **Format:** angka dan waktu gaya Indonesia lewat `format.js` (1,82 kg; 15.30 WIB).
- **Tema terang:** alat dipakai di bawah matahari, dan layar gelap sulit dibaca di bawah terik. Pertimbangkan tema terang sebagai pilihan dengan mengganti nilai token di `:root`.
- **Keamanan teks:** teks dari database, seperti nama produk dan catatan, selalu dimasukkan lewat `el()` atau `textContent`. Jangan memakai `innerHTML`, supaya aman dari XSS.

### 9.13 Kriteria selesai

- [ ] Data baru muncul di Dashboard ≤ 5 detik setelah ESP32 mengirim.
- [ ] Perubahan mode atau ambang diterapkan ESP32 ≤ 30 detik dan aplikasi menampilkan "Tersinkron".
- [ ] Berat target sesuai rumus (uji: 3,00 kg, KA 75% → 40% = 1,25 kg).
- [ ] Batch tidak bisa dimulai bila berat < 0,05 kg atau belum stabil.
- [ ] Tare tidak bisa dilakukan selama batch berjalan.
- [ ] Notifikasi target masuk ke Telegram walau aplikasi ditutup.
- [ ] WiFi diputus 10 menit, lalu disambung lagi: grafik tetap tanpa celah dan tanpa data dobel.
- [ ] Mode darurat mematikan kipas dan TEC ≤ 30 detik.
- [ ] Grafik riwayat batch 2 hari tampil < 2 detik di HP.
- [ ] Aplikasi bisa di-install dari browser HP ("Tambahkan ke layar utama").
- [ ] Pindah halaman berulang kali tidak menumpuk langganan atau grafik (cleanup berjalan).

---

## 10. Simulator perangkat

Aplikasi bisa dikembangkan sebelum alat selesai dirakit. Skrip ini berperilaku seperti ESP32:
- mengirim telemetri ke `ingest` dengan siang/malam yang dipercepat,
- menjalankan logika kontrol yang sama,
- merespons perintah tare.

Setelah tare, skrip otomatis "memasukkan" 3 kg ikan. Ikan "diangkat" saat batch diakhiri di aplikasi.

```js
// tools/simulate-device.mjs — ESP32 tiruan untuk mengembangkan aplikasi (Node 18+)
// SUPABASE_URL=... SUPABASE_KEY=... DEVICE_KEY=... node tools/simulate-device.mjs
const env = process.env;
const URL_INGEST = `${env.SUPABASE_URL}/rest/v1/rpc/ingest`;
const DEVICE_ID = env.DEVICE_ID ?? 'biocure-01';
const SPEED = Number(env.SPEED ?? 60);      // 60 → 1 detik nyata = 1 menit simulasi
const SEND_EVERY_S = 5;                     // jeda kirim (detik nyata)

const th0 = { tec_on: 35, tec_off: 40, fan_temp_on: 55, fan_temp_off: 50, fan_rh_on: 65,
  fan_rh_off: 55, fan_rh_min_temp: 35, t_safe: 65, v_cut: 11.9, v_resume: 12.3 };
let cfg = { version: 0, fan_mode: 'auto', tec_mode: 'auto', estop: false, batch_active: false, thresholds: th0 };
let simT = Date.now(), T = 30, soc = 0.8, fish = null, wasActive = false, acks = [];
const s = { hot: false, humid: false, heat: false, batLock: false, fan: false, tec: false, fanWhy: 'idle', tecWhy: 'no_batch' };

const es = (t) => 0.6108 * Math.exp((17.27 * t) / (t + 237.3));          // kPa
function weather(ms) {
  const h = (ms / 3.6e6 + 7) % 24;                                       // jam WIB
  const sun = Math.max(0, Math.sin((Math.PI * (h - 6.75)) / 12));
  const warm = 0.5 * (1 + Math.cos((2 * Math.PI * (h - 14.5)) / 24));
  return { G: 900 * sun, tAmb: 25 + 7 * warm, rhAmb: 92 - 30 * warm };
}

function control(t, rh, v, th) {                                         // sama dengan firmware/control.h
  if (t >= th.fan_temp_on) s.hot = true; else if (t <= th.fan_temp_off) s.hot = false;
  if (rh >= th.fan_rh_on && t >= th.fan_rh_min_temp) s.humid = true;
  else if (rh <= th.fan_rh_off || t < th.fan_rh_min_temp) s.humid = false;
  if (t <= th.tec_on) s.heat = true; else if (t >= th.tec_off) s.heat = false;
  if (!s.batLock && v < th.v_cut) s.batLock = true; else if (s.batLock && v >= th.v_resume) s.batLock = false;
  const safe = t >= th.t_safe, fm = cfg.fan_mode, tm = cfg.tec_mode;
  [s.fan, s.fanWhy] = cfg.estop ? [false, 'estop'] : safe ? [true, 'safety'] : fm === 'on' ? [true, 'manual_on']
    : fm === 'off' ? [false, 'manual_off'] : s.hot ? [true, 'temp_high'] : s.humid ? [true, 'rh_high'] : [false, 'idle'];
  [s.tec, s.tecWhy] = cfg.estop ? [false, 'estop'] : safe ? [false, 'temp_safe'] : s.batLock ? [false, 'battery_low']
    : tm === 'off' ? [false, 'manual_off'] : tm === 'on' ? [true, 'manual_on'] : !cfg.batch_active ? [false, 'no_batch']
    : s.hot ? [false, 'fan_hot'] : s.heat ? [true, 'temp_low'] : [false, 'temp_ok'];
}

function physics(dtS) {                                                  // satu langkah ≤ 30 detik simulasi
  const { G, tAmb, rhAmb } = weather(simT), dtH = dtS / 3600;
  const teq = tAmb + (0.029 * G + (s.tec ? 15 : 0)) / (s.fan ? 1.65 : 1);
  T += (teq - T) * (1 - Math.exp(-dtH / 0.25));
  const e = (rhAmb / 100) * es(tAmb) + (fish ? 1.2 : 0) / (s.fan ? 4 : 1);
  const rh = Math.min(99, (100 * e) / es(T));
  if (fish) {
    const r = rh / 100, Xe = 0.06 + 0.15 * r * r + 4.5 * Math.max(0, r - 0.72) ** 1.3;
    const k = 0.065 * Math.exp(0.055 * (T - 45)) * (s.fan ? 1.3 : 1) * (fish.X < Xe ? 0.5 : 1);
    fish.X -= k * (fish.X - Xe) * dtH;
  }
  const load = 1.2 + (s.fan ? 1.8 : 0) + (s.tec ? 60 : 0);              // W
  soc = Math.min(1, Math.max(0, soc + ((20 * (G / 1000) * 0.75 - load) * dtH) / 84));
  simT += dtS * 1000;
  return rh;
}

async function tick() {
  const simS = SEND_EVERY_S * SPEED, steps = Math.max(1, Math.ceil(simS / 30));
  let rh = 0;
  for (let i = 0; i < steps; i++) rh = physics(simS / steps);
  if (cfg.batch_active) wasActive = true;
  else if (wasActive) { fish = null; wasActive = false; }                // batch diakhiri → ikan diangkat
  const v = 11.75 + 0.95 * soc - (s.tec ? 0.15 : 0);
  control(T, rh, v, cfg.thresholds ?? th0);
  const w = fish ? fish.dry * (1 + fish.X) : 0;
  const reading = { ts: Math.floor(Date.now() / 1000), t: +T.toFixed(1), rh: +rh.toFixed(1),
    w: +(w + (Math.random() - 0.5) * 0.004).toFixed(3), v: +v.toFixed(2), fan: +s.fan, tec: +s.tec,
    fan_why: s.fanWhy, tec_why: s.tecWhy, cfg: cfg.version };
  try {
    const res = await fetch(URL_INGEST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}` },
      body: JSON.stringify({ p_device_id: DEVICE_ID, p_device_key: env.DEVICE_KEY, p_readings: [reading],
        p_acks: acks, p_meta: { ip: '10.0.0.99', rssi: -60, fw: 'sim-0.1', uptime: Math.round(process.uptime()) } }),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const body = await res.json();
    cfg = body.config; acks = [];
    for (const c of body.commands) {
      if (c.type === 'tare') {
        if (cfg.batch_active) { acks.push({ id: c.id, result: 'busy' }); continue; }
        fish = null;
        setTimeout(() => { fish = { dry: 3 * 0.25, X: 3 }; }, 15000);     // 15 dtk kemudian: 3 kg ikan, KA 75%
      }
      acks.push({ id: c.id, result: 'ok' });
    }
    console.log('jam simulasi', new Date(simT + 7 * 3.6e6).toISOString().slice(11, 16), 'WIB', reading);
  } catch (err) {
    console.error('gagal kirim:', err.message);
  }
}

setInterval(tick, SEND_EVERY_S * 1000);
tick();
```

---

## 11. Menjalankan proyek

1. **Backend:** ikuti bagian 8.1.
2. **Aplikasi:**
   - Isi `app/js/config.js` dengan URL Supabase, publishable key, dan `DEVICE_ID`.
   - Jalankan server lokal dari folder `app/`. ES module tidak bisa dibuka langsung dari `file://`.
     ```bash
     cd app
     python -m http.server 5500     # atau ekstensi VS Code "Live Server"
     ```
   - Buka `http://localhost:5500`, lalu login dengan akun anggota.
3. **Data uji tanpa alat:**
   ```bash
   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_KEY=<publishable key> \
   DEVICE_KEY=<device_key dari seed> node tools/simulate-device.mjs
   ```
4. **Firmware:**
   - Buka folder `firmware/` di Arduino IDE (board **ESP32 Dev Module**) atau PlatformIO, lalu pasang library di bagian 5.4.
   - Salin `config.example.h` menjadi `config.h`, lalu isi `WIFI_SSID`, `WIFI_PASS`, `SUPABASE_URL`, `SUPABASE_KEY`, `DEVICE_ID`, dan `DEVICE_KEY`.
   - Upload ke ESP32. Hentikan simulator dulu, karena keduanya memakai `DEVICE_ID` yang sama.
5. **Deploy aplikasi:** unggah isi folder `app/` apa adanya, tanpa build, ke Netlify (drag & drop), Vercel, atau GitHub Pages. Semua path di aplikasi relatif (`./`), jadi tetap jalan di subfolder GitHub Pages. PWA butuh HTTPS, dan ketiga layanan itu sudah menyediakannya.

> `config.h` berisi password WiFi dan kunci perangkat, jadi masukkan ke `.gitignore`. `config.js` hanya berisi publishable key yang memang aman dipakai di browser karena data dijaga RLS. Jangan pernah memasukkan secret key atau service_role key ke aplikasi.

---

## 12. Kalibrasi dan pengujian

**Load cell**

1. **Kalibrasi skala:** dilakukan sekali, dan diulang bila load cell dipindah.
   - Kosongkan rak, lalu tekan **Tare** di halaman Perangkat.
   - Letakkan beban acuan, misalnya 1.000 g, lalu tekan **Kalibrasi skala**.
2. **Tare:** dilakukan di awal setiap batch, saat rak masih kosong (langkah 2 wizard).
3. **Uji drift:** biarkan rak kosong di dalam kotak selama satu siang dan catat pergeseran berat terhadap suhu. Jika > 20 g, pertimbangkan koreksi suhu sederhana di firmware.

**Kadar air awal per jenis ikan (metode oven)**

1. Ambil sampel ikan yang sudah digarami, lalu timbang (berat basah).
2. Keringkan di oven laboratorium sampai beratnya tidak berubah lagi, lalu timbang (berat kering).
3. KA awal = (berat basah − berat kering) ÷ berat basah × 100%.
4. Simpan hasilnya di data produk. Ulangi 3 sampel dan pakai rata-ratanya.

**Uji sistem**

| Uji | Cara | Lulus bila |
|---|---|---|
| Efek rumah kaca | DHT22 di dalam vs di luar kotak, 30 menit di bawah matahari (sudah dilakukan: 60,8 °C vs 45,9 °C) | Suhu dalam > luar |
| Histeresis kipas | Ubah `fan_rh_on` mendekati RH saat ini | Kipas tidak nyala-mati berulang dalam < 1 menit |
| Pengaman baterai | Turunkan `v_cut` / `v_resume` mendekati tegangan baterai | TEC terkunci, `tec_why = battery_low`, notifikasi masuk |
| WiFi putus | Matikan router 10 menit | Notifikasi offline lalu online; tidak ada celah di grafik |
| Batch penuh | Keringkan ikan sampai notifikasi target | Kadar air hasil uji oven ≤ target |
| Pembanding | Satu batch di BIO-CURE vs penjemuran terbuka dengan ikan yang sama | Bandingkan durasi, KA akhir, dan kebersihan |

---

## 13. Struktur repositori

```
bio-cure/
├── README.md
├── firmware/
│   ├── firmware.ino          # setup(), loop(), timer 5 dtk & 30 dtk
│   ├── config.example.h      # WiFi, Supabase, DEVICE_ID, DEVICE_KEY, pin
│   ├── control.h             # bagian 5.3
│   ├── sensors.cpp/.h        # DHT22, HX711, ADC baterai
│   ├── ingest.cpp/.h         # bagian 5.4 + buffer LittleFS
│   └── display.cpp/.h        # OLED
├── supabase/
│   ├── schema.sql            # bagian 8.2
│   └── seed.sql              # bagian 8.3
├── app/                      # aplikasi web murni: index.html, css/, js/, manifest.json, sw.js (bagian 9)
├── tools/
│   └── simulate-device.mjs   # bagian 10
└── docs/                     # laporan, skematik, foto pengujian
```

---

## 14. Rencana pengembangan

| Fase | Isi | Hasil |
|---|---|---|
| 1 | Backend Supabase + simulator perangkat | Data mengalir tanpa alat |
| 2 | Aplikasi: Dashboard, Batch Baru, Perangkat | Bisa mengatur dan memantau batch dari HP |
| 3 | Firmware ESP32 (kontrol, buffer, OLED) | Alat sungguhan menggantikan simulator |
| 4 | Riwayat, CSV, Telegram, PWA | Siap dipresentasikan |
| 5 | Kalibrasi KA awal dan ambang dari uji lapangan | Angka default diganti hasil pengukuran |

Ide lanjutan:
- DHT22 kedua di luar kotak, supaya kipas mengatur berdasarkan selisih RH dalam–luar seperti pada literatur ventilasi responsif-kelembapan.
- Load cell per rak.
- Sensor tegangan panel untuk menampilkan status pengisian.

---

## 15. Referensi

1. Badan Standardisasi Nasional. **SNI 8273:2016 Ikan asin kering**: kadar air maksimal 40%, kadar garam 12–20%.
2. Badan Standardisasi Nasional. **SNI 3461:2013 Teri nasi asin setengah kering**: kadar air maksimal 60%.
3. K. Komanee dkk., "Experimental investigation of IoT-based humidity-responsive ventilation for enhanced solar dryer performance," *JP Journal of Heat and Mass Transfer*, vol. 39, no. 2, 2026.
4. E. K. Pramono dkk., "Performance tests of loadcell as real-time moisture content sensor: case study Moringa oleifera leaves drying," *IOP Conf. Ser.: Earth Environ. Sci.*, vol. 1024, 2022.
5. Dokumentasi Supabase: [API keys](https://supabase.com/docs/guides/getting-started/api-keys), [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net), [Realtime](https://supabase.com/docs/guides/realtime), [pause proyek gratis](https://supabase.com/docs/guides/platform/free-project-pausing).
6. Dokumentasi Telegram Bot API: <https://core.telegram.org/bots/api>.

---

## Tim

Kelompok 8: Nabil Muhammad Tsadzali, Ahmad Zaky Insaf, Mohammad Yasser Masri, Aldreiva Prasetya.
