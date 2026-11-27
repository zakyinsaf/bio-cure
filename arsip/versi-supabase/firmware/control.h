// firmware/control.h — logika kontrol kipas exhaust & TEC (dipanggil tiap 5 detik)
#pragma once
#include <math.h>

struct Thresholds {
  float tecOn = 35, tecOff = 40;               // °C
  float fanTempOn = 55, fanTempOff = 50;       // °C
  float fanRhOn = 65, fanRhOff = 55;           // %
  float fanRhMinTemp = 35;                     // °C
  float tSafe = 65;                            // °C
  float vCut = 11.9f, vResume = 12.3f;         // V
};

enum class Mode { Auto, On, Off };

struct CtrlState {
  // latch histeresis
  bool hot = false, humid = false, heat = false, batLock = false;
  // keluaran
  bool fan = false, tec = false;
  const char* fanWhy = "idle";
  const char* tecWhy = "no_batch";
};

inline void control(CtrlState& s, float t, float rh, float v, const Thresholds& th,
                    Mode fanMode, Mode tecMode, bool estop, bool batchActive) {
  if (isnan(t) || isnan(rh)) {                 // DHT22 gagal dibaca → mode aman
    s.tec = false; s.tecWhy = estop ? "estop" : "sensor_error";
    s.fan = !estop; s.fanWhy = estop ? "estop" : "sensor_error";
    return;
  }

  // 1) perbarui latch histeresis (di semua mode, supaya kembali ke Auto tetap konsisten)
  if (t >= th.fanTempOn) s.hot = true;
  else if (t <= th.fanTempOff) s.hot = false;

  if (rh >= th.fanRhOn && t >= th.fanRhMinTemp) s.humid = true;
  else if (rh <= th.fanRhOff || t < th.fanRhMinTemp) s.humid = false;

  if (t <= th.tecOn) s.heat = true;
  else if (t >= th.tecOff) s.heat = false;

  if (!s.batLock && v < th.vCut) s.batLock = true;
  else if (s.batLock && v >= th.vResume) s.batLock = false;

  const bool overSafe = t >= th.tSafe;

  // 2) kipas exhaust
  if (estop)                     { s.fan = false; s.fanWhy = "estop"; }
  else if (overSafe)             { s.fan = true;  s.fanWhy = "safety"; }
  else if (fanMode == Mode::On)  { s.fan = true;  s.fanWhy = "manual_on"; }
  else if (fanMode == Mode::Off) { s.fan = false; s.fanWhy = "manual_off"; }
  else if (s.hot)                { s.fan = true;  s.fanWhy = "temp_high"; }
  else if (s.humid)              { s.fan = true;  s.fanWhy = "rh_high"; }
  else                           { s.fan = false; s.fanWhy = "idle"; }

  // 3) pemanas TEC
  if (estop)                     { s.tec = false; s.tecWhy = "estop"; }
  else if (overSafe)             { s.tec = false; s.tecWhy = "temp_safe"; }
  else if (s.batLock)            { s.tec = false; s.tecWhy = "battery_low"; }
  else if (tecMode == Mode::Off) { s.tec = false; s.tecWhy = "manual_off"; }
  else if (tecMode == Mode::On)  { s.tec = true;  s.tecWhy = "manual_on"; }
  else if (!batchActive)         { s.tec = false; s.tecWhy = "no_batch"; }
  else if (s.hot)                { s.tec = false; s.tecWhy = "fan_hot"; }
  else if (s.heat)               { s.tec = true;  s.tecWhy = "temp_low"; }
  else                           { s.tec = false; s.tecWhy = "temp_ok"; }
}
