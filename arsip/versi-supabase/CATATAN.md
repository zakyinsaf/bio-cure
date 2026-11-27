# Arsip: versi Supabase

Versi pertama aplikasi BIO-CURE memakai Supabase (database, login, realtime) sesuai README.
Proyek sekarang memakai ThingsBoard, sama seperti kode ESP32 kelompok, jadi file di folder ini tidak dipakai lagi.
File disimpan untuk referensi laporan:

- `supabase/`: skema database, data awal, migrasi antrean batch
- `firmware/`: firmware ESP32 yang mengirim data ke Supabase (fungsi `ingest`)
- `tools/simulate-device.mjs`: ESP32 tiruan untuk Supabase
