// web/js/login.js — gerbang masuk dengan akun ThingsBoard.
import { el } from './ui.js';
import { icon } from './icons.js';
import { login, TbError } from './tb.js';

export function renderLogin(root, onSuccess) {
  const email = el('input', {
    id: 'login-email', type: 'email', autocomplete: 'username', required: true,
    placeholder: 'email akun ThingsBoard', spellcheck: 'false',
  });
  const pass = el('input', {
    id: 'login-password', type: 'password', autocomplete: 'current-password', required: true,
    placeholder: 'kata sandi',
  });
  const msg = el('p', { class: 'login-msg', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'btn primary block' }, icon('power'), 'Masuk');

  const form = el('form', { class: 'auth-form' },
    el('label', { class: 'field', for: 'login-email' },
      el('span', {}, 'Email ThingsBoard'), email),
    el('label', { class: 'field', for: 'login-password' },
      el('span', {}, 'Kata sandi'), pass),
    msg,
    submit,
    el('p', { class: 'hint' },
      'Pakai akun yang sama dengan login di thingsboard.cloud dan memiliki akses ke perangkat BIO-CURE.'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    msg.textContent = '';
    submit.disabled = true;
    submit.replaceChildren(icon('power'), 'Masuk…');
    try {
      await login(email.value.trim(), pass.value);
      await onSuccess();
    } catch (err) {
      msg.textContent = err instanceof TbError && err.status === 401
        ? 'Email atau kata sandi salah.'
        : `Gagal masuk: ${err.message}`;
    } finally {
      submit.disabled = false;
      submit.replaceChildren(icon('power'), 'Masuk');
    }
  });

  root.append(el('div', { class: 'auth-wrap' },
    el('section', { class: 'auth-card', 'aria-label': 'Masuk ke BIO-CURE' },
      el('div', { class: 'auth-brand' },
        el('span', { class: 'brand-mark' }, icon('fish')),
        el('div', {},
          el('div', { class: 'brand-name' }, 'BIO-CURE'),
          el('div', { class: 'brand-sub' }, 'Panel pengering'))),
      el('h1', {}, 'Masuk ke panel'),
      el('p', { class: 'lead' },
        'Pantau suhu, kelembapan, berat ikan, dan kendalikan kipas serta pemanas dari sini.'),
      form)));
}
