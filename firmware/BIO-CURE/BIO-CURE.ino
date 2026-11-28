/*
====================================================
              BIO-CURE ESP32 V2.1
====================================================
Inkubator pengering ikan asin pintar → ThingsBoard Cloud (MQTT)

Perangkat keras (sama dengan kode kelompok V2.0):
  DHT22                GPIO 18
  OLED SSD1306 (I2C)   SDA GPIO 21, SCL GPIO 22
  HX711 + load cell    DT GPIO 32, SCK GPIO 33
  Relay kipas          GPIO 23 (aktif HIGH)
  MOSFET PWM TEC       GPIO 26 (TEC1-12706)

Disesuaikan dengan aplikasi BIO-CURE (V2.0 → V2.1):
  1. Berat dikirim dalam kg (telemetri "weight"), sesuai aplikasi. Faktor kalibrasi V2.0
     (204,45 per gram) dipakai sebagai nilai awal; kalibrasi ulang bisa dari aplikasi.
  2. Tare TIDAK lagi otomatis setiap ESP menyala (dulu: berat ikan jadi nol bila ESP restart
     di tengah pengeringan). Tare hanya saat pertama kali dipakai atau dari aplikasi (RPC).
  3. RPC dari aplikasi: tare, calibrate, reboot, getStatus.
  4. Aplikasi memberi tahu batch yang berjalan (batchActive, batchId, targetWeight):
     tare ditolak saat batch berjalan, target kering dideteksi (telemetri targetReached).
  5. "tecNightOnly" kini benar-benar berarti TEC hanya boleh menyala pada jam malam
     (dulu malah menyalakan TEC di malam hari walau ruang sudah hangat).
  6. TEC otomatis hanya menyala saat ada batch berjalan, dan mati saat kipas membuang panas.
  7. Kipas: sensor error → kipas nyala (mode aman), buang panas (tempOn/tempOff), batas aman tempSafe.
  8. Kontrol tetap jalan saat WiFi/MQTT putus; pengaturan terakhir disimpan di NVS.
  9. Data disimpan sementara (RAM, maks. 1 jam) saat offline, lalu dikirim dengan waktu aslinya.
 10. Password WiFi & token dipindah ke secrets.h.

Library: PubSubClient, ArduinoJson (v7), DHT sensor library + Adafruit Unified Sensor,
HX711 Arduino Library (Bogdan Necula), Adafruit SSD1306 + Adafruit GFX.
Board: ESP32 Dev Module, Arduino-ESP32 core 3.x (memakai ledcAttach/ledcWrite per pin).
====================================================
*/

// ================================================
// 1. LIBRARIES
// ================================================

#include <WiFi.h>
#include <PubSubClient.h>
#define ARDUINOJSON_USE_LONG_LONG 1   // timestamp milidetik (64-bit) untuk data buffer
#include <ArduinoJson.h>
#include <Wire.h>
#include <DHT.h>
#include <HX711.h>
#include <Preferences.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <sys/time.h>
#include "secrets.h"   // WIFI_SSID, WIFI_PASSWORD, TB_TOKEN — salin dari secrets.example.h

#define FW_VERSION "2.1.0"

// ================================================
// 2. THINGSBOARD
// ================================================

const char* TB_HOST = "mqtt.thingsboard.cloud";
const int TB_PORT = 1883;

// ================================================
// 3. PIN CONFIGURATION
// ================================================

#define DHT_PIN 18
#define DHT_TYPE DHT22

#define OLED_SDA 21
#define OLED_SCL 22
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1

#define HX711_DT 32
#define HX711_SCK 33

#define RELAY_PIN 23
const bool RELAY_ACTIVE_HIGH = true;   // relay kipas aktif HIGH

#define TEC_PWM_PIN 26
#define PWM_FREQUENCY 1000
#define PWM_RESOLUTION 10
const int PWM_MAX = 1023;

// ================================================
// 4. KALIBRASI & BATAS
// ================================================

// faktor kalibrasi V2.0: 204,45 nilai mentah per gram → 204.450 per kg
const float DEFAULT_SCALE_FACTOR = 204.45f * 1000.0f;
// nilai mentah di bawah ini dianggap nol (derau load cell, dari V2.0)
const long WEIGHT_ZERO_THRESHOLD = 300;
// batas mutlak TEC, tidak bisa diubah dari aplikasi
const float TEC_HARD_LIMIT = 70.0;

// ================================================
// 5. TIMER
// ================================================

const unsigned long SENSOR_INTERVAL = 2000;          // baca sensor, atur kipas & TEC, OLED
const unsigned long TELEMETRY_INTERVAL = 10000;      // kirim data ke ThingsBoard
const unsigned long CLIENT_ATTR_INTERVAL = 300000;   // info perangkat tiap 5 menit
const unsigned long WIFI_RETRY = 15000;
const unsigned long MQTT_RETRY = 5000;
const unsigned long FLUSH_INTERVAL = 2000;           // kirim data buffer offline

// ================================================
// 6. MQTT TOPICS
// ================================================

const char* TELEMETRY_TOPIC = "v1/devices/me/telemetry";
const char* ATTRIBUTES_TOPIC = "v1/devices/me/attributes";
const char* ATTRIBUTE_REQUEST_TOPIC = "v1/devices/me/attributes/request/1";
const char* ATTRIBUTE_RESPONSE_PREFIX = "v1/devices/me/attributes/response/";
const char* RPC_REQUEST_PREFIX = "v1/devices/me/rpc/request/";
const char* RPC_RESPONSE_PREFIX = "v1/devices/me/rpc/response/";

// ================================================
// 7. OBJECTS
// ================================================

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
DHT dht(DHT_PIN, DHT_TYPE);
HX711 scale;
Preferences prefs;
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);
bool oledReady = false;

// ================================================
// 8. SHARED ATTRIBUTES (pengaturan dari aplikasi; disimpan di NVS)
// ================================================

struct Settings {
  // kipas
  String controlMode = "AUTO";       // AUTO / MANUAL
  bool manualFanState = false;
  String humiditySource = "SENSOR";  // SENSOR / MANUAL (mode uji)
  float manualHumidity = 50.0;
  float humidityOn = 65.0;
  float humidityOff = 55.0;
  float humidityMinTemp = 35.0;      // buang lembap hanya bila ruang cukup hangat
  float tempOn = 55.0;               // kipas buang panas bila suhu ≥ ini…
  float tempOff = 50.0;              // …sampai suhu ≤ ini
  float tempSafe = 65.0;             // batas aman: kipas dipaksa nyala, TEC dipaksa mati
  // TEC
  String tecMode = "AUTO";           // AUTO / MANUAL
  bool tecManualState = false;
  int tecPower = 50;                 // %
  float tecTempOn = 50.0;            // TEC menyala bila suhu ≤ ini…
  float tecTempOff = 55.0;           // …sampai suhu ≥ ini
  bool tecNightOnly = true;          // TEC hanya boleh menyala pada jam malam
  String tecNightStart = "18:00";
  String tecNightEnd = "06:00";
  // batch dari aplikasi
  bool batchActive = false;
  long batchId = 0;
  float targetWeight = 0;            // kg
  long configVersion = 0;
};
Settings cfg;

// ================================================
// 9. STATE
// ================================================

float temperature = NAN;
float humidity = NAN;
float activeHumidity = NAN;
float weightKg = NAN;
long rawWeight = 0;
bool dhtValid = false;
bool weightValid = false;
bool hx711Ready = false;

bool scaleCalibrated = false;
bool tarePending = false;            // belum pernah di-tare (NVS kosong)
float scaleFactor = DEFAULT_SCALE_FACTOR;

bool fanState = false;
const char* fanReason = "idle";
bool hotLatch = false;
bool humidLatch = false;

bool tecState = false;
int tecPWM = 0;                      // %
const char* tecReason = "no_batch";
bool heatLatch = false;
bool tecOverTemperature = false;

bool targetReached = false;
long targetBatchId = -1;
float weightHist[5];
int weightCount = 0;
int weightIdx = 0;

bool clientAttrsDirty = true;
bool rebootPending = false;
unsigned long rebootAt = 0;

unsigned long sensorTimer = 0;
unsigned long telemetryTimer = 0;
unsigned long clientAttrTimer = 0;
unsigned long wifiTimer = 0;
unsigned long mqttTimer = 0;
unsigned long flushTimer = 0;

// ================================================
// 10. BUFFER SAAT OFFLINE (RAM, maks. 1 jam)
// ================================================

struct BufItem { unsigned long long ts; float t; float rh; float w; bool fan; int tec; };
const int BUF_MAX = 360;
BufItem buf[BUF_MAX];
int bufHead = 0;
int bufCount = 0;

unsigned long long nowMs() {
  if (time(nullptr) < 1700000000) return 0;
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return (unsigned long long)tv.tv_sec * 1000ULL + tv.tv_usec / 1000;
}

float round1(float v) { return roundf(v * 10.0f) / 10.0f; }

// ================================================
// 11. NVS: PENGATURAN & LOAD CELL
// ================================================

void loadSettings() {
  prefs.begin("cfg", true);
  cfg.controlMode = prefs.getString("mode", cfg.controlMode);
  cfg.manualFanState = prefs.getBool("manFan", cfg.manualFanState);
  cfg.humiditySource = prefs.getString("rhSrc", cfg.humiditySource);
  cfg.manualHumidity = prefs.getFloat("manRh", cfg.manualHumidity);
  cfg.humidityOn = prefs.getFloat("rhOn", cfg.humidityOn);
  cfg.humidityOff = prefs.getFloat("rhOff", cfg.humidityOff);
  cfg.humidityMinTemp = prefs.getFloat("rhMinT", cfg.humidityMinTemp);
  cfg.tempOn = prefs.getFloat("tOn", cfg.tempOn);
  cfg.tempOff = prefs.getFloat("tOff", cfg.tempOff);
  cfg.tempSafe = prefs.getFloat("tSafe", cfg.tempSafe);
  cfg.tecMode = prefs.getString("tecMode", cfg.tecMode);
  cfg.tecManualState = prefs.getBool("tecMan", cfg.tecManualState);
  cfg.tecPower = prefs.getInt("tecPow", cfg.tecPower);
  cfg.tecTempOn = prefs.getFloat("tecOn", cfg.tecTempOn);
  cfg.tecTempOff = prefs.getFloat("tecOff", cfg.tecTempOff);
  cfg.tecNightOnly = prefs.getBool("tecNight", cfg.tecNightOnly);
  cfg.tecNightStart = prefs.getString("tecNS", cfg.tecNightStart);
  cfg.tecNightEnd = prefs.getString("tecNE", cfg.tecNightEnd);
  cfg.batchActive = prefs.getBool("bAct", cfg.batchActive);
  cfg.batchId = prefs.getLong("bId", cfg.batchId);
  cfg.targetWeight = prefs.getFloat("bTgt", cfg.targetWeight);
  cfg.configVersion = prefs.getLong("cfgVer", cfg.configVersion);
  prefs.end();
}

void saveSettings() {
  prefs.begin("cfg", false);
  prefs.putString("mode", cfg.controlMode);
  prefs.putBool("manFan", cfg.manualFanState);
  prefs.putString("rhSrc", cfg.humiditySource);
  prefs.putFloat("manRh", cfg.manualHumidity);
  prefs.putFloat("rhOn", cfg.humidityOn);
  prefs.putFloat("rhOff", cfg.humidityOff);
  prefs.putFloat("rhMinT", cfg.humidityMinTemp);
  prefs.putFloat("tOn", cfg.tempOn);
  prefs.putFloat("tOff", cfg.tempOff);
  prefs.putFloat("tSafe", cfg.tempSafe);
  prefs.putString("tecMode", cfg.tecMode);
  prefs.putBool("tecMan", cfg.tecManualState);
  prefs.putInt("tecPow", cfg.tecPower);
  prefs.putFloat("tecOn", cfg.tecTempOn);
  prefs.putFloat("tecOff", cfg.tecTempOff);
  prefs.putBool("tecNight", cfg.tecNightOnly);
  prefs.putString("tecNS", cfg.tecNightStart);
  prefs.putString("tecNE", cfg.tecNightEnd);
  prefs.putBool("bAct", cfg.batchActive);
  prefs.putLong("bId", cfg.batchId);
  prefs.putFloat("bTgt", cfg.targetWeight);
  prefs.putLong("cfgVer", cfg.configVersion);
  prefs.end();
}

void saveScale() {
  prefs.begin("hx", false);
  prefs.putLong("offset", scale.get_offset());
  prefs.putFloat("factor", scaleFactor);
  prefs.end();
}

// tare pertama (NVS belum punya offset): hanya bila tidak ada batch berjalan
void firstTare() {
  if (!tarePending || cfg.batchActive) return;
  Serial.println("Tare pertama: pastikan rak kosong");
  scale.tare(20);
  saveScale();
  tarePending = false;
}

// offset tare & faktor dari NVS, jadi berat ikan tetap benar walau ESP restart di tengah pengeringan
void setupScale() {
  scale.begin(HX711_DT, HX711_SCK);
  prefs.begin("hx", true);
  bool hasOffset = prefs.isKey("offset");
  long offset = prefs.getLong("offset", 0);
  scaleFactor = prefs.getFloat("factor", DEFAULT_SCALE_FACTOR);
  prefs.end();
  scaleCalibrated = scaleFactor != 0;
  scale.set_scale(scaleCalibrated ? scaleFactor : 1.0f);
  scale.set_offset(offset);          // dipasang walau HX711 belum siap
  tarePending = !hasOffset;

  hx711Ready = scale.wait_ready_timeout(5000);
  Serial.println(hx711Ready ? (hasOffset ? "HX711 READY (tare tersimpan dipakai)" : "HX711 READY") : "HX711 NOT READY");
  if (hx711Ready) firstTare();
}

// ================================================
// 12. RELAY KIPAS & PWM TEC
// ================================================

void setFan(bool on, const char* why) {
  if (on != fanState || strcmp(why, fanReason) != 0) Serial.printf("FAN: %s (%s)\n", on ? "ON" : "OFF", why);
  fanState = on;
  fanReason = why;
  digitalWrite(RELAY_PIN, (on == RELAY_ACTIVE_HIGH) ? HIGH : LOW);
}

void setTec(bool on, int power, const char* why) {
  if (power < 0) power = 0;
  if (power > 100) power = 100;
  int pwm = (on && power > 0) ? power : 0;
  if (pwm != tecPWM || strcmp(why, tecReason) != 0) Serial.printf("TEC: %d%% (%s)\n", pwm, why);
  tecPWM = pwm;
  tecState = pwm > 0;
  tecReason = why;
  ledcWrite(TEC_PWM_PIN, map(pwm, 0, 100, 0, PWM_MAX));
}

// ================================================
// 13. JAM MALAM (untuk tecNightOnly)
// ================================================

int timeToMinutes(const String& value) {
  int sep = value.indexOf(':');
  if (sep < 0) return -1;
  int h = value.substring(0, sep).toInt();
  int m = value.substring(sep + 1).toInt();
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

// -1 = jam belum tersinkron, 0 = siang, 1 = malam (zona WIB)
int nightState() {
  struct tm t;
  if (time(nullptr) < 1700000000 || !getLocalTime(&t, 10)) return -1;
  int now = t.tm_hour * 60 + t.tm_min;
  int start = timeToMinutes(cfg.tecNightStart), end = timeToMinutes(cfg.tecNightEnd);
  if (start < 0 || end < 0) return -1;
  bool night = start > end ? (now >= start || now < end) : (now >= start && now < end);
  return night ? 1 : 0;
}

// ================================================
// 14. KONTROL KIPAS & TEC (jalan terus, online maupun offline)
// ================================================

void runControl() {
  bool manualRh = cfg.humiditySource == "MANUAL";
  bool tempOk = dhtValid;
  bool rhOk = manualRh || dhtValid;
  activeHumidity = manualRh ? cfg.manualHumidity : humidity;

  // latch histeresis
  if (tempOk) {
    if (temperature >= cfg.tempOn) hotLatch = true;
    else if (temperature <= cfg.tempOff) hotLatch = false;
    if (temperature <= cfg.tecTempOn) heatLatch = true;
    else if (temperature >= cfg.tecTempOff) heatLatch = false;
  } else {
    hotLatch = false;
    heatLatch = false;
  }
  bool warm = !tempOk || temperature >= cfg.humidityMinTemp;
  if (rhOk) {
    if (activeHumidity >= cfg.humidityOn && warm) humidLatch = true;
    else if (activeHumidity <= cfg.humidityOff || !warm) humidLatch = false;
  } else {
    humidLatch = false;
  }
  bool overSafe = tempOk && (temperature >= cfg.tempSafe || temperature >= TEC_HARD_LIMIT);
  tecOverTemperature = overSafe;

  // --- kipas: batas aman > manual > sensor error (nyala) > buang panas > buang lembap ---
  if (overSafe) setFan(true, "safety");
  else if (cfg.controlMode == "MANUAL") setFan(cfg.manualFanState, cfg.manualFanState ? "manual_on" : "manual_off");
  else if (!rhOk) setFan(true, "sensor_error");
  else if (hotLatch) setFan(true, "temp_high");
  else if (humidLatch) setFan(true, "rh_high");
  else if (activeHumidity >= cfg.humidityOn && !warm) setFan(false, "rh_cold");
  else setFan(false, "idle");

  // --- TEC: batas aman > sensor error > manual > (auto) batch > jam malam > kipas panas > suhu ---
  if (overSafe) { setTec(false, 0, "safety"); return; }
  if (!tempOk) { setTec(false, 0, "sensor_error"); return; }
  if (cfg.tecMode == "MANUAL") { setTec(cfg.tecManualState, cfg.tecPower, cfg.tecManualState ? "manual_on" : "manual_off"); return; }
  if (!cfg.batchActive) { setTec(false, 0, "no_batch"); return; }
  if (cfg.tecNightOnly) {
    int n = nightState();
    if (n < 0) { setTec(false, 0, "no_clock"); return; }
    if (n == 0) { setTec(false, 0, "day"); return; }
  }
  if (hotLatch) { setTec(false, 0, "fan_hot"); return; }
  if (heatLatch) setTec(true, cfg.tecPower, "temp_low");
  else setTec(false, 0, "temp_ok");
}

// ================================================
// 15. SENSOR
// ================================================

void readSensors() {
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  dhtValid = !(isnan(h) || isnan(t));
  if (dhtValid) {
    temperature = t;
    humidity = h;
  } else {
    Serial.println("DHT22 ERROR");
  }

  if (scale.wait_ready_timeout(300)) {
    hx711Ready = true;
    firstTare();                                       // HX711 baru siap setelah boot
    rawWeight = (long)scale.get_value(5);              // sudah dikurangi offset tare
    float w = labs(rawWeight) < WEIGHT_ZERO_THRESHOLD ? 0.0f : rawWeight / scaleFactor;
    weightKg = roundf(w * 1000.0f) / 1000.0f;          // kg, 3 desimal
    weightValid = scaleCalibrated && !tarePending;
  } else {
    hx711Ready = false;
    weightValid = false;
  }
}

// median 5 berat terakhir ≤ target → target kering tercapai (sekali per batch)
void updateTarget() {
  if (!cfg.batchActive || cfg.targetWeight <= 0) {
    targetReached = false;
    targetBatchId = -1;
    weightCount = 0;
    return;
  }
  if (targetBatchId != cfg.batchId) {
    targetBatchId = cfg.batchId;
    targetReached = false;
    weightCount = 0;
    weightIdx = 0;
  }
  if (!weightValid || targetReached) return;
  weightHist[weightIdx] = weightKg;
  weightIdx = (weightIdx + 1) % 5;
  if (weightCount < 5) weightCount++;
  if (weightCount < 5) return;
  float s[5];
  memcpy(s, weightHist, sizeof(s));
  for (int i = 1; i < 5; i++) {
    float v = s[i];
    int j = i - 1;
    while (j >= 0 && s[j] > v) { s[j + 1] = s[j]; j--; }
    s[j + 1] = v;
  }
  if (s[2] <= cfg.targetWeight) {
    targetReached = true;
    Serial.println("TARGET KERING TERCAPAI");
  }
}

// ================================================
// 16. ATTRIBUTES
// ================================================

void publishClientAttributes() {
  JsonDocument doc;
  doc["firmwareVersion"] = FW_VERSION;
  doc["deviceModel"] = "ESP32 DevKit";
  doc["projectName"] = "BIO-CURE";
  doc["dhtPin"] = DHT_PIN;
  doc["oledSDA"] = OLED_SDA;
  doc["oledSCL"] = OLED_SCL;
  doc["hx711DT"] = HX711_DT;
  doc["hx711SCK"] = HX711_SCK;
  doc["relayPin"] = RELAY_PIN;
  doc["relayType"] = RELAY_ACTIVE_HIGH ? "ACTIVE_HIGH" : "ACTIVE_LOW";
  doc["tecPWMPin"] = TEC_PWM_PIN;
  doc["loadCellCalibration"] = scaleFactor / 1000.0f;   // per gram, sama dengan V2.0
  doc["weightUnit"] = "kg";                             // telemetri weight dalam kg (V2.0: gram)
  doc["hardwareStatus"] = hx711Ready ? "READY" : "HX711_ERROR";
  doc["scaleCalibrated"] = scaleCalibrated;
  doc["appliedConfigVersion"] = cfg.configVersion;

  char payload[700];
  serializeJson(doc, payload);
  mqtt.publish(ATTRIBUTES_TOPIC, payload);
  clientAttrsDirty = false;
  clientAttrTimer = millis();
}

void requestSharedAttributes() {
  JsonDocument doc;
  doc["sharedKeys"] =
    "controlMode,manualFanState,humiditySource,manualHumidity,"
    "humidityOn,humidityOff,humidityMinTemp,tempOn,tempOff,tempSafe,"
    "tecMode,tecManualState,tecPower,tecTempOn,tecTempOff,tecNightOnly,tecNightStart,tecNightEnd,"
    "batchActive,batchId,targetWeight,configVersion";
  char payload[600];
  serializeJson(doc, payload);
  mqtt.publish(ATTRIBUTE_REQUEST_TOPIC, payload);
  Serial.println("Shared attributes requested");
}

void readFloat(JsonObjectConst data, const char* key, float& out) {
  if (data[key].is<float>() || data[key].is<long>()) out = data[key].as<float>();
}

void readMode(JsonObjectConst data, const char* key, String& out, const char* a, const char* b) {
  if (!data[key].is<const char*>()) return;
  String v = data[key].as<String>();
  v.toUpperCase();
  if (v == a || v == b) out = v;
}

void processAttributes(JsonObjectConst data) {
  Settings n = cfg;   // salinan; ambang diterapkan hanya bila valid sebagai satu kesatuan

  readMode(data, "controlMode", n.controlMode, "AUTO", "MANUAL");
  if (data["manualFanState"].is<bool>()) n.manualFanState = data["manualFanState"].as<bool>();
  readMode(data, "humiditySource", n.humiditySource, "SENSOR", "MANUAL");
  readFloat(data, "manualHumidity", n.manualHumidity);
  readFloat(data, "humidityOn", n.humidityOn);
  readFloat(data, "humidityOff", n.humidityOff);
  readFloat(data, "humidityMinTemp", n.humidityMinTemp);
  readFloat(data, "tempOn", n.tempOn);
  readFloat(data, "tempOff", n.tempOff);
  readFloat(data, "tempSafe", n.tempSafe);

  readMode(data, "tecMode", n.tecMode, "AUTO", "MANUAL");
  if (data["tecManualState"].is<bool>()) n.tecManualState = data["tecManualState"].as<bool>();
  if (data["tecPower"].is<long>() || data["tecPower"].is<float>()) n.tecPower = (int)roundf(data["tecPower"].as<float>());
  readFloat(data, "tecTempOn", n.tecTempOn);
  readFloat(data, "tecTempOff", n.tecTempOff);
  if (data["tecNightOnly"].is<bool>()) n.tecNightOnly = data["tecNightOnly"].as<bool>();
  if (data["tecNightStart"].is<const char*>()) n.tecNightStart = data["tecNightStart"].as<String>();
  if (data["tecNightEnd"].is<const char*>()) n.tecNightEnd = data["tecNightEnd"].as<String>();

  if (data["batchActive"].is<bool>()) n.batchActive = data["batchActive"].as<bool>();
  if (data["batchId"].is<long>()) n.batchId = data["batchId"].as<long>();
  readFloat(data, "targetWeight", n.targetWeight);
  if (data["configVersion"].is<long>()) n.configVersion = data["configVersion"].as<long>();

  // validasi berpasangan; bila salah, kelompok nilai itu tetap memakai nilai lama
  bool fanOk = n.humidityOff >= 0 && n.humidityOn <= 100 && n.humidityOff < n.humidityOn
            && n.tempOff < n.tempOn && n.tempOn < n.tempSafe && n.tempSafe <= TEC_HARD_LIMIT
            && n.manualHumidity >= 0 && n.manualHumidity <= 100;
  if (!fanOk) {
    Serial.println("Ambang kipas tidak valid, nilai lama dipakai");
    n.humidityOn = cfg.humidityOn; n.humidityOff = cfg.humidityOff; n.humidityMinTemp = cfg.humidityMinTemp;
    n.tempOn = cfg.tempOn; n.tempOff = cfg.tempOff; n.tempSafe = cfg.tempSafe; n.manualHumidity = cfg.manualHumidity;
  }
  bool tecOk = n.tecPower >= 0 && n.tecPower <= 100 && n.tecTempOn < n.tecTempOff && n.tecTempOff <= TEC_HARD_LIMIT
            && timeToMinutes(n.tecNightStart) >= 0 && timeToMinutes(n.tecNightEnd) >= 0;
  if (!tecOk) {
    Serial.println("Pengaturan TEC tidak valid, nilai lama dipakai");
    n.tecPower = cfg.tecPower; n.tecTempOn = cfg.tecTempOn; n.tecTempOff = cfg.tecTempOff;
    n.tecNightStart = cfg.tecNightStart; n.tecNightEnd = cfg.tecNightEnd;
  }

  cfg = n;
  saveSettings();
  clientAttrsDirty = true;    // laporkan appliedConfigVersion → aplikasi menampilkan "Sudah diterima alat"
  runControl();               // terapkan langsung

  Serial.printf("Pengaturan v%ld: kipas %s, TEC %s %d%%, batch %s\n", cfg.configVersion, cfg.controlMode.c_str(),
                cfg.tecMode.c_str(), cfg.tecPower, cfg.batchActive ? "aktif" : "tidak ada");
}

// ================================================
// 17. RPC dari aplikasi (tare, kalibrasi, restart)
// ================================================

void replyRpc(const String& requestId, JsonDocument& res) {
  char payload[300];
  serializeJson(res, payload);
  String topic = String(RPC_RESPONSE_PREFIX) + requestId;
  mqtt.publish(topic.c_str(), payload);
}

void handleRpc(const String& requestId, JsonObjectConst req) {
  const char* method = req["method"] | "";
  JsonObjectConst params = req["params"];
  JsonDocument res;

  if (strcmp(method, "tare") == 0) {
    if (cfg.batchActive) {
      res["result"] = "busy";                    // tare saat batch berjalan membuat berat ikan nol
    } else if (!scale.wait_ready_timeout(1000)) {
      res["result"] = "error";
      res["message"] = "HX711 tidak terbaca";
    } else {
      scale.tare(20);
      saveScale();
      tarePending = false;
      weightCount = 0;
      res["result"] = "ok";
    }
  } else if (strcmp(method, "calibrate") == 0) {
    float knownGram = params["knownGram"] | (params["known_g"] | 0.0f);
    if (cfg.batchActive) {
      res["result"] = "busy";
    } else if (knownGram <= 0) {
      res["result"] = "error";
      res["message"] = "berat acuan tidak valid";
    } else if (tarePending) {
      res["result"] = "error";
      res["message"] = "nol-kan timbangan dulu dengan rak kosong";
    } else if (!scale.wait_ready_timeout(1000)) {
      res["result"] = "error";
      res["message"] = "HX711 tidak terbaca";
    } else {
      float raw = scale.get_value(20);
      if (fabsf(raw) < WEIGHT_ZERO_THRESHOLD) {
        res["result"] = "error";
        res["message"] = "beban tidak terdeteksi (sudah nol-kan dengan rak kosong?)";
      } else {
        scaleFactor = raw / (knownGram / 1000.0f);   // nilai mentah per kg
        scale.set_scale(scaleFactor);
        scaleCalibrated = true;
        saveScale();
        clientAttrsDirty = true;
        res["result"] = "ok";
        res["factorPerGram"] = scaleFactor / 1000.0f;
      }
    }
  } else if (strcmp(method, "reboot") == 0) {
    res["result"] = "ok";
    rebootPending = true;
    rebootAt = millis() + 1000;
  } else if (strcmp(method, "getStatus") == 0) {
    res["result"] = "ok";
    res["temperature"] = temperature;
    res["humidity"] = humidity;
    res["weight"] = weightValid ? weightKg : 0;
    res["fan"] = fanState;
    res["tecPWM"] = tecPWM;
  } else {
    res["result"] = "error";
    res["message"] = "metode tidak dikenal";
  }
  replyRpc(requestId, res);
  Serial.printf("RPC %s -> %s\n", method, (const char*)(res["result"] | "?"));
}

// ================================================
// 18. MQTT CALLBACK
// ================================================

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) {
    Serial.println("JSON ERROR");
    return;
  }
  String topicName = String(topic);
  if (topicName == ATTRIBUTES_TOPIC) {
    processAttributes(doc.as<JsonObjectConst>());
  } else if (topicName.startsWith(ATTRIBUTE_RESPONSE_PREFIX)) {
    if (doc["shared"].is<JsonObjectConst>()) processAttributes(doc["shared"].as<JsonObjectConst>());
  } else if (topicName.startsWith(RPC_REQUEST_PREFIX)) {
    handleRpc(topicName.substring(strlen(RPC_REQUEST_PREFIX)), doc.as<JsonObjectConst>());
  }
}

// ================================================
// 19. WIFI & MQTT (tidak memblokir loop)
// ================================================

void handleConnections() {
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED) {
    if (now - wifiTimer >= WIFI_RETRY) {
      wifiTimer = now;
      Serial.println("Connecting WiFi...");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return;
  }
  if (!mqtt.connected() && now - mqttTimer >= MQTT_RETRY) {
    mqttTimer = now;
    Serial.println("Connecting ThingsBoard...");
    if (mqtt.connect("BIO-CURE-ESP32", TB_TOKEN, NULL)) {
      Serial.println("MQTT CONNECTED");
      mqtt.subscribe(ATTRIBUTES_TOPIC);
      mqtt.subscribe("v1/devices/me/attributes/response/+");
      mqtt.subscribe("v1/devices/me/rpc/request/+");
      publishClientAttributes();
      requestSharedAttributes();
    } else {
      Serial.print("MQTT ERROR: ");
      Serial.println(mqtt.state());
    }
  }
}

// ================================================
// 20. TELEMETRY
// ================================================

void sendTelemetry() {
  JsonDocument doc;
  if (dhtValid) {
    doc["temperature"] = round1(temperature);
    doc["humidity"] = round1(humidity);
  }
  if (!isnan(activeHumidity)) doc["activeHumidity"] = round1(activeHumidity);
  if (weightValid) doc["weight"] = weightKg;          // kg
  if (hx711Ready) doc["rawWeight"] = rawWeight;
  doc["fan"] = fanState ? 1 : 0;                     // 0/1: bisa dirata-rata untuk grafik
  doc["fanState"] = fanState;
  doc["fanReason"] = fanReason;
  doc["tec"] = tecState ? 1 : 0;
  doc["tecState"] = tecState;
  doc["tecPWM"] = tecPWM;                            // %
  doc["tecReason"] = tecReason;
  doc["tecMode"] = cfg.tecMode;
  doc["tecOverTemperature"] = tecOverTemperature;
  doc["wifiRSSI"] = WiFi.RSSI();
  if (cfg.batchActive) doc["targetReached"] = targetReached;

  char payload[700];
  serializeJson(doc, payload);
  mqtt.publish(TELEMETRY_TOPIC, payload);
}

void bufferReading() {
  unsigned long long ts = nowMs();
  if (!ts) return;
  if (bufCount == BUF_MAX) { bufHead = (bufHead + 1) % BUF_MAX; bufCount--; }
  BufItem& b = buf[(bufHead + bufCount) % BUF_MAX];
  b.ts = ts;
  b.t = dhtValid ? round1(temperature) : NAN;
  b.rh = dhtValid ? round1(humidity) : NAN;
  b.w = weightValid ? weightKg : NAN;
  b.fan = fanState;
  b.tec = tecPWM;
  bufCount++;
}

// kirim data buffer: maks. 10 data per pesan, 1 pesan tiap 2 detik (batas pesan ThingsBoard)
void flushBuffer() {
  if (bufCount == 0 || millis() - flushTimer < FLUSH_INTERVAL) return;
  flushTimer = millis();
  JsonDocument doc;
  JsonArray arr = doc.to<JsonArray>();
  int n = bufCount < 10 ? bufCount : 10;
  for (int i = 0; i < n; i++) {
    BufItem& b = buf[(bufHead + i) % BUF_MAX];
    JsonObject item = arr.add<JsonObject>();
    item["ts"] = b.ts;
    JsonObject v = item["values"].to<JsonObject>();
    if (!isnan(b.t)) v["temperature"] = b.t;
    if (!isnan(b.rh)) v["humidity"] = b.rh;
    if (!isnan(b.w)) v["weight"] = b.w;
    v["fan"] = b.fan ? 1 : 0;
    v["tec"] = b.tec > 0 ? 1 : 0;
    v["tecPWM"] = b.tec;
  }
  String payload;
  serializeJson(doc, payload);
  if (!mqtt.publish(TELEMETRY_TOPIC, payload.c_str())) return;   // coba lagi nanti
  bufHead = (bufHead + n) % BUF_MAX;
  bufCount -= n;
}

// ================================================
// 21. OLED
// ================================================

void updateOLED() {
  if (!oledReady) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);

  display.setCursor(0, 0);
  display.print("BIO-CURE");
  display.setCursor(74, 0);
  display.print(mqtt.connected() ? "ONLINE" : WiFi.status() == WL_CONNECTED ? "WiFi ok" : "OFFLINE");
  display.drawLine(0, 10, 127, 10, SSD1306_WHITE);

  display.setCursor(0, 13);
  if (dhtValid) {
    display.print(temperature, 1);
    display.print("C  RH ");
    display.print(humidity, 0);
    display.print("%");
  } else {
    display.print("DHT22 ERROR");
  }

  display.setCursor(0, 23);
  display.print("Berat: ");
  if (!hx711Ready) display.print("HX711 ERROR");
  else if (weightValid) { display.print(weightKg, 3); display.print(" kg"); }
  else display.print("blm kalibrasi");

  display.setCursor(0, 33);
  display.print("Kipas: ");
  display.print(fanState ? "ON " : "OFF");
  display.print(cfg.controlMode == "MANUAL" ? " MAN" : " AUTO");

  display.setCursor(0, 43);
  display.print("TEC: ");
  if (tecOverTemperature) display.print("BATAS SUHU");
  else if (tecState) { display.print("ON "); display.print(tecPWM); display.print("%"); }
  else display.print("OFF");
  display.print(cfg.tecMode == "MANUAL" ? " MAN" : " AUTO");

  display.setCursor(0, 54);
  if (targetReached) display.print(">> TARGET KERING! <<");
  else if (cfg.humiditySource == "MANUAL") { display.print("UJI RH "); display.print(cfg.manualHumidity, 0); display.print("%"); }
  else if (cfg.batchActive) { display.print("Batch #"); display.print(cfg.batchId); display.print(" tgt "); display.print(cfg.targetWeight, 2); }
  else if (bufCount > 0) { display.print("Buffer: "); display.print(bufCount); }
  else display.print("Tanpa batch");
  display.display();
}

// ================================================
// 22. SETUP
// ================================================

void setup() {
  Serial.begin(115200);
  Serial.println();
  Serial.println("BIO-CURE ESP32 " FW_VERSION);

  // keluaran dimatikan dulu sebelum apa pun
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, RELAY_ACTIVE_HIGH ? LOW : HIGH);
  if (!ledcAttach(TEC_PWM_PIN, PWM_FREQUENCY, PWM_RESOLUTION)) Serial.println("PWM INITIALIZATION FAILED!");
  ledcWrite(TEC_PWM_PIN, 0);

  loadSettings();                          // pengaturan terakhir, juga tanpa internet

  Wire.begin(OLED_SDA, OLED_SCL);
  oledReady = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (oledReady) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("BIO-CURE");
    display.println("Initializing...");
    display.display();
  }

  dht.begin();
  setupScale();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiTimer = millis();
  configTzTime("WIB-7", "pool.ntp.org", "time.google.com");   // jam lokal WIB; time() tetap UTC

  mqtt.setServer(TB_HOST, TB_PORT);
  mqtt.setCallback(mqttCallback);
  mqtt.setBufferSize(2048);                // muat 10 data buffer offline per pesan
  mqtt.setSocketTimeout(5);
  mqtt.setKeepAlive(60);

  Serial.println("BIO-CURE INITIALIZATION COMPLETE");
}

// ================================================
// 23. MAIN LOOP
// ================================================

void loop() {
  handleConnections();
  if (mqtt.connected()) mqtt.loop();

  unsigned long now = millis();

  if (now - sensorTimer >= SENSOR_INTERVAL) {
    sensorTimer = now;
    readSensors();
    runControl();                          // tetap berjalan walau WiFi/MQTT putus
    updateOLED();
  }

  if (now - telemetryTimer >= TELEMETRY_INTERVAL) {
    telemetryTimer = now;
    updateTarget();
    if (mqtt.connected()) sendTelemetry();
    else bufferReading();
  }

  if (mqtt.connected()) {
    if (bufCount > 0) flushBuffer();
    if (clientAttrsDirty || now - clientAttrTimer >= CLIENT_ATTR_INTERVAL) publishClientAttributes();
  }

  if (rebootPending && (long)(millis() - rebootAt) >= 0) ESP.restart();
}
