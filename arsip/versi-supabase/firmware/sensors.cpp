// firmware/sensors.cpp — DHT22, HX711 + load cell, ADC baterai
#include "sensors.h"
#include "config.h"
#include <DHT.h>
#include <HX711.h>
#include <Preferences.h>

static DHT dht(PIN_DHT, DHT22);
static HX711 scale;
static Preferences prefs;

void sensorsBegin() {
  dht.begin();
  scale.begin(PIN_HX_DT, PIN_HX_SCK);
  prefs.begin("hx", false);
  scale.set_offset(prefs.getLong("offset", 0));
  scale.set_scale(prefs.getFloat("scale", 1.0f));   // 1.0 = belum dikalibrasi
  analogSetPinAttenuation(PIN_VBAT, ADC_11db);      // rentang ±0–3,1 V
}

static float readBattery() {
  uint32_t mv = 0;
  for (int i = 0; i < 16; i++) mv += analogReadMilliVolts(PIN_VBAT);
  return (mv / 16.0f) / 1000.0f * VBAT_RATIO;
}

void sensorsRead(Reading& r) {
  r.t = dht.readTemperature();
  r.rh = dht.readHumidity();
  if (scale.wait_ready_timeout(500)) {
    r.w = roundf(scale.get_units(10) * 1000.0f) / 1000.0f;   // kg, 3 desimal
  } else {
    r.w = NAN;
  }
  r.v = readBattery();
}

bool sensorsTare() {
  if (!scale.wait_ready_timeout(1000)) return false;
  scale.tare(20);
  prefs.putLong("offset", scale.get_offset());
  return true;
}

bool sensorsCalibrate(float knownGram) {
  if (knownGram <= 0 || !scale.wait_ready_timeout(1000)) return false;
  const float raw = scale.get_value(20);             // sudah dikurangi offset tare
  if (fabsf(raw) < 1) return false;                  // tidak ada beban
  scale.set_scale(raw / (knownGram / 1000.0f));      // satuan keluaran: kg
  prefs.putFloat("scale", scale.get_scale());
  return true;
}
