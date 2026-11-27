// firmware/firmware.ino — BIO-CURE: kontrol kipas exhaust & TEC, telemetri ke Supabase
// Board: ESP32 Dev Module. Salin config.example.h → config.h dan isi dulu.
#include "config.h"
#include "state.h"
#include "control.h"
#include "sensors.h"
#include "ingest.h"
#include "display.h"
#include <WiFi.h>
#include <time.h>

DeviceConfig cfg;
CtrlState ctrl;
Reading last;

static uint32_t lastRead = 0, lastSend = 0;

static void writeOutputs() {
  digitalWrite(PIN_FAN, ctrl.fan ? HIGH : LOW);
  digitalWrite(PIN_TEC, ctrl.tec ? HIGH : LOW);
}

void setup() {
  // aktuator mati dulu sebelum apa pun
  pinMode(PIN_FAN, OUTPUT);
  pinMode(PIN_TEC, OUTPUT);
  digitalWrite(PIN_FAN, LOW);
  digitalWrite(PIN_TEC, LOW);

  Serial.begin(115200);
  displayBegin();
  sensorsBegin();
  ingestBegin();                      // memuat mode & ambang terakhir dari NVS

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);   // tidak menunggu: kontrol tetap jalan walau WiFi belum tersambung
  configTime(7 * 3600, 0, "pool.ntp.org", "time.google.com");

  Serial.printf("BIO-CURE %s siap, konfigurasi v%d, buffer %d baris\n", DEVICE_ID, cfg.version, bufferedCount());
}

void loop() {
  const uint32_t now = millis();

  if (now - lastRead >= READ_EVERY_MS || lastRead == 0) {
    lastRead = now;
    sensorsRead(last);
    last.ts = nowEpoch();
    control(ctrl, last.t, last.rh, last.v, cfg.th, cfg.fanMode, cfg.tecMode, cfg.estop, cfg.batchActive);
    writeOutputs();
    displayUpdate(last, ctrl, cfg, WiFi.status() == WL_CONNECTED, last.ts != 0, bufferedCount());
  }

  if (now - lastSend >= SEND_EVERY_MS) {
    lastSend = now;
    ingestTick(last, ctrl);
    // konfigurasi baru (mis. mode darurat) langsung diterapkan, tidak menunggu 5 detik
    control(ctrl, last.t, last.rh, last.v, cfg.th, cfg.fanMode, cfg.tecMode, cfg.estop, cfg.batchActive);
    writeOutputs();
  }

  // WiFi putus lama → paksa sambung ulang tiap 60 detik
  static uint32_t lastWifiTry = 0;
  if (WiFi.status() != WL_CONNECTED && now - lastWifiTry > 60000) {
    lastWifiTry = now;
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
  delay(10);
}
