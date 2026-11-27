// app/js/config.js — alamat ThingsBoard & ID perangkat.
// Tidak ada kunci rahasia di sini: anggota masuk dengan akun ThingsBoard, lalu aplikasi memakai token login.
// JANGAN menaruh API key (tb_…) atau access token perangkat di file aplikasi web.
export const TB_URL = 'https://thingsboard.cloud';                 // ThingsBoard Cloud (sesuai mqtt.thingsboard.cloud)
export const DEVICE_ID = '00d86960-e516-11f1-8e11-2108febb02be';   // Device ID perangkat BIO-CURE-ESP32
