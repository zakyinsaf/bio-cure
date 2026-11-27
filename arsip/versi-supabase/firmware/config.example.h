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
