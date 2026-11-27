-- supabase/seed.sql — perangkat, kunci perangkat, dan jenis produk awal
insert into public.devices (id, name) values ('biocure-01', 'BIO-CURE Kelompok 8');

insert into public.device_secrets (device_id, device_key)
values ('biocure-01', gen_random_uuid()::text)
returning device_key;                                   -- salin nilai ini ke firmware/config.h

insert into public.products (name, ka_awal, ka_target, note) values
  ('Ikan Asin Teri',  75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Belah', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Rebon', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven'),
  ('Ikan Asin Gabus', 75, 40, 'KA awal masih perkiraan; ukur dengan metode oven');

-- Telegram (opsional): token dari @BotFather, chat_id dari getUpdates
-- insert into public.app_secrets (key, value) values
--   ('telegram_token', '123456789:ABC-isi-token-bot'),
--   ('telegram_chat_id', '123456789');

-- cek perangkat offline tiap menit (setelah pg_cron aktif)
-- select cron.schedule('biocure-cek-offline', '* * * * *', 'select public.check_offline()');
