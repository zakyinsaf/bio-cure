
/*
====================================================
              BIO-CURE ESP32 V3.0
====================================================
Hardware:
- ESP32 DevKit
- DHT22
- OLED SSD1306 128x64
- HX711 + Load Cell
- Relay Fan (Active HIGH)
- MOSFET PWM Driver (TEC1-12706)

Communication:
- WiFiManager (portal konfigurasi WiFi)
- MQTT ThingsBoard Cloud
- Shared Attributes
- Client Attributes
- Telemetry

====================================================
*/

// ================================================
// 1. LIBRARIES
// ================================================

#include <WiFi.h>
#include <WiFiManager.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <DHT.h>
#include <HX711.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include "secrets.h"

// ================================================
// 2. WIFI CONFIGURATION
// ================================================

const char* WIFI_SETUP_SSID = "BIO-CURE-Setup";
const char* WIFI_SETUP_PASSWORD = "biocure-setup";
const unsigned int WIFI_CONNECT_TIMEOUT_SECONDS = 12;
const unsigned int WIFI_PORTAL_TIMEOUT_SECONDS = 180;

// ================================================
// 3. THINGSBOARD CONFIGURATION
// ================================================

const char* TB_HOST = "mqtt.thingsboard.cloud";
const int TB_PORT = 1883;

// ================================================
// 4. PIN CONFIGURATION
// ================================================

// DHT22
#define DHT_PIN 18
#define DHT_TYPE DHT22

// OLED
#define OLED_SDA 21
#define OLED_SCL 22

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1

// HX711
#define HX711_DT 32
#define HX711_SCK 33

// FAN RELAY
#define RELAY_PIN 23

// TEC MOSFET PWM
#define TEC_PWM_PIN 26

// ================================================
// 5. PWM CONFIGURATION
// ================================================

#define PWM_FREQUENCY 1000
#define PWM_RESOLUTION 10

const int PWM_MAX = 1023;

// ================================================
// 6. CALIBRATION
// ================================================

float calibrationFactor = 204.45;

// Ambang noise raw load cell
const long WEIGHT_ZERO_THRESHOLD = 300;

// Batas suhu perangkat lunak
// Sesuaikan dengan hasil pengujian sistem.
const float SOFTWARE_TEMP_LIMIT = 70.0;

// ================================================
// 7. OBJECTS
// ================================================

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

DHT dht(DHT_PIN, DHT_TYPE);

HX711 scale;

Adafruit_SSD1306 display(
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  &Wire,
  OLED_RESET
);

// ================================================
// 8. SHARED ATTRIBUTES
// ================================================

// FAN
String controlMode = "AUTO";
String humiditySource = "SENSOR";

float humidityOn = 65.0;
float humidityOff = 55.0;
float manualHumidity = 50.0;

bool manualFanState = false;

// TEC
String tecMode = "AUTO";

bool tecManualState = false;

int tecPower = 50;

float tecTempOn = 50.0;
float tecTempOff = 55.0;

bool tecNightOnly = true;

String tecNightStart = "18:00";
String tecNightEnd = "06:00";

// ================================================
// 9. SENSOR VARIABLES
// ================================================

float temperature = 0;
float humidity = 0;

float weight = 0;
float activeHumidity = 0;

long rawWeight = 0;

bool dhtValid = false;
bool hx711Ready = false;

// ================================================
// 10. HARDWARE STATES
// ================================================

bool fanState = false;
bool tecState = false;

int tecPWM = 0;

bool oledReady = false;
bool timeReady = false;

bool tecOverTemperature = false;

// ================================================
// 11. TIMERS
// ================================================

unsigned long sensorTimer = 0;
unsigned long weightTimer = 0;
unsigned long telemetryTimer = 0;
unsigned long oledTimer = 0;

unsigned long mqttTimer = 0;

const unsigned long SENSOR_INTERVAL = 2000;
const unsigned long WEIGHT_INTERVAL = 500;
const unsigned long TELEMETRY_INTERVAL = 3000;
const unsigned long OLED_INTERVAL = 500;

const unsigned long RECONNECT_INTERVAL = 5000;

// ================================================
// 12. MQTT TOPICS
// ================================================

const char* TELEMETRY_TOPIC =
  "v1/devices/me/telemetry";

const char* CLIENT_ATTRIBUTES_TOPIC =
  "v1/devices/me/attributes";

const char* SHARED_TOPIC =
  "v1/devices/me/attributes";

const char* ATTRIBUTE_REQUEST_TOPIC =
  "v1/devices/me/attributes/request/1";

const char* ATTRIBUTE_RESPONSE_TOPIC =
  "v1/devices/me/attributes/response/+";

// ================================================
// 13. RELAY CONTROL
// ================================================

void setFan(bool state) {

  fanState = state;

  // Relay ACTIVE HIGH
  digitalWrite(
    RELAY_PIN,
    state ? HIGH : LOW
  );
}

// ================================================
// 14. TEC PWM CONTROL
// ================================================

void setTEC(bool state, int power) {

  // Batas perangkat lunak
  if (tecOverTemperature || !dhtValid) {
    state = false;
  }

  if (power < 0) power = 0;
  if (power > 100) power = 100;

  tecState = state;

  if (!state) {

    tecPWM = 0;

    ledcWrite(TEC_PWM_PIN, 0);

    return;
  }

  tecPWM = power;

  int duty = map(
    tecPWM,
    0,
    100,
    0,
    PWM_MAX
  );

  ledcWrite(
    TEC_PWM_PIN,
    duty
  );
}

// ================================================
// 15. WIFI CONNECTION
// ================================================

void showWiFiPortalInfo(WiFiManager* manager) {
  Serial.print("Hotspot konfigurasi WiFi: ");
  Serial.println(manager->getConfigPortalSSID());
  Serial.print("Buka portal: http://");
  Serial.println(WiFi.softAPIP());
}

// WiFiManager dapat menunggu koneksi atau memindai jaringan. Jalankan di task
// sendiri agar loop sensor, kontrol, dan OLED tetap berjalan selama setup WiFi.
void manageWiFi(void*) {
  WiFi.mode(WIFI_STA);
  WiFiManager manager;
  manager.setConnectTimeout(WIFI_CONNECT_TIMEOUT_SECONDS);
  manager.setConfigPortalTimeout(WIFI_PORTAL_TIMEOUT_SECONDS);
  manager.setAPCallback(showWiFiPortalInfo);
  manager.setDebugOutput(false);

  for (;;) {
    if (WiFi.status() != WL_CONNECTED) {
      if (manager.autoConnect(WIFI_SETUP_SSID, WIFI_SETUP_PASSWORD)) {
        Serial.print("WIFI CONNECTED: ");
        Serial.println(WiFi.localIP());
      } else {
        vTaskDelay(pdMS_TO_TICKS(RECONNECT_INTERVAL));
      }
    }

    vTaskDelay(pdMS_TO_TICKS(1000));
  }
}

// ================================================
// 16. TIME CONFIGURATION
// ================================================

void setupTime() {

  // WIB UTC+7
  configTime(
    7 * 3600,
    0,
    "pool.ntp.org",
    "time.google.com"
  );

  Serial.println("NTP time synchronization started");
}

// ================================================
// 17. CHECK NIGHT TIME
// ================================================

int timeToMinutes(String value) {

  int separator = value.indexOf(':');

  if (separator < 0) {
    return -1;
  }

  int hour = value.substring(0, separator).toInt();
  int minute = value.substring(separator + 1).toInt();

  if (hour < 0 || hour > 23 ||
      minute < 0 || minute > 59) {
    return -1;
  }

  return hour * 60 + minute;
}

bool isNightTime() {

  struct tm timeInfo;

  if (!getLocalTime(&timeInfo, 10)) {
    return false;
  }

  int currentMinutes =
    timeInfo.tm_hour * 60 + timeInfo.tm_min;

  int startMinutes = timeToMinutes(tecNightStart);
  int endMinutes = timeToMinutes(tecNightEnd);

  if (startMinutes < 0 || endMinutes < 0) {
    return false;
  }

  if (startMinutes > endMinutes) {

    return (
      currentMinutes >= startMinutes ||
      currentMinutes < endMinutes
    );

  }

  return (
    currentMinutes >= startMinutes &&
    currentMinutes < endMinutes
  );
}

// ================================================
// 18. READ DHT22
// ================================================

void readDHT() {

  float h = dht.readHumidity();
  float t = dht.readTemperature();

  if (isnan(h) || isnan(t)) {

    dhtValid = false;

    Serial.println("DHT22 ERROR");

    return;
  }

  temperature = t;
  humidity = h;

  dhtValid = true;

  tecOverTemperature =
    temperature >= SOFTWARE_TEMP_LIMIT;
}

// ================================================
// 19. READ LOAD CELL
// ================================================

void readLoadCell() {

  if (!scale.is_ready()) {

    hx711Ready = false;

    Serial.println("HX711 NOT READY");

    return;
  }

  hx711Ready = true;

  rawWeight = scale.get_value(5);

  if (abs(rawWeight) < WEIGHT_ZERO_THRESHOLD) {

    rawWeight = 0;
    weight = 0;

  } else {

    weight = rawWeight / calibrationFactor;
  }
}

// ================================================
// 20. AUTOMATIC FAN CONTROL
// ================================================

void automaticFanControl() {

  if (controlMode == "MANUAL") {

    setFan(manualFanState);

    return;
  }

  if (humiditySource == "SENSOR") {

    if (!dhtValid) {
      setFan(false);
      return;
    }

    activeHumidity = humidity;

  } else {

    activeHumidity = manualHumidity;
  }

  if (activeHumidity >= humidityOn) {

    setFan(true);

  } else if (activeHumidity <= humidityOff) {

    setFan(false);
  }
}

// ================================================
// 21. AUTOMATIC TEC CONTROL
// ================================================

void automaticTECControl() {

  // Safety software cutoff
  if (!dhtValid ||
      temperature >= SOFTWARE_TEMP_LIMIT) {

    tecOverTemperature =
      dhtValid &&
      temperature >= SOFTWARE_TEMP_LIMIT;

    setTEC(false, 0);

    return;
  }

  tecOverTemperature = false;

  // MANUAL MODE
  if (tecMode == "MANUAL") {

    setTEC(
      tecManualState,
      tecPower
    );

    return;
  }

  // AUTO MODE
  bool night = isNightTime();

  // Jika night-only aktif, malam menjadi
  // kondisi tambahan untuk mengizinkan pemanasan.
  bool nightPermission =
    tecNightOnly && night;

  // Hysteresis:
  // OFF -> ON ketika suhu <= tecTempOn
  // ON -> OFF ketika suhu >= tecTempOff

  if (temperature >= tecTempOff) {

    setTEC(false, 0);

  } else if (!tecState) {

    if (temperature <= tecTempOn ||
        nightPermission) {

      setTEC(true, tecPower);
    }
  }
}

// ================================================
// 22. CLIENT ATTRIBUTES
// ================================================

void publishClientAttributes() {

  if (!mqtt.connected()) {
    return;
  }

  JsonDocument doc;

  doc["firmwareVersion"] = "3.0.0";
  doc["weightUnit"] = "g";
  doc["deviceModel"] = "ESP32 DevKit";
  doc["projectName"] = "BIO-CURE";

  doc["dhtPin"] = 18;
  doc["oledSDA"] = 21;
  doc["oledSCL"] = 22;

  doc["hx711DT"] = 32;
  doc["hx711SCK"] = 33;

  doc["relayPin"] = 23;
  doc["relayType"] = "ACTIVE_HIGH";

  doc["tecPWMPin"] = 26;
  doc["loadCellCalibration"] = calibrationFactor;

  doc["hardwareStatus"] = "READY";

  char payload[500];

  serializeJson(doc, payload);

  mqtt.publish(
    CLIENT_ATTRIBUTES_TOPIC,
    payload
  );
}

// ================================================
// 23. REQUEST SHARED ATTRIBUTES
// ================================================

void requestSharedAttributes() {

  if (!mqtt.connected()) {
    return;
  }

  JsonDocument doc;

  doc["sharedKeys"] =
    "controlMode,humiditySource,"
    "humidityOn,humidityOff,manualHumidity,"
    "manualFanState,"
    "tecMode,tecManualState,tecPower,"
    "tecTempOn,tecTempOff,tecNightOnly,"
    "tecNightStart,tecNightEnd";

  char payload[600];

  serializeJson(doc, payload);

  mqtt.publish(
    ATTRIBUTE_REQUEST_TOPIC,
    payload
  );
}

// ================================================
// 24. PROCESS SHARED ATTRIBUTES
// ================================================

void processAttributes(JsonObject data) {

  // Salin nilai saat ini agar pasangan ambang
  // divalidasi bersama.
  float candidateOn = humidityOn;
  float candidateOff = humidityOff;

  bool hasOn = data.containsKey("humidityOn");
  bool hasOff = data.containsKey("humidityOff");

  if (hasOn) {
    candidateOn = data["humidityOn"].as<float>();
  }

  if (hasOff) {
    candidateOff = data["humidityOff"].as<float>();
  }

  if (candidateOn > candidateOff &&
      candidateOn <= 100 &&
      candidateOff >= 0) {

    humidityOn = candidateOn;
    humidityOff = candidateOff;
  }

  // FAN MODE
  if (data.containsKey("controlMode")) {

    String value =
      data["controlMode"].as<String>();

    value.toUpperCase();

    if (value == "AUTO" || value == "MANUAL") {
      controlMode = value;
    }
  }

  if (data.containsKey("humiditySource")) {

    String value =
      data["humiditySource"].as<String>();

    value.toUpperCase();

    if (value == "SENSOR" || value == "MANUAL") {
      humiditySource = value;
    }
  }

  if (data.containsKey("manualHumidity")) {

    float value =
      data["manualHumidity"].as<float>();

    if (value >= 0 && value <= 100) {
      manualHumidity = value;
    }
  }

  if (data.containsKey("manualFanState")) {

    manualFanState =
      data["manualFanState"].as<bool>();
  }

  // TEC MODE
  if (data.containsKey("tecMode")) {

    String value =
      data["tecMode"].as<String>();

    value.toUpperCase();

    if (value == "AUTO" || value == "MANUAL") {
      tecMode = value;
    }
  }

  if (data.containsKey("tecManualState")) {

    tecManualState =
      data["tecManualState"].as<bool>();
  }

  if (data.containsKey("tecPower")) {

    int value =
      data["tecPower"].as<int>();

    if (value >= 0 && value <= 100) {
      tecPower = value;
    }
  }

  // Validasi pasangan suhu TEC
  float candidateTempOn = tecTempOn;
  float candidateTempOff = tecTempOff;

  if (data.containsKey("tecTempOn")) {
    candidateTempOn =
      data["tecTempOn"].as<float>();
  }

  if (data.containsKey("tecTempOff")) {
    candidateTempOff =
      data["tecTempOff"].as<float>();
  }

  if (candidateTempOn < candidateTempOff &&
      candidateTempOn >= -10 &&
      candidateTempOff <= SOFTWARE_TEMP_LIMIT) {

    tecTempOn = candidateTempOn;
    tecTempOff = candidateTempOff;
  }

  if (data.containsKey("tecNightOnly")) {

    tecNightOnly =
      data["tecNightOnly"].as<bool>();
  }

  if (data.containsKey("tecNightStart")) {

    tecNightStart =
      data["tecNightStart"].as<String>();
  }

  if (data.containsKey("tecNightEnd")) {

    tecNightEnd =
      data["tecNightEnd"].as<String>();
  }

  // Terapkan kontrol setelah konfigurasi diproses
  automaticFanControl();
  automaticTECControl();

  Serial.println("SHARED ATTRIBUTES UPDATED");

  Serial.print("Fan Mode: ");
  Serial.println(controlMode);

  Serial.print("TEC Mode: ");
  Serial.println(tecMode);

  Serial.print("TEC Power: ");
  Serial.println(tecPower);
}

// ================================================
// 25. MQTT CALLBACK
// ================================================

void mqttCallback(
  char* topic,
  byte* payload,
  unsigned int length
) {

  String message;

  for (unsigned int i = 0; i < length; i++) {
    message += (char)payload[i];
  }

  JsonDocument doc;

  DeserializationError error =
    deserializeJson(doc, message);

  if (error) {
    Serial.println("JSON ERROR");
    return;
  }

  String topicName = String(topic);

  if (topicName == SHARED_TOPIC) {

    processAttributes(doc.as<JsonObject>());
  }

  else if (topicName.startsWith(
    "v1/devices/me/attributes/response/"
  )) {

    if (doc["shared"].is<JsonObject>()) {

      JsonObject shared = doc["shared"];

      processAttributes(shared);
    }
  }
}

// ================================================
// 26. MQTT CONNECTION
// ================================================

void connectMQTT() {

  if (mqtt.connected() ||
      WiFi.status() != WL_CONNECTED) {
    return;
  }

  Serial.println("Connecting ThingsBoard...");

  if (mqtt.connect(
    "BIO-CURE-ESP32",
    TB_TOKEN,
    NULL
  )) {

    Serial.println("MQTT CONNECTED");

    mqtt.subscribe(SHARED_TOPIC);
    mqtt.subscribe(ATTRIBUTE_RESPONSE_TOPIC);

    publishClientAttributes();

    requestSharedAttributes();

  } else {

    Serial.print("MQTT ERROR: ");
    Serial.println(mqtt.state());
  }
}

// ================================================
// 27. TELEMETRY
// ================================================

void sendTelemetry() {

  if (!mqtt.connected()) {
    return;
  }

  JsonDocument doc;

  if (dhtValid) {

    doc["temperature"] = temperature;
    doc["humidity"] = humidity;
  }

  if (hx711Ready) {

    doc["weight"] = weight;
  }

  doc["rawWeight"] = rawWeight;

  doc["fanState"] = fanState;

  doc["tecState"] = tecState;
  doc["tecPWM"] = tecPWM;
  doc["tecMode"] = tecMode;

  doc["activeHumidity"] = activeHumidity;

  doc["tecOverTemperature"] =
    tecOverTemperature;

  doc["wifiRSSI"] = WiFi.RSSI();

  doc["mqttConnected"] = mqtt.connected();

  char payload[600];

  serializeJson(doc, payload);

  mqtt.publish(
    TELEMETRY_TOPIC,
    payload
  );
}

// ================================================
// 28. OLED DISPLAY
// ================================================

void updateOLED() {

  if (!oledReady) {
    return;
  }

  display.clearDisplay();

  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);

  display.setCursor(0, 0);

  display.println("BIO-CURE SYSTEM");

  display.drawLine(
    0, 10, 128, 10,
    SSD1306_WHITE
  );

  display.setCursor(0, 13);

  display.print("Temp: ");

  if (dhtValid) {
    display.print(temperature, 1);
    display.println(" C");
  } else {
    display.println("ERROR");
  }

  display.print("RH: ");

  if (dhtValid) {
    display.print(humidity, 1);
    display.println(" %");
  } else {
    display.println("ERROR");
  }

  display.print("Weight: ");

  if (hx711Ready) {
    display.print(weight, 1);
    display.println(" g");
  } else {
    display.println("ERROR");
  }

  display.print("Fan: ");
  display.println(fanState ? "ON" : "OFF");

  display.print("TEC: ");

  if (tecOverTemperature) {
    display.println("TEMP LIMIT");
  } else if (tecState) {
    display.print("ON ");
    display.print(tecPWM);
    display.println("%");
  } else {
    display.println("OFF");
  }

  if (WiFi.getMode() & WIFI_MODE_AP) {
    display.print("WiFi: ");
    display.println(WIFI_SETUP_SSID);
  } else {
    display.print("MQTT: ");
    display.println(mqtt.connected() ? "ONLINE" : "OFFLINE");
  }

  display.display();
}

// ================================================
// 29. SERIAL MONITOR
// ================================================

void printStatus() {

  Serial.println();
  Serial.println("========== BIO-CURE ==========");

  Serial.print("Temperature: ");
  Serial.println(temperature);

  Serial.print("Humidity: ");
  Serial.println(humidity);

  Serial.print("Weight: ");
  Serial.println(weight);

  Serial.print("Fan: ");
  Serial.println(fanState ? "ON" : "OFF");

  Serial.print("TEC: ");
  Serial.println(tecState ? "ON" : "OFF");

  Serial.print("TEC PWM: ");
  Serial.println(tecPWM);

  Serial.print("TEC Mode: ");
  Serial.println(tecMode);

  Serial.print("MQTT: ");
  Serial.println(mqtt.connected() ? "ONLINE" : "OFFLINE");

  Serial.println("==============================");
}

// ================================================
// 30. SETUP
// ================================================

void setup() {

  Serial.begin(115200);

  Serial.println();
  Serial.println("BIO-CURE ESP32 V3.0");

  // --------------------------------
  // HARDWARE OUTPUT INITIALIZATION
  // --------------------------------

  pinMode(RELAY_PIN, OUTPUT);

  // Relay Active HIGH, kondisi awal OFF
  digitalWrite(RELAY_PIN, LOW);

  // PWM TEC
  if (!ledcAttach(
    TEC_PWM_PIN,
    PWM_FREQUENCY,
    PWM_RESOLUTION
  )) {

    Serial.println("PWM INITIALIZATION FAILED!");

  }

  ledcWrite(TEC_PWM_PIN, 0);

  // --------------------------------
  // OLED
  // --------------------------------

  Wire.begin(
    OLED_SDA,
    OLED_SCL
  );

  oledReady = display.begin(
    SSD1306_SWITCHCAPVCC,
    0x3C
  );

  if (oledReady) {

    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);

    display.setCursor(0, 0);
    display.println("BIO-CURE");
    display.println("Initializing...");
    display.display();

    Serial.println("OLED READY");
  }

  // --------------------------------
  // DHT22
  // --------------------------------

  dht.begin();

  Serial.println("DHT22 INITIALIZED");

  // --------------------------------
  // HX711
  // --------------------------------

  scale.begin(
    HX711_DT,
    HX711_SCK
  );

  if (scale.wait_ready_timeout(5000)) {

    scale.set_scale(calibrationFactor);

    Serial.println("HX711 READY");

    Serial.println("Ensure Load Cell is empty.");

    scale.tare(20);

    hx711Ready = true;

    Serial.println("LOAD CELL TARE COMPLETE");

  } else {

    hx711Ready = false;

    Serial.println("HX711 NOT READY");
  }

  // --------------------------------
  // INITIAL SENSOR READ
  // --------------------------------

  readDHT();

  // --------------------------------
  // TIME
  // --------------------------------

  setupTime();

  // --------------------------------
  // MQTT
  // --------------------------------

  mqtt.setServer(
    TB_HOST,
    TB_PORT
  );

  mqtt.setCallback(mqttCallback);

  mqtt.setBufferSize(1024);

  mqtt.setKeepAlive(60);

  if (xTaskCreate(manageWiFi, "biocure-wifi", 8192, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("WIFI TASK INITIALIZATION FAILED");
  }

  Serial.println("BIO-CURE INITIALIZATION COMPLETE");
}

// ================================================
// 31. MAIN LOOP
// ================================================

void loop() {

  unsigned long now = millis();

  // --------------------------------
  // MQTT RECONNECT
  // --------------------------------

  if (WiFi.status() == WL_CONNECTED) {

    if (!mqtt.connected()) {

      if (now - mqttTimer >= RECONNECT_INTERVAL) {

        mqttTimer = now;

        connectMQTT();
      }

    } else {

      mqtt.loop();
    }
  }

  // --------------------------------
  // DHT22
  // --------------------------------

  if (now - sensorTimer >= SENSOR_INTERVAL) {

    sensorTimer = now;

    readDHT();

    automaticFanControl();

    automaticTECControl();
  }

  // --------------------------------
  // LOAD CELL
  // --------------------------------

  if (now - weightTimer >= WEIGHT_INTERVAL) {

    weightTimer = now;

    readLoadCell();
  }

  // --------------------------------
  // OLED
  // --------------------------------

  if (now - oledTimer >= OLED_INTERVAL) {

    oledTimer = now;

    updateOLED();

    printStatus();
  }

  // --------------------------------
  // TELEMETRY
  // --------------------------------

  if (now - telemetryTimer >= TELEMETRY_INTERVAL) {

    telemetryTimer = now;

    sendTelemetry();
  }
}
