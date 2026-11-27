// app/js/ui.js — helper DOM; teks selalu masuk lewat text node, jadi aman dari XSS
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  // flat(Infinity): array bersarang (mis. [[label, input], …] di formDialog) ikut diratakan.
  // Dengan flat() biasa, array dalam tertulis sebagai teks "[object HTMLLabelElement],…".
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

export function toast(text) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 4000);
}

// dialog konfirmasi memakai elemen <dialog> bawaan browser
export function confirmDialog(message, okText = 'Ya') {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'card' },
      el('p', {}, message),
      el('form', { method: 'dialog', class: 'row' },
        el('button', { value: 'cancel', class: 'btn' }, 'Batal'),
        el('button', { value: 'ok', class: 'btn primary' }, okText)));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'ok'); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// rows dari riwayat batch; Excel berbahasa Indonesia: buka lewat Data → From Text/CSV
export function downloadCsv(filename, rows) {
  const wib = (ts) => new Date(Date.parse(ts) + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const fix = (v, d) => (v == null || !Number.isFinite(+v) ? '' : String(+(+v).toFixed(d)));
  const lines = rows.map((r) => [wib(r.ts), fix(r.t, 1), fix(r.rh, 1), fix(r.w, 3), fix(r.fan_ratio, 2), fix(r.tec_ratio, 2)].join(','));
  const csv = ['waktu_wib,suhu_c,rh_persen,berat_kg,kipas_ratio,pemanas_ratio', ...lines].join('\n');
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// dialog form sederhana: fields = [{ name, label, type, value, step, min, max, required }]
// hasil: objek { name: value } atau null bila dibatalkan
export function formDialog(title, fields, okText = 'Simpan', validate = () => null) {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => {
      const tag = f.type === 'textarea' ? 'textarea' : 'input';
      return el(tag, {
        id: `fd-${f.name}`, name: f.name, type: tag === 'input' ? (f.type ?? 'text') : null,
        step: f.step, min: f.min, max: f.max, required: f.required, inputmode: f.type === 'number' ? 'decimal' : null,
      });
    });
    inputs.forEach((inp, i) => { inp.value = fields[i].value ?? ''; });
    const msg = el('p', { class: 'error', role: 'alert' });
    const form = el('form', { method: 'dialog', class: 'stack' },
      el('h2', {}, title),
      fields.map((f, i) => [el('label', { for: `fd-${f.name}` }, f.label), inputs[i]]),
      msg,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(); } }, 'Batal'),
        el('button', { type: 'submit', class: 'btn primary', value: 'ok' }, okText)));
    const dlg = el('dialog', { class: 'card' }, form);
    let result = null;
    form.addEventListener('submit', (e) => {
      const values = Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value]));
      const err = validate(values);
      if (err) { e.preventDefault(); msg.textContent = err; return; }
      result = values;
    });
    dlg.addEventListener('close', () => { resolve(result); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// dialog dengan beberapa pilihan: choices = [{ value, label, class }]; hasil: value atau null
export function choiceDialog(message, choices) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'card' },
      el('p', {}, message),
      el('form', { method: 'dialog', class: 'row wrap' },
        el('button', { value: '', class: 'btn' }, 'Kembali'),
        choices.map((c) => el('button', { value: c.value, class: `btn ${c.class ?? ''}` }, c.label))));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue || null); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// lembar pilihan ala aplikasi HP: tombol bertumpuk penuh + Batal. actions = [{ value, label, icon?, danger? }]
export function actionSheet(title, actions, iconFn = null) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'card sheet' },
      el('p', { class: 'sheet-title' }, title),
      el('form', { method: 'dialog', class: 'sheet-actions' },
        actions.map((a) => el('button', { value: a.value, class: `btn block${a.danger ? ' danger' : ''}${a.primary ? ' primary' : ''}` },
          a.icon && iconFn ? iconFn(a.icon) : null, a.label)),
        el('button', { value: '', class: 'btn block ghost' }, 'Batal')));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue || null); dlg.remove(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });   // ketuk di luar = batal
    document.body.append(dlg);
    dlg.showModal();
  });
}
