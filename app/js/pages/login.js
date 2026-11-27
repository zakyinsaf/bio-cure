// app/js/pages/login.js — masuk dengan akun ThingsBoard (email & kata sandi yang sama dengan thingsboard.cloud)
import { login, TbError } from '../tb.js';
import { initStore } from '../store.js';
import { el } from '../ui.js';
import { icon } from '../icons.js';

export function renderLogin(root) {
  const email = el('input', { id: 'email', type: 'email', autocomplete: 'username', required: true, placeholder: 'email akun ThingsBoard' });
  const pass = el('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const msg = el('p', { class: 'error', role: 'alert' });
  const submit = el('button', { type: 'submit', class: 'btn primary block' }, 'Masuk');
  const form = el('form', { class: 'card' },
    el('div', { class: 'field' }, el('label', { for: 'email' }, 'Email'), email),
    el('div', { class: 'field' }, el('label', { for: 'password' }, 'Kata sandi'), pass),
    msg, submit,
    el('p', { class: 'meta' }, 'Pakai akun ThingsBoard yang memiliki perangkat BIO-CURE (sama dengan login di thingsboard.cloud).'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.disabled) return;                 // cegah klik ganda
    msg.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Masuk…';
    try {
      await login(email.value.trim(), pass.value);
      await initStore();
      location.hash = '#/dashboard';
    } catch (err) {
      msg.textContent = err instanceof TbError && err.status === 401
        ? 'Email atau kata sandi salah.'
        : `Gagal masuk: ${err.message}`;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Masuk';
    }
  });
  root.append(
    el('section', { class: 'login-hero' },
      el('span', { class: 'brand' }, icon('fish')),
      el('h2', {}, 'Selamat datang'),
      el('p', { class: 'lead' }, 'Masuk untuk memantau ikan asin yang sedang dikeringkan di BIO-CURE.')),
    form);
}
