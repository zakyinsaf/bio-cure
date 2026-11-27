// firmware/display.h — OLED SSD1306 128×64
#pragma once
#include "state.h"

void displayBegin();
void displayUpdate(const Reading& r, const CtrlState& s, const DeviceConfig& c, bool wifi, bool synced, int buffered);
