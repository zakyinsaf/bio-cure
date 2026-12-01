// web/js/ui.js — helper DOM kecil. Teks selalu masuk sebagai text node.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.setAttribute('style', value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'checked' || key === 'disabled' || key === 'hidden') node[key] = Boolean(value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

let toastTimer = null;
export function toast(text, { tone = 'neutral', timeout = 3800 } = {}) {
  const box = document.getElementById('toast');
  if (!box) return;
  box.textContent = text;
  box.dataset.tone = tone;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), timeout);
}

export function confirmDialog(message, { ok = 'Ya', cancel = 'Batal', danger = false } = {}) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'dialog' },
      el('p', { class: 'dialog-text' }, message),
      el('div', { class: 'dialog-actions' },
        el('button', { class: 'btn ghost', type: 'button', onclick: () => { dlg.close(); resolve(false); } }, cancel),
        el('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'button', onclick: () => { dlg.close(); resolve(true); } }, ok)));
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) { dlg.close(); resolve(false); } });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// Drawer dari kanan untuk notifikasi / detail.
export function drawer(title, content, { onClose } = {}) {
  const body = el('div', { class: 'drawer-body' }, content);
  const dlg = el('dialog', { class: 'drawer' },
    el('header', { class: 'drawer-head' },
      el('h2', {}, title),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Tutup', onclick: () => dlg.close() }, '×')),
    body);
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
  return { close: () => dlg.close(), body };
}

export function iconButton(name, label, onClick, cls = '') {
  const btn = el('button', { class: `icon-btn ${cls}`, type: 'button', 'aria-label': label, title: label, onclick: onClick });
  return btn;
}

export function sectionHead(title, sub = null, action = null) {
  return el('div', { class: 'section-head' },
    el('div', {},
      el('h2', { class: 'section-title' }, title),
      sub ? el('p', { class: 'section-sub' }, sub) : null),
    action);
}
