// firmware/ingest.h — kirim telemetri ke Supabase, buffer LittleFS, konfigurasi & perintah
#pragma once
#include "state.h"

void ingestBegin();                          // LittleFS + muat konfigurasi terakhir dari NVS
void ingestTick(const Reading& r, const CtrlState& s);   // dipanggil tiap SEND_EVERY_MS
uint32_t nowEpoch();                         // detik epoch UTC, 0 bila jam belum tersinkron
int bufferedCount();                         // jumlah baris di /buf.jsonl
