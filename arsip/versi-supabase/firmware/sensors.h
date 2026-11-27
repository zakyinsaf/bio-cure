// firmware/sensors.h — DHT22, HX711 + load cell, ADC baterai
#pragma once
#include "state.h"

void sensorsBegin();
void sensorsRead(Reading& r);           // isi t, rh, w, v (NAN bila gagal)
bool sensorsTare();                     // scale.tare(20) + simpan offset ke NVS
bool sensorsCalibrate(float knownGram); // faktor skala dari beban acuan, simpan ke NVS
