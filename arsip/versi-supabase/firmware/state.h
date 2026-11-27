// firmware/state.h — data bersama antar-modul firmware
#pragma once
#include <Arduino.h>
#include "control.h"

struct Reading {
  uint32_t ts = 0;          // detik epoch UTC (0 = jam belum tersinkron)
  float t = NAN, rh = NAN;  // °C, %
  float w = NAN;            // kg bersih setelah tare
  float v = NAN;            // V baterai
};

struct DeviceConfig {
  int version = 0;
  Mode fanMode = Mode::Auto;
  Mode tecMode = Mode::Auto;
  bool estop = false;
  bool batchActive = false;
  long batchId = 0;
  Thresholds th;
};

extern DeviceConfig cfg;      // konfigurasi terakhir dari server (disimpan di NVS)
extern CtrlState ctrl;        // keluaran control()
extern Reading last;          // pembacaan sensor terakhir
