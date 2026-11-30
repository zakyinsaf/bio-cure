// secrets.example.h — SALIN menjadi secrets.h (satu folder dengan BIO-CURE-2.ino), lalu isi.
// secrets.h berisi password WiFi & access token perangkat: jangan di-commit / dibagikan
// (sudah masuk .gitignore).
#pragma once

#define WIFI_SSID      "nama-wifi"
#define WIFI_PASSWORD  "password-wifi"

// ThingsBoard → Entities → Devices → BIO-CURE-ESP32 → Copy access token
#define TB_TOKEN       "access-token-perangkat"
