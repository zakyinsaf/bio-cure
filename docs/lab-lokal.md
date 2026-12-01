# Lab lokal BIO-CURE

Tahap ini membuat web baru dan perangkat tiruan yang berjalan di satu komputer. Tujuannya agar tampilan, alur kontrol kipas/TEC, konfirmasi ack, dan pengaturan bisa dinilai sebelum ESP32 asli dan Supabase tersedia.

Aplikasi ThingsBoard lama di `app/` tidak diubah dan tetap bisa dipakai.

## Menjalankan

Prasyarat: Node.js 20 atau lebih baru.

```bash
npm install
npm run lab
```

Buka <http://localhost:5600>.

Perintah lain:

```bash
npm run lab:reset   # hapus state simulator, mulai dari rak kosong
npm run serve:web   # hanya file web (tanpa broker/simulator)
```

Port bawaan:

- `5600` — web + MQTT-over-WebSocket (`/mqtt`)
- `1883` — broker MQTT TCP untuk simulator atau ESP32 asli

Jika port bentrok:

```bash
PORT=5601 MQTT_PORT=1884 npm run lab
```

Web memakai origin yang sama, jadi `MQTT_URL` tidak perlu diubah saat port web diganti.

## Yang berjalan

1. **Broker MQTT** (`aedes`) di `tools/local-lab.mjs`.
2. **ESP32 tiruan** di `tools/lab/simulator.mjs` dengan model perilaku di `tools/lab/device-model.mjs`.
3. **Web** di `web/` — modul ES tanpa build step.

State simulator disimpan di `.local/device.json` (tidak masuk git). Hapus dengan `npm run lab:reset`.

## Alur yang bisa diuji

### Kontrol cepat kipas/TEC

1. Buka **Beranda** atau **Kontrol**.
2. Tekan **Nyala**, **Mati**, atau **Auto** pada kartu Kipas/TEC.
3. Tombol masuk keadaan menunggu balasan.
4. Setelah alat membalas, status besar berubah dan muncul `Dikonfirmasi alat · <latensi>`.

Status besar selalu berasal dari topik `state` alat, bukan dari klik pengguna. Jika alat tidak menjawab dalam ±3 detik, status tidak berubah dan muncul pesan timeout.

### Pengaturan

1. Buka **Pengaturan**.
2. Ubah ambang batas kipas/TEC atau jam malam.
3. Tekan **Terapkan ke alat**.
4. Panel menunggu ack `setConfig`; setelah diterapkan, versi konfigurasi bertambah.

**Muat dari alat** meminta `getStatus` dan mengisi form dari konfigurasi yang benar-benar ada di alat.

### Panel lab

Di halaman **Kontrol**:

- **Sensor suhu** — mensimulasikan sensor error. Kipas dipaksa nyala, TEC dikunci.
- **Jaringan alat** — memutus/menyambungkan simulator. Perintah dari web akan gagal/timeout saat offline.
- **Mode malam** — membalik siang/malam untuk menguji pembatasan TEC.
- **Isi rak 3 kg** — membuat batch contoh (KA 75% → 40%).
- **Naikkan/Turunkan suhu** — mengubah suhu simulasi untuk memicu kipas atau pengaman TEC.

### Riwayat

Halaman **Riwayat** menampilkan sesi live (jika ada batch) dan tiga batch contoh. Batch contoh diberi label **Data contoh** dan tidak dipakai untuk keputusan nyata.

## Struktur file

```
web/
  index.html
  css/app.css
  fonts/                 # Outfit + JetBrains Mono (lokal)
  icons/favicon.svg
  vendor/mqtt.min.js     # klien MQTT browser
  js/
    main.js              # shell, router hash, status koneksi
    config.js            # deviceId + URL broker
    transport.js         # MQTT-over-WebSocket + antrean ack/timeout
    store.js             # state live, riwayat, notifikasi
    commands.js          # pembungkus perintah + pesan error
    components.js        # kartu aktuator, batch, metrik
    chart.js             # grafik SVG
    drying.js            # kadar air, target, ETA
    notifications.js     # laci notifikasi
    theme.js             # gelap/terang/sistem
    pages/               # beranda, kontrol, riwayat, pengaturan
tools/
  local-lab.mjs          # broker + web + simulator
  lab/simulator.mjs      # ESP32 tiruan
  lab/device-model.mjs   # fisika & logika kontrol
docs/
  kontrak-mqtt.md        # topik, payload, aturan keselamatan
```

## Batasan tahap ini

- Belum memakai Supabase. Batch dan riwayat masih di memori browser/simulator.
- Belum PWA/offline. Service worker dan manifest menyusul setelah alur alat stabil.
- Panel lab tidak boleh dipakai di firmware produksi; perintah `sim` hanya untuk pengujian.
- WiFi ESP32 asli tetap disetel lewat hotspot `BIO-CURE-Setup` (`http://192.168.4.1`, sandi `biocure-setup`), bukan dari web.

## Langkah berikutnya

1. Review tampilan dan alur ack di lab.
2. Ganti transport ke broker produksi (MQTT-over-WebSocket dengan autentikasi).
3. Sambungkan batch, riwayat, dan notifikasi ke Supabase.
4. Tambahkan PWA (manifest + service worker) setelah alur alat disetujui.
5. Uji dengan ESP32 asli dan firmware yang memakai kontrak `docs/kontrak-mqtt.md`.
