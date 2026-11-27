// firmware/display.cpp — OLED SSD1306 128×64 di I2C 0x3C (SDA 21, SCL 22)
#include "display.h"
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

static Adafruit_SSD1306 oled(128, 64, &Wire, -1);
static bool ok = false;

void displayBegin() {
  Wire.begin(21, 22);
  ok = oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (!ok) return;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(2);
  oled.setCursor(4, 20);
  oled.print("BIO-CURE");
  oled.display();
}

static void printNum(float v, int digits, const char* unit) {
  if (isnan(v)) oled.print("--");
  else oled.print(v, digits);
  oled.print(unit);
}

void displayUpdate(const Reading& r, const CtrlState& s, const DeviceConfig& c, bool wifi, bool synced, int buffered) {
  if (!ok) return;
  oled.clearDisplay();
  oled.setTextSize(1);

  // baris status
  oled.setCursor(0, 0);
  oled.print(wifi ? "WiFi" : "----");
  oled.print(synced ? " " : "*");                   // * = jam belum tersinkron
  if (buffered > 0) { oled.print(" buf:"); oled.print(buffered); }
  oled.setCursor(92, 0);
  printNum(r.v, 1, "V");

  // berat besar
  oled.setTextSize(2);
  oled.setCursor(0, 14);
  printNum(r.w, 3, "kg");

  oled.setTextSize(1);
  oled.setCursor(0, 34);
  printNum(r.t, 1, "C  ");
  printNum(r.rh, 0, "%");

  oled.setCursor(0, 45);
  oled.print("Kipas:");
  oled.print(s.fan ? "ON " : "off");
  oled.print(" TEC:");
  oled.print(s.tec ? "ON" : "off");

  oled.setCursor(0, 56);
  if (c.estop) oled.print("!! DARURAT !!");
  else if (c.batchActive) { oled.print("Batch #"); oled.print(c.batchId); }
  else oled.print("Tanpa batch");

  oled.display();
}
