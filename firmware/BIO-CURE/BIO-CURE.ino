// ======================================
// BIO-CURE.ino — Inkubator pengering ikan asin pintar
// ESP32 + DHT22 + relay kipas exhaust + load cell HX711 + OLED → ThingsBoard (MQTT)
//
// Dikembangkan dari kode kelompok (versi ThingsBoard). Perubahan utama:
//  1. Load cell HX711: berat ikan dikirim sebagai telemetri "weight" (kg).
//     Tare & kalibrasi dari aplikasi lewat RPC; offset & faktor disimpan di NVS.
//  2. Kipas TETAP diatur saat WiFi/MQTT putus (dulu dipaksa mati).
//  3. Sambung ulang WiFi/MQTT tanpa menghentikan loop (dulu loop berhenti sampai tersambung).
//  4. Pengaturan terakhir disimpan di NVS → dipakai lagi setelah restart tanpa internet.
//  5. Kipas juga membuang panas (suhu ≥ tempOn) + batas aman suhu (tempSafe), sesuai README.
//  6. Data disimpan sementara di RAM saat offline (maks. 1 jam), lalu dikirim ulang dengan waktu aslinya.
//  7. Deteksi target kering: median 5 berat terakhir ≤ targetWeight → telemetri targetReached.
//
// Library (Library Manager): PubSubClient, ArduinoJson (v7), DHT sensor library + Adafruit Unified Sensor,
// HX711 Arduino Library (Bogdan Necula), Adafruit SSD1306 + Adafruit GFX.
// ======================================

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

#define FW_VERSION "2.0.0"

// ======================================
// 1. THINGSBOARD
// ======================================

const char* TB_HOST = "mqtt.thingsboard.cloud";
const int TB_PORT = 1883;

// ======================================
// 2. PIN ESP32
// ======================================

#define DHTPIN 18
#define DHTTYPE DHT22

#define RELAY_PIN 23

#define HX_DT 16        // HX711 DOUT — sesuaikan dengan kabel di alat
#define HX_SCK 17       // HX711 SCK

#define OLED_SDA 21
#define OLED_SCL 22

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1

// Sesuaikan dengan hasil pengujian relay
const bool RELAY_ACTIVE_LOW = true;

// ======================================
// 3. TIMER
// ======================================

const unsigned long SENSOR_INTERVAL = 2000;       // baca sensor, atur kipas, perbarui OLED
const unsigned long TELEMETRY_INTERVAL = 10000;   // kirim data ke ThingsBoard
const unsigned long CLIENT_ATTR_INTERVAL = 300000; // kirim info perangkat tiap 5 menit
const unsigned long WIFI_RETRY = 15000;
const unsigned long MQTT_RETRY = 5000;

// ======================================
// 4. MQTT TOPICS
// ======================================

const char* TELEMETRY_TOPIC = "v1/devices/me/telemetry";
const char* ATTRIBUTES_TOPIC = "v1/devices/me/attributes";            // atribut client & update atribut shared
const char* ATTRIBUTE_REQUEST_TOPIC = "v1/devices/me/attributes/request/1";
const char* ATTRIBUTE_RESPONSE_PREFIX = "v1/devices/me/attributes/response/";
const char* RPC_REQUEST_PREFIX = "v1/devices/me/rpc/request/";
const char* RPC_RESPONSE_PREFIX = "v1/devices/me/rpc/response/";

// ======================================
// 5. OBJECT
// ======================================

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
DHT dht(DHTPIN, DHTTYPE);
HX711 scale;
Preferences prefs;
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);
bool oledOk = false;

// ======================================
// 6. SHARED ATTRIBUTES (pengaturan dari aplikasi; disimpan di NVS)
// ======================================

struct Settings {
  String controlMode = "AUTO";       // AUTO / MANUAL
  bool manualFanState = false;
  String humiditySource = "SENSOR";  // SENSOR / MANUAL (mode uji)
  float manualHumidity = 50.0;
  float humidityOn = 65.0;           // kipas buang lembap bila RH ≥ ini…
  float humidityOff = 55.0;          // …sampai RH ≤ ini
  float humidityMinTemp = 35.0;      // …dan hanya bila ruang cukup hangat (malam: udara luar sama lembapnya)
  float tempOn = 55.0;               // kipas buang panas bila suhu ≥ ini…
  float tempOff = 50.0;              // …sampai suhu ≤ ini
  float tempSafe = 65.0;             // batas aman: kipas dipaksa nyala, juga di mode manual
  bool batchActive = false;          // diisi aplikasi saat batch dimulai/selesai
  long batchId = 0;
  float targetWeight = 0;            // kg
  long configVersion = 0;            // naik tiap aplikasi mengubah pengaturan
};
Settings cfg;

// ======================================
// 7. STATE
// ======================================

float temperature = NAN;
float humidity = NAN;
float activeHumidity = NAN;
float weightKg = NAN;
bool dhtValid = false;
bool weightValid = false;

bool scaleCalibrated = false;
float scaleFactor = 0;

bool fanState = false;
const char* fanReason = "idle";
bool hotLatch = false;
bool humidLatch = false;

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

// ======================================
// 8. BUFFER SAAT OFFLINE (RAM, maks. 1 jam)
// ======================================

struct BufItem { unsigned long long ts; float t; float rh; float w; bool fan; };
const int BUF_MAX = 360;
BufItem buf[BUF_MAX];
int bufHead = 0;
int bufCount = 0;

// waktu UTC dalam milidetik; 0 bila jam belum tersinkron NTP
unsigned long long nowMs() {
  if (time(nullptr) < 1700000000) return 0;
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return (unsigned long long)tv.tv_sec * 1000ULL + tv.tv_usec / 1000;
}

float round1(float v) { return roundf(v * 10.0f) / 10.0f; }

// ======================================
// 9. NVS: PENGATURAN & LOAD CELL
// ======================================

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
  prefs.putBool("bAct", cfg.batchActive);
  prefs.putLong("bId", cfg.batchId);
  prefs.putFloat("bTgt", cfg.targetWeight);
  prefs.putLong("cfgVer", cfg.configVersion);
  prefs.end();
}

void loadScale() {
  prefs.begin("hx", true);
  long offset = prefs.getLong("offset", 0);
  scaleFactor = prefs.getFloat("factor", 0);
  prefs.end();
  scale.set_offset(offset);
  scaleCalibrated = scaleFactor != 0;
  scale.set_scale(scaleCalibrated ? scaleFactor : 1.0f);
}

void saveScale() {
  prefs.begin("hx", false);
  prefs.putLong("offset", scale.get_offset());
  prefs.putFloat("factor", scaleFactor);
  prefs.end();
}

// ======================================
// 10. RELAY CONTROL
// ======================================

void setFan(bool on, const char* why) {
  if (on != fanState || strcmp(why, fanReason) != 0) {
    Serial.printf("FAN: %s (%s)\n", on ? "ON" : "OFF", why);
  }
  fanState = on;
  fanReason = why;
  if (RELAY_ACTIVE_LOW) digitalWrite(RELAY_PIN, on ? LOW : HIGH);
  else digitalWrite(RELAY_PIN, on ? HIGH : LOW);
}

// ======================================
// 11. KONTROL KIPAS (jalan terus, online maupun offline)
// ======================================
//  urutan prioritas: batas aman suhu > mode manual > sensor error (mode aman: nyala)
//                    > buang panas > buang lembap > mati

void runControl() {
  bool manualRh = cfg.humiditySource == "MANUAL";
  bool tempOk = dhtValid;
  bool rhOk = manualRh || dhtValid;
  activeHumidity = manualRh ? cfg.manualHumidity : humidity;

  if (tempOk) {
    if (temperature >= cfg.tempOn) hotLatch = true;
    else if (temperature <= cfg.tempOff) hotLatch = false;
  } else {
    hotLatch = false;
  }

  // tanpa sensor suhu (mode uji) ruang dianggap hangat
  bool warm = !tempOk || temperature >= cfg.humidityMinTemp;
  if (rhOk) {
    if (activeHumidity >= cfg.humidityOn && warm) humidLatch = true;
    else if (activeHumidity <= cfg.humidityOff || !warm) humidLatch = false;
  } else {
    humidLatch = false;
  }

  if (tempOk && temperature >= cfg.tempSafe) { setFan(true, "safety"); return; }
  if (cfg.controlMode == "MANUAL") { setFan(cfg.manualFanState, cfg.manualFanState ? "manual_on" : "manual_off"); return; }
  if (!rhOk) { setFan(true, "sensor_error"); return; }
  if (hotLatch) setFan(true, "temp_high");
  else if (humidLatch) setFan(true, "rh_high");
  else if (activeHumidity >= cfg.humidityOn && !warm) setFan(false, "rh_cold");
  else setFan(false, "idle");
}

// ======================================
// 12. SENSOR
// ======================================

void readSensors() {
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  dhtValid = !(isnan(h) || isnan(t));
  if (dhtValid) {
    temperature = t;
    humidity = h;
  } else {
    Serial.println("DHT22 ERROR!");
  }

  if (scale.wait_ready_timeout(300)) {
    float w = scale.get_units(5);
    weightKg = roundf(w * 1000.0f) / 1000.0f;
    weightValid = scaleCalibrated;     // berat baru bermakna setelah kalibrasi
  } else {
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

// ======================================
// 13. ATTRIBUTES
// ======================================

void publishClientAttributes() {
  JsonDocument doc;
  doc["firmwareVersion"] = FW_VERSION;
  doc["deviceModel"] = "ESP32 DevKit";
  doc["relayPin"] = RELAY_PIN;
  doc["dhtPin"] = DHTPIN;
  doc["hx711Pins"] = String("DT ") + HX_DT + ", SCK " + HX_SCK;
  doc["relayType"] = "SRD-05VDC-SL-C";
  doc["hardwareStatus"] = "READY";
  doc["scaleCalibrated"] = scaleCalibrated;
  doc["appliedConfigVersion"] = cfg.configVersion;

  char payload[512];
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
    "batchActive,batchId,targetWeight,configVersion";
  char payload[400];
  serializeJson(doc, payload);
  mqtt.publish(ATTRIBUTE_REQUEST_TOPIC, payload);
  Serial.println("Shared attributes requested");
}

void readFloat(JsonObjectConst data, const char* key, float& out) {
  if (data[key].is<float>() || data[key].is<long>()) out = data[key].as<float>();
}

void processAttributes(JsonObjectConst data) {
  Settings n = cfg;   // salinan; ambang hanya diterapkan bila valid sebagai satu kesatuan

  if (data["controlMode"].is<const char*>()) {
    String v = data["controlMode"].as<String>();
    v.toUpperCase();
    if (v == "AUTO" || v == "MANUAL") n.controlMode = v;
  }
  if (data["manualFanState"].is<bool>()) n.manualFanState = data["manualFanState"].as<bool>();
  if (data["humiditySource"].is<const char*>()) {
    String v = data["humiditySource"].as<String>();
    v.toUpperCase();
    if (v == "SENSOR" || v == "MANUAL") n.humiditySource = v;
  }
  readFloat(data, "manualHumidity", n.manualHumidity);
  readFloat(data, "humidityOn", n.humidityOn);
  readFloat(data, "humidityOff", n.humidityOff);
  readFloat(data, "humidityMinTemp", n.humidityMinTemp);
  readFloat(data, "tempOn", n.tempOn);
  readFloat(data, "tempOff", n.tempOff);
  readFloat(data, "tempSafe", n.tempSafe);
  if (data["batchActive"].is<bool>()) n.batchActive = data["batchActive"].as<bool>();
  if (data["batchId"].is<long>()) n.batchId = data["batchId"].as<long>();
  readFloat(data, "targetWeight", n.targetWeight);
  if (data["configVersion"].is<long>()) n.configVersion = data["configVersion"].as<long>();

  // validasi berpasangan: dulu humidityOn & humidityOff dicek satu per satu,
  // sehingga menurunkan keduanya sekaligus bisa ditolak sebagian
  bool thresholdsOk = n.humidityOff >= 0 && n.humidityOn <= 100 && n.humidityOff < n.humidityOn
                   && n.tempOff < n.tempOn && n.tempOn < n.tempSafe
                   && n.manualHumidity >= 0 && n.manualHumidity <= 100;
  if (!thresholdsOk) {
    Serial.println("Ambang tidak valid, ambang lama tetap dipakai");
    n.humidityOn = cfg.humidityOn;
    n.humidityOff = cfg.humidityOff;
    n.humidityMinTemp = cfg.humidityMinTemp;
    n.tempOn = cfg.tempOn;
    n.tempOff = cfg.tempOff;
    n.tempSafe = cfg.tempSafe;
    n.manualHumidity = cfg.manualHumidity;
  }

  cfg = n;
  saveSettings();
  clientAttrsDirty = true;    // laporkan appliedConfigVersion → aplikasi menampilkan "Tersinkron"
  runControl();               // terapkan langsung, tidak menunggu 2 detik

  Serial.printf("Pengaturan v%ld: mode %s, RH %.0f/%.0f, batch %s\n", cfg.configVersion, cfg.controlMode.c_str(),
                cfg.humidityOn, cfg.humidityOff, cfg.batchActive ? "aktif" : "tidak ada");
}

// ======================================
// 14. RPC (tare, kalibrasi, restart) — dipanggil dari aplikasi
// ======================================

void replyRpc(const String& requestId, JsonDocument& res) {
  char payload[256];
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
      res["result"] = "busy";              // tare saat batch berjalan membuat berat ikan menjadi nol
    } else if (!scale.wait_ready_timeout(1000)) {
      res["result"] = "error";
      res["message"] = "HX711 tidak terbaca";
    } else {
      scale.tare(20);
      saveScale();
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
    } else if (!scale.wait_ready_timeout(1000)) {
      res["result"] = "error";
      res["message"] = "HX711 tidak terbaca";
    } else {
      float raw = scale.get_value(20);     // sudah dikurangi offset tare
      if (fabsf(raw) < 100) {
        res["result"] = "error";
        res["message"] = "beban tidak terdeteksi (sudah tare dengan rak kosong?)";
      } else {
        scaleFactor = raw / (knownGram / 1000.0f);   // satuan keluaran: kg
        scale.set_scale(scaleFactor);
        scaleCalibrated = true;
        saveScale();
        clientAttrsDirty = true;
        res["result"] = "ok";
        res["factor"] = scaleFactor;
      }
    }
  } else if (strcmp(method, "reboot") == 0) {
    res["result"] = "ok";
    rebootPending = true;                  // restart setelah jawaban terkirim
    rebootAt = millis() + 1000;
  } else if (strcmp(method, "getStatus") == 0) {
    res["result"] = "ok";
    res["temperature"] = temperature;
    res["humidity"] = humidity;
    res["weight"] = weightValid ? weightKg : 0;
    res["fan"] = fanState;
    res["fanReason"] = fanReason;
  } else {
    res["result"] = "error";
    res["message"] = "metode tidak dikenal";
  }

  replyRpc(requestId, res);
  Serial.printf("RPC %s → %s\n", method, (const char*)(res["result"] | "?"));
}

// ======================================
// 15. MQTT CALLBACK
// ======================================

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) {
    Serial.println("JSON parsing failed");
    return;
  }
  String topicName = String(topic);

  if (topicName == ATTRIBUTES_TOPIC) {
    // pemberitahuan perubahan atribut shared
    processAttributes(doc.as<JsonObjectConst>());
  } else if (topicName.startsWith(ATTRIBUTE_RESPONSE_PREFIX)) {
    // jawaban permintaan atribut saat baru tersambung
    if (doc["shared"].is<JsonObjectConst>()) processAttributes(doc["shared"].as<JsonObjectConst>());
  } else if (topicName.startsWith(RPC_REQUEST_PREFIX)) {
    handleRpc(topicName.substring(strlen(RPC_REQUEST_PREFIX)), doc.as<JsonObjectConst>());
  }
}

// ======================================
// 16. WIFI & MQTT (tidak memblokir loop)
// ======================================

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
      Serial.println("MQTT connected!");
      mqtt.subscribe(ATTRIBUTES_TOPIC);
      mqtt.subscribe("v1/devices/me/attributes/response/+");
      mqtt.subscribe("v1/devices/me/rpc/request/+");
      publishClientAttributes();
      requestSharedAttributes();
    } else {
      Serial.print("MQTT failed: ");
      Serial.println(mqtt.state());
    }
  }
}

// ======================================
// 17. TELEMETRY
// ======================================

void sendTelemetry() {
  JsonDocument doc;
  if (dhtValid) {
    doc["temperature"] = round1(temperature);
    doc["humidity"] = round1(humidity);
  }
  if (!isnan(activeHumidity)) doc["activeHumidity"] = round1(activeHumidity);
  if (weightValid) doc["weight"] = weightKg;
  doc["fan"] = fanState ? 1 : 0;          // angka 0/1: bisa dirata-rata untuk grafik riwayat
  doc["fanState"] = fanState;
  doc["fanReason"] = fanReason;
  doc["wifiRSSI"] = WiFi.RSSI();
  if (cfg.batchActive) doc["targetReached"] = targetReached;

  char payload[512];
  serializeJson(doc, payload);
  mqtt.publish(TELEMETRY_TOPIC, payload);
}

void bufferReading() {
  unsigned long long ts = nowMs();
  if (!ts) return;                         // tanpa jam yang benar, data tidak bisa diberi waktu
  if (bufCount == BUF_MAX) {               // penuh: buang data paling lama
    bufHead = (bufHead + 1) % BUF_MAX;
    bufCount--;
  }
  BufItem& b = buf[(bufHead + bufCount) % BUF_MAX];
  b.ts = ts;
  b.t = dhtValid ? round1(temperature) : NAN;
  b.rh = dhtValid ? round1(humidity) : NAN;
  b.w = weightValid ? weightKg : NAN;
  b.fan = fanState;
  bufCount++;
}

// kirim data buffer dengan waktu aslinya (maks. 10 per putaran loop)
void flushBuffer() {
  int sent = 0;
  while (bufCount > 0 && sent < 10 && mqtt.connected()) {
    BufItem& b = buf[bufHead];
    JsonDocument doc;
    doc["ts"] = b.ts;
    JsonObject v = doc["values"].to<JsonObject>();
    if (!isnan(b.t)) v["temperature"] = b.t;
    if (!isnan(b.rh)) v["humidity"] = b.rh;
    if (!isnan(b.w)) v["weight"] = b.w;
    v["fan"] = b.fan ? 1 : 0;
    char payload[256];
    serializeJson(doc, payload);
    if (!mqtt.publish(TELEMETRY_TOPIC, payload)) break;
    bufHead = (bufHead + 1) % BUF_MAX;
    bufCount--;
    sent++;
  }
}

// ======================================
// 18. OLED
// ======================================

void updateOLED() {
  if (!oledOk) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);

  display.setCursor(0, 0);
  display.print("BIO-CURE");
  display.setCursor(74, 0);
  display.print(mqtt.connected() ? "ONLINE" : WiFi.status() == WL_CONNECTED ? "WiFi ok" : "OFFLINE");
  display.drawLine(0, 10, 127, 10, SSD1306_WHITE);

  display.setCursor(0, 14);
  if (dhtValid) {
    display.print(temperature, 1);
    display.print("C  RH ");
    display.print(humidity, 0);
    display.print("%");
  } else {
    display.print("DHT22 ERROR");
  }

  display.setCursor(0, 24);
  display.print("Berat: ");
  if (weightValid) {
    display.print(weightKg, 3);
    display.print(" kg");
  } else {
    display.print(scaleCalibrated ? "--" : "blm kalibrasi");
  }

  display.setCursor(0, 34);
  display.print("Kipas: ");
  display.print(fanState ? "ON " : "OFF");
  display.print(cfg.controlMode == "MANUAL" ? " MANUAL" : " AUTO");

  display.setCursor(0, 44);
  if (cfg.humiditySource == "MANUAL") {
    display.print("UJI RH ");
    display.print(cfg.manualHumidity, 0);
    display.print("%");
  } else if (cfg.batchActive) {
    display.print("Batch #");
    display.print(cfg.batchId);
    display.print(" tgt ");
    display.print(cfg.targetWeight, 2);
  } else {
    display.print("Tanpa batch");
  }

  display.setCursor(0, 54);
  if (targetReached) {
    display.print(">> TARGET KERING! <<");
  } else if (bufCount > 0) {
    display.print("Buffer: ");
    display.print(bufCount);
  }
  display.display();
}

// ======================================
// 19. SETUP
// ======================================

void setup() {
  Serial.begin(115200);

  // relay mati dulu sebelum pin menjadi output (relay aktif-LOW)
  digitalWrite(RELAY_PIN, RELAY_ACTIVE_LOW ? HIGH : LOW);
  pinMode(RELAY_PIN, OUTPUT);
  setFan(false, "idle");

  loadSettings();                          // pengaturan terakhir, juga tanpa internet

  dht.begin();
  scale.begin(HX_DT, HX_SCK);
  loadScale();

  Wire.begin(OLED_SDA, OLED_SCL);
  oledOk = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiTimer = millis();
  configTime(0, 0, "pool.ntp.org", "time.google.com");   // jam UTC untuk data buffer

  mqtt.setServer(TB_HOST, TB_PORT);
  mqtt.setCallback(mqttCallback);
  mqtt.setBufferSize(1024);
  mqtt.setSocketTimeout(5);
  mqtt.setKeepAlive(30);

  Serial.printf("BIO-CURE %s READY (load cell %s)\n", FW_VERSION, scaleCalibrated ? "terkalibrasi" : "belum dikalibrasi");
}

// ======================================
// 20. MAIN LOOP
// ======================================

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
