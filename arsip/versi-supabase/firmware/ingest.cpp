// firmware/ingest.cpp — kirim telemetri, terima konfigurasi + perintah, buffer saat WiFi putus
#include "ingest.h"
#include "config.h"
#include "sensors.h"
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <time.h>

#define FW_VERSION "0.1.0"
static const char* BUF = "/buf.jsonl";
static const char* BUF_TMP = "/buf.tmp";
static const int MAX_PER_POST = 50;          // data buffer + data terbaru

static Preferences nvs;
static int bufLines = 0;
static String acks = "[]";                   // ack perintah untuk kiriman berikutnya
static bool rebootAfterSend = false;
static uint32_t serverEpoch = 0;             // cadangan bila NTP belum tersinkron
static uint32_t serverEpochAtMs = 0;

// ---------------- waktu ----------------
uint32_t nowEpoch() {
  const time_t t = time(nullptr);
  if (t > 1700000000) return (uint32_t)t;
  if (serverEpoch) return serverEpoch + (millis() - serverEpochAtMs) / 1000;
  return 0;
}

// ---------------- konfigurasi (NVS) ----------------
static Mode parseMode(const char* m) {
  if (m && !strcmp(m, "on")) return Mode::On;
  if (m && !strcmp(m, "off")) return Mode::Off;
  return Mode::Auto;
}

static void applyConfig(JsonObjectConst c) {
  cfg.version = c["version"] | cfg.version;
  cfg.fanMode = parseMode(c["fan_mode"] | "auto");
  cfg.tecMode = parseMode(c["tec_mode"] | "auto");
  cfg.estop = c["estop"] | false;
  cfg.batchActive = c["batch_active"] | false;
  cfg.batchId = c["batch_id"] | 0L;
  JsonObjectConst t = c["thresholds"];
  Thresholds& th = cfg.th;
  th.tecOn = t["tec_on"] | th.tecOn;
  th.tecOff = t["tec_off"] | th.tecOff;
  th.fanTempOn = t["fan_temp_on"] | th.fanTempOn;
  th.fanTempOff = t["fan_temp_off"] | th.fanTempOff;
  th.fanRhOn = t["fan_rh_on"] | th.fanRhOn;
  th.fanRhOff = t["fan_rh_off"] | th.fanRhOff;
  th.fanRhMinTemp = t["fan_rh_min_temp"] | th.fanRhMinTemp;
  th.tSafe = t["t_safe"] | th.tSafe;
  th.vCut = t["v_cut"] | th.vCut;
  th.vResume = t["v_resume"] | th.vResume;
}

static void loadConfig() {
  nvs.begin("cfg", false);
  const String saved = nvs.getString("json", "");
  if (saved.length()) {
    JsonDocument doc;
    if (!deserializeJson(doc, saved)) applyConfig(doc.as<JsonObjectConst>());
  }
}

// ---------------- buffer LittleFS ----------------
static int countLines() {
  File f = LittleFS.open(BUF, "r");
  if (!f) return 0;
  int n = 0;
  while (f.available()) if (f.read() == '\n') n++;
  f.close();
  return n;
}

static void dropHead(int n) {                // hapus n baris tertua
  if (n <= 0) return;
  File in = LittleFS.open(BUF, "r");
  if (!in) { bufLines = 0; return; }
  File out = LittleFS.open(BUF_TMP, "w");
  int skipped = 0, kept = 0;
  while (in.available()) {
    String line = in.readStringUntil('\n');
    if (!line.length()) continue;
    if (skipped < n) { skipped++; continue; }
    out.print(line); out.print('\n'); kept++;
  }
  in.close(); out.close();
  LittleFS.remove(BUF);
  LittleFS.rename(BUF_TMP, BUF);
  bufLines = kept;
}

static void bufAppend(const String& line) {
  File f = LittleFS.open(BUF, "a");
  if (!f) return;
  f.print(line); f.print('\n');
  f.close();
  bufLines++;
  if (bufLines > BUFFER_MAX + 100) dropHead(bufLines - BUFFER_MAX);   // pangkas sesekali saja
}

static int readHead(int n, String& joined) { // baris tertua, digabung dengan koma
  File f = LittleFS.open(BUF, "r");
  if (!f) return 0;
  int got = 0;
  while (f.available() && got < n) {
    String line = f.readStringUntil('\n');
    if (!line.length()) continue;
    if (got) joined += ',';
    joined += line;
    got++;
  }
  f.close();
  return got;
}

int bufferedCount() { return bufLines; }

void ingestBegin() {
  if (!LittleFS.begin(true)) Serial.println("LittleFS gagal");
  bufLines = countLines();
  loadConfig();
}

// ---------------- JSON ----------------
static void addNum(String& s, const char* key, float v, int digits) {
  s += ",\""; s += key; s += "\":";
  if (isnan(v)) s += "null"; else s += String(v, digits);
}

static String readingJson(const Reading& r, const CtrlState& st) {
  String s = "{\"ts\":"; s += r.ts;
  addNum(s, "t", r.t, 1);
  addNum(s, "rh", r.rh, 1);
  addNum(s, "w", r.w, 3);
  addNum(s, "v", r.v, 2);
  s += ",\"fan\":"; s += st.fan ? 1 : 0;
  s += ",\"tec\":"; s += st.tec ? 1 : 0;
  s += ",\"fan_why\":\""; s += st.fanWhy; s += '"';
  s += ",\"tec_why\":\""; s += st.tecWhy; s += '"';
  s += ",\"cfg\":"; s += cfg.version;
  s += '}';
  return s;
}

// ---------------- HTTP ----------------
static bool postIngest(const String& body, JsonDocument& resp) {
  WiFiClientSecure client;
  client.setInsecure();                       // prototipe; versi akhir: client.setCACert(ROOT_CA)
  HTTPClient http;
  http.begin(client, String(SUPABASE_URL) + "/rest/v1/rpc/ingest");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);
  http.setTimeout(10000);
  const int code = http.POST(body);
  bool ok = false;
  if (code == 200) ok = !deserializeJson(resp, http.getString());
  else Serial.printf("ingest HTTP %d: %s\n", code, http.getString().c_str());
  http.end();
  return ok;
}

static void handleCommands(JsonArrayConst cmds) {
  JsonDocument out;
  JsonArray arr = out.to<JsonArray>();
  for (JsonObjectConst c : cmds) {
    const long id = c["id"] | 0L;
    const char* type = c["type"] | "";
    const char* result = "unknown";
    if (!strcmp(type, "tare")) {
      result = cfg.batchActive ? "busy" : (sensorsTare() ? "ok" : "error");
    } else if (!strcmp(type, "calibrate")) {
      result = sensorsCalibrate(c["payload"]["known_g"] | 0.0f) ? "ok" : "error";
    } else if (!strcmp(type, "reboot")) {
      result = "ok";
      rebootAfterSend = true;                 // restart setelah ack terkirim
    }
    JsonObject a = arr.add<JsonObject>();
    a["id"] = id;
    a["result"] = result;
    Serial.printf("perintah #%ld %s → %s\n", id, type, result);
  }
  acks = "";
  serializeJson(out, acks);
}

void ingestTick(const Reading& r, const CtrlState& st) {
  // data hanya dicatat bila jam sudah benar
  const bool hasReading = r.ts != 0;
  const String current = hasReading ? readingJson(r, st) : String();

  if (WiFi.status() != WL_CONNECTED) {
    if (hasReading) bufAppend(current);
    return;
  }

  String readings;
  const int fromBuf = readHead(hasReading ? MAX_PER_POST - 1 : MAX_PER_POST, readings);
  if (hasReading) { if (fromBuf) readings += ','; readings += current; }

  String body = "{\"p_device_id\":\"" DEVICE_ID "\",\"p_device_key\":\"" DEVICE_KEY "\",\"p_readings\":[";
  body += readings;
  body += "],\"p_acks\":"; body += acks;
  body += ",\"p_meta\":{\"ip\":\""; body += WiFi.localIP().toString();
  body += "\",\"rssi\":"; body += (int)WiFi.RSSI();   // int8_t → int, supaya tertulis sebagai angka
  body += ",\"fw\":\"" FW_VERSION "\",\"uptime\":"; body += millis() / 1000;
  body += "}}";

  JsonDocument resp;
  if (!postIngest(body, resp)) {
    if (hasReading) bufAppend(current);      // coba lagi 30 detik kemudian
    return;
  }
  dropHead(fromBuf);                          // data buffer sudah tersimpan di server
  acks = "[]";
  if (rebootAfterSend) { delay(200); ESP.restart(); }

  if (resp["server_time"].is<uint32_t>()) {
    serverEpoch = resp["server_time"];
    serverEpochAtMs = millis();
  }

  JsonObjectConst c = resp["config"];
  if (!c.isNull()) {
    const int v = c["version"] | 0;
    const bool batch = c["batch_active"] | false;
    const long batchId = c["batch_id"] | 0L;
    if (v != cfg.version || batch != cfg.batchActive || batchId != cfg.batchId) {
      applyConfig(c);
      String json;
      serializeJson(c, json);
      nvs.putString("json", json);           // dipakai lagi setelah restart tanpa internet
      Serial.printf("konfigurasi v%d diterapkan\n", cfg.version);
    }
  }
  handleCommands(resp["commands"].as<JsonArrayConst>());
}
