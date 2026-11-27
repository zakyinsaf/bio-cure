// app/js/icons.js — ikon garis sederhana 24×24; warnanya mengikuti teks (currentColor)
// Isi SVG di sini konstan (bukan data pengguna), jadi aman dipasang lewat innerHTML.
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-5.5h4V20"/>',
  layers: '<path d="M12 3 21 8l-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
  history: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4l2-2z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  fish: '<path d="M2.5 12c2.6-4.3 7.6-6 12-3.6L19 5.5v13l-4.5-2.9C10.1 18 5.1 16.3 2.5 12z"/><circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none"/>',
  thermo: '<path d="M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 10v6"/>',
  drop: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/>',
  fan: '<circle cx="12" cy="12" r="1.6"/><path d="M12 10.4C11 6 12.5 3 15 3.5c2.2.4 1.8 3.6-1.4 6.2"/><path d="M13.6 12.6c3.4 3 3.9 6.4 1.6 7.3-2.1.8-3.6-2.1-2.9-6.1"/><path d="M10.6 12.8c-4.3 1.4-7.4.2-7.1-2.3.3-2.2 3.5-2.3 6.6.2"/>',
  flame: '<path d="M12 3c.8 3.2 5 5.2 5 10a5 5 0 0 1-10 0c0-2.7 1.6-4 2.2-5.8C10.6 8.6 11 10 11 11c1.4-1.7 1.6-4.6 1-8z"/>',
  battery: '<rect x="2.5" y="7" width="17" height="10" rx="2.5"/><path d="M22 11v2"/><path d="M6 10.5v3M9.5 10.5v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  auto: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  trendDown: '<path d="m3 7 6 6 4-4 8 8"/><path d="M21 11v6h-6"/>',
  trendUp: '<path d="m3 17 6-6 4 4 8-8"/><path d="M21 13V7h-6"/>',
  flat: '<path d="M3 12h15"/><path d="m15 8 4 4-4 4"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/>',
  dots: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.8 10.6c.6.6.8 1.3.8 2.4h6c0-1.1.2-1.8.8-2.4A6 6 0 0 0 12 3z"/>',
  wifi: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.3a10 10 0 0 1 14 0M8.5 15.7a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1" fill="currentColor"/>',
  wifiOff: '<path d="M3 3l18 18"/><path d="M8.5 15.7a5 5 0 0 1 6-.8M5 12.3a10 10 0 0 1 4.3-2.6M15.5 10a10 10 0 0 1 3.5 2.3M2 8.8a15 15 0 0 1 4.6-3M11 4.1A15 15 0 0 1 22 8.8"/><circle cx="12" cy="19" r="1" fill="currentColor"/>',
  stop: '<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z"/><path d="M9 9l6 6M15 9l-6 6"/>',
  alert: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="m6 7 1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  scale: '<path d="M12 4v16M6 20h12"/><path d="M5 7h14"/><path d="m5 7-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
  restart: '<path d="M20 12a8 8 0 1 1-2.3-5.7L20 8.5"/><path d="M20 3.5v5h-5"/>',
  logout: '<path d="M14 4h5v16h-5"/><path d="m9 8-4 4 4 4"/><path d="M5 12h10"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  cpu: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9.5 3v4M14.5 3v4M9.5 17v4M14.5 17v4M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.6-2.1-.5-1.3.4-2.4 1.7-2.4H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor"/><circle cx="10.5" cy="7" r="1.2" fill="currentColor"/><circle cx="15" cy="7.5" r="1.2" fill="currentColor"/>',
};

// gambar besar untuk tampilan kosong (viewBox 120×90)
const ART = {
  rack: '<circle cx="97" cy="19" r="10" fill="var(--warn)" stroke="none" opacity=".9"/>'
    + '<path d="M97 3v3M97 32v3M81 19h3M110 19h3M85.7 7.7l2.1 2.1M106.2 28.2l2.1 2.1M85.7 30.3l2.1-2.1M106.2 9.8l2.1-2.1" stroke="var(--warn)" opacity=".7"/>'
    + '<path d="M12 42 56 18l44 24"/><path d="M19 38.5V80h74V38.5"/>'
    + '<path d="M27 56h58M27 69h58" stroke-dasharray="3 5" opacity=".7"/>'
    + '<path d="M38 50.5c3.4-4.2 9.7-5.4 14.3-1.9l3.7-2.7v8.2l-3.7-2.7c-4.6 3.5-10.9 2.3-14.3-.9z" opacity=".55"/>'
    + '<path d="M58 63.5c3.4-4.2 9.7-5.4 14.3-1.9l3.7-2.7v8.2l-3.7-2.7c-4.6 3.5-10.9 2.3-14.3-.9z" opacity=".35"/>',
};

function svg(markup, viewBox, cls, strokeWidth) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('fill', 'none');
  node.setAttribute('stroke', 'currentColor');
  node.setAttribute('stroke-width', strokeWidth);
  node.setAttribute('stroke-linecap', 'round');
  node.setAttribute('stroke-linejoin', 'round');
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('focusable', 'false');
  if (cls) node.setAttribute('class', cls);
  node.innerHTML = markup;
  return node;
}

export const icon = (name, cls = '') => svg(P[name] ?? P.dots, '0 0 24 24', cls, '2');
export const art = (name, cls = 'art') => svg(ART[name] ?? '', '0 0 120 90', cls, '2.5');
