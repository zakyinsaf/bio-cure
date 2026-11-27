// app/js/condition.js — menerjemahkan angka sensor menjadi kondisi ikan & ruang yang mudah dipahami
import { fmtNum } from './format.js';

export const SEMI_DRY_KA = 60;   // SNI 3461:2013: produk setengah kering, kadar air maks. 60%

export const COLD_C = 35;        // di bawah ini ruang dianggap terlalu dingin untuk mengeringkan

// ambang bawaan (sama dengan firmware); nilai sebenarnya dari atribut shared ThingsBoard
export const DEFAULT_TH = {
  humidityOn: 65, humidityOff: 55, humidityMinTemp: 35, tempOn: 55, tempOff: 50, tempSafe: 65,
  tec_on: COLD_C,                 // dipakai drying.js untuk status "tertunda" (ruang dingin)
};

// gabungkan atribut shared perangkat dengan nilai bawaan
export const thresholdsOf = (device) => ({ ...DEFAULT_TH, ...(device?.shared ?? {}), tec_on: COLD_C });

// tahap kondisi ikan dari kadar air (% basis basah)
export function stageOf(ka, kaTarget) {
  if (ka == null || !Number.isFinite(ka)) return null;
  if (ka <= kaTarget) return { code: 'dry', label: 'Kering' };
  if (kaTarget < SEMI_DRY_KA && ka <= SEMI_DRY_KA) return { code: 'semi', label: 'Setengah kering' };
  return { code: 'wet', label: 'Masih basah' };
}

// judul, penjelasan, dan saran untuk tiap status batch (tabel 6.3 README) dalam bahasa sehari-hari
export function conditionText(a, batch, last, th) {
  const target = fmtNum(+batch.ka_target, 0);
  switch (a.status) {
    case 'done': {
      // target pernah tercapai, tapi ikan bisa menyerap lembap lagi bila dibiarkan di udara lembap
      const wetAgain = a.kaNow != null && a.kaNow > +batch.ka_target + 1;
      return {
        title: 'Ikan sudah kering!',
        body: wetAgain
          ? `Target ≤ ${target}% sudah tercapai, tapi kadar air naik lagi ke ${fmtNum(a.kaNow, 0)}% karena udara lembap.`
          : `Kadar air sudah mencapai target ≤ ${target}%. Ikan siap diangkat dari rak.`,
        tip: wetAgain
          ? 'Segera angkat ikan supaya tidak makin lembap, lalu tekan "Selesai, angkat ikan".'
          : 'Setelah ikan diangkat, tekan "Selesai, angkat ikan" supaya alat siap untuk batch berikutnya.',
      };
    }
    case 'drying': {
      const g = a.rateKgH != null ? Math.round(-a.rateKgH * 1000) : null;
      return {
        title: 'Ikan sedang mengering',
        body: g > 0 ? `Berat turun sekitar ${g} g per jam. Pengeringan berjalan baik.` : 'Berat terus turun. Pengeringan berjalan baik.',
        tip: null,
      };
    }
    case 'slow':
      return {
        title: 'Pengeringan melambat',
        body: 'Berat hampir tidak berubah, padahal suhu dan kelembapan ruang sebenarnya mendukung.',
        tip: 'Cek susunan ikan: jangan bertumpuk, dan pastikan udara bisa mengalir di sela-sela ikan.',
      };
    case 'paused': {
      const cold = last && Number.isFinite(+last.t) && +last.t < COLD_C + 3;
      return {
        title: 'Pengeringan sedang tertunda',
        body: cold
          ? 'Ruang pengering masih terlalu dingin untuk menguapkan air dari ikan.'
          : 'Udara di ruang pengering terlalu lembap, jadi air dari ikan sulit menguap.',
        tip: 'Wajar terjadi malam hari atau saat mendung. Pengeringan lanjut sendiri saat matahari kembali.',
      };
    }
    case 'absorbing':
      return {
        title: 'Ikan menyerap lembap',
        body: 'Berat ikan naik karena garam pada ikan menarik uap air dari udara yang lembap.',
        tip: 'Kipas otomatis membuang udara lembap saat ruang cukup hangat. Pastikan kotak tertutup rapat saat hujan.',
      };
    default:
      return {
        title: 'Baru mulai, data sedang dikumpulkan',
        body: 'Kondisi dan perkiraan waktu selesai muncul setelah sekitar 25 menit.',
        tip: null,
      };
  }
}

export function tempLevel(t, th) {
  if (t == null || !Number.isFinite(+t)) return null;
  if (t >= th.tempSafe) return { label: 'Terlalu panas', tone: 'crit' };
  if (t >= th.tempOn) return { label: 'Panas, kipas membuang panas', tone: 'serious' };
  if (t > COLD_C) return { label: 'Hangat, pas', tone: 'good' };
  return { label: 'Dingin', tone: 'info' };
}

export function rhLevel(rh, th) {
  if (rh == null || !Number.isFinite(+rh)) return null;
  if (rh >= th.humidityOn) return { label: 'Lembap', tone: 'warn' };
  if (rh > th.humidityOff) return { label: 'Agak lembap', tone: 'neutral' };
  return { label: 'Kering, bagus', tone: 'good' };
}
