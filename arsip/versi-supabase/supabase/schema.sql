-- supabase/schema.sql — skema BIO-CURE (jalankan sekali di SQL Editor)

create extension if not exists pg_net;      -- kirim notifikasi Telegram dari database

-- ============ Tabel ============

create table public.devices (
  id              text primary key,                 -- contoh: 'biocure-01'
  name            text not null default 'BIO-CURE',
  last_seen       timestamptz,
  online          boolean not null default false,
  ip              text,
  rssi            int,
  fw              text,
  uptime_s        bigint,
  -- konfigurasi yang diinginkan aplikasi; dikirim ke ESP32 di setiap respons ingest
  fan_mode        text not null default 'auto' check (fan_mode in ('auto', 'on', 'off')),
  tec_mode        text not null default 'auto' check (tec_mode in ('auto', 'on', 'off')),
  estop           boolean not null default false,
  thresholds      jsonb not null default '{
    "tec_on": 35, "tec_off": 40,
    "fan_temp_on": 55, "fan_temp_off": 50,
    "fan_rh_on": 65, "fan_rh_off": 55, "fan_rh_min_temp": 35,
    "t_safe": 65, "v_cut": 11.9, "v_resume": 12.3
  }'::jsonb,
  config_version  int not null default 1,           -- naik otomatis saat konfigurasi berubah
  applied_config  int                               -- versi yang terakhir dilaporkan ESP32
);

-- kunci perangkat dipisah supaya tidak pernah terbaca dari aplikasi
create table public.device_secrets (
  device_id   text primary key references public.devices (id) on delete cascade,
  device_key  text not null
);

create table public.products (
  id          bigint generated always as identity primary key,
  name        text not null,
  ka_awal     numeric(4, 1) not null check (ka_awal between 40 and 95),   -- % basis basah
  ka_target   numeric(4, 1) not null check (ka_target between 5 and 70),
  note        text,
  created_at  timestamptz not null default now(),
  check (ka_target < ka_awal)
);

create table public.batches (
  id            bigint generated always as identity primary key,
  device_id     text not null references public.devices (id),
  product_id    bigint references public.products (id) on delete set null,
  product_name  text not null,                    -- salinan, riwayat aman walau produk dihapus
  ka_awal       numeric(4, 1) not null,
  ka_target     numeric(4, 1) not null,
  w0            numeric(7, 3) check (w0 > 0),     -- kg; ditimbang saat batch dimulai (kosong selama antre)
  w_target      numeric(7, 3) generated always as
                  (round(w0 * (1 - ka_awal / 100) / (1 - ka_target / 100), 3)) stored,
  -- planned = menunggu di antrean, running = sedang dikeringkan (maks. 1 per alat)
  status        text not null default 'planned'
                  check (status in ('planned', 'running', 'done', 'cancelled')),
  created_at    timestamptz not null default now(),   -- urutan antrean
  started_at    timestamptz,                          -- diisi trigger saat status menjadi running
  reached_at    timestamptz,
  ended_at      timestamptz,                          -- diisi trigger saat status menjadi done/cancelled
  note          text,
  check (ka_target < ka_awal),
  constraint batches_started_check
    check (status in ('planned', 'cancelled') or (w0 is not null and started_at is not null))
);
-- satu perangkat hanya boleh punya satu batch berjalan; batch lain menunggu di antrean
create unique index batches_one_running on public.batches (device_id) where status = 'running';
create index batches_queue on public.batches (device_id, created_at) where status = 'planned';

-- waktu mulai & selesai memakai jam server (bukan jam HP), supaya data sensor masuk ke batch yang benar
create or replace function public.batch_times()
returns trigger language plpgsql as $$
begin
  if new.status = 'running' and (tg_op = 'INSERT' or old.status is distinct from 'running') then
    new.started_at := now();
    new.reached_at := null;
  end if;
  if new.status in ('done', 'cancelled') and new.ended_at is null then
    new.ended_at := now();
  end if;
  return new;
end $$;

create trigger batches_times
before insert or update on public.batches
for each row execute function public.batch_times();

create table public.readings (
  device_id  text not null references public.devices (id),
  ts         timestamptz not null,
  batch_id   bigint references public.batches (id) on delete cascade,
  t          real,
  rh         real,
  w          real,
  vbat       real,
  fan        boolean,
  tec        boolean,
  fan_why    text,
  tec_why    text,
  primary key (device_id, ts)                       -- data buffer yang terkirim ulang tidak dobel
);
create index readings_batch_ts on public.readings (batch_id, ts);

create table public.commands (
  id          bigint generated always as identity primary key,
  device_id   text not null references public.devices (id),
  type        text not null check (type in ('tare', 'calibrate', 'reboot')),
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  acked_at    timestamptz,
  result      text
);

create table public.notifications (
  id          bigint generated always as identity primary key,
  device_id   text references public.devices (id),
  batch_id    bigint references public.batches (id) on delete cascade,
  type        text not null,
  title       text not null,
  body        text,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_recent on public.notifications (created_at desc);

-- rahasia server (token bot Telegram); tanpa policy → tidak terbaca dari aplikasi
create table public.app_secrets (
  key    text primary key,
  value  text not null
);

-- ============ Versi konfigurasi ============

create or replace function public.bump_config_version()
returns trigger language plpgsql as $$
begin
  if (new.fan_mode, new.tec_mode, new.estop, new.thresholds)
     is distinct from (old.fan_mode, old.tec_mode, old.estop, old.thresholds) then
    new.config_version := old.config_version + 1;
  end if;
  return new;
end $$;

create trigger devices_bump_config
before update on public.devices
for each row execute function public.bump_config_version();

-- ============ Notifikasi ============

-- angka gaya Indonesia untuk teks notifikasi: 1.25 → '1,25'
create or replace function public.id_num(x numeric, d int)
returns text language sql immutable as $$ select replace(round(x, d)::text, '.', ',') $$;

-- buat notifikasi, kecuali jenis yang sama sudah dibuat dalam rentang p_gap
create or replace function public.notify(
  p_device text, p_batch bigint, p_type text, p_title text, p_body text,
  p_gap interval default interval '1 hour')
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from notifications
     where device_id = p_device and type = p_type
       and batch_id is not distinct from p_batch
       and created_at > now() - p_gap
  ) then
    return;
  end if;
  insert into notifications (device_id, batch_id, type, title, body)
  values (p_device, p_batch, p_type, p_title, p_body);
end $$;

-- kirim setiap notifikasi baru ke Telegram (bila token sudah diisi)
create or replace function public.notifications_to_telegram()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  tok   text;
  chat  text;
begin
  select value into tok  from app_secrets where key = 'telegram_token';
  select value into chat from app_secrets where key = 'telegram_chat_id';
  if tok is null or chat is null then
    return new;
  end if;
  perform net.http_post(
    url  := 'https://api.telegram.org/bot' || tok || '/sendMessage',
    body := jsonb_build_object(
              'chat_id', chat,
              'text', 'BIO-CURE · ' || new.title || E'\n' || coalesce(new.body, ''))
  );
  return new;
end $$;

create trigger notifications_telegram
after insert on public.notifications
for each row execute function public.notifications_to_telegram();

-- ============ Evaluasi setelah data masuk ============

create or replace function public.evaluate_device(p_device text)
returns void language plpgsql security definer set search_path = public as $$
declare
  th      jsonb;
  last_r  readings;
  b       batches;
  w_med   double precision;
  w_low   double precision;
begin
  select thresholds into th from devices where id = p_device;
  select * into last_r from readings where device_id = p_device order by ts desc limit 1;
  if not found then
    return;
  end if;

  if last_r.t >= (th ->> 't_safe')::real then
    perform notify(p_device, null, 'overtemp', 'Suhu ruang terlalu tinggi',
      format('Suhu %s °C melewati batas aman %s °C. Kipas dipaksa menyala dan TEC dikunci.',
             id_num(last_r.t::numeric, 1), id_num((th ->> 't_safe')::numeric, 1)));
  end if;

  if last_r.tec_why = 'battery_low' then
    perform notify(p_device, null, 'battery_low', 'Baterai rendah',
      format('Baterai %s V. Pemanas TEC dikunci sampai baterai terisi kembali.',
             id_num(last_r.vbat::numeric, 2)),
      interval '6 hours');
  end if;

  select * into b from batches where device_id = p_device and status = 'running';
  if not found then
    return;
  end if;

  -- median 5 data terakhir supaya tidak terpicu derau load cell
  select percentile_cont(0.5) within group (order by s.w) into w_med
    from (select w from readings where batch_id = b.id order by ts desc limit 5) s;

  if b.reached_at is null and w_med <= b.w_target then
    update batches set reached_at = now() where id = b.id;
    perform notify(p_device, b.id, 'target', 'Target kering tercapai',
      format('Batch #%s (%s) mencapai %s kg (target %s kg). Perkiraan kadar air ≤ %s%%. Ikan bisa diangkat.',
             b.id, b.product_name, id_num(w_med::numeric, 2), id_num(b.w_target, 2), trim_scale(b.ka_target)),
      interval '100 years');
  end if;

  -- berat naik > 1% dari rata-rata 10 menit terendah dalam 1 jam terakhir → ikan menyerap lembap
  -- (rata-rata per 10 menit, bukan titik terendah, supaya tidak keliru saat berat sedang turun)
  select min(avg_w) into w_low from (
    select avg(w) as avg_w from readings
     where batch_id = b.id and ts > last_r.ts - interval '1 hour'
     group by date_bin(interval '10 minutes', ts, timestamptz '2000-01-01 00:00:00+00')
  ) s;
  if w_med > w_low * 1.01 then
    perform notify(p_device, b.id, 'absorbing', 'Berat ikan naik',
      format('Berat naik %s g dalam 1 jam terakhir (RH %s%%). Ikan sedang menyerap lembap dari udara.',
             round(((w_med - w_low) * 1000)::numeric), round(last_r.rh::numeric)),
      interval '6 hours');
  end if;
end $$;

-- ============ Endpoint ESP32 ============

create or replace function public.ingest(
  p_device_id   text,
  p_device_key  text,
  p_readings    jsonb,
  p_acks        jsonb default '[]'::jsonb,
  p_meta        jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  dev       devices;
  run_b     batches;
  r         jsonb;
  r_ts      timestamptz;
  n_in      int := 0;
  last_cfg  int;
  cmds      jsonb;
begin
  -- 1) autentikasi perangkat
  if not exists (select 1 from device_secrets
                  where device_id = p_device_id and device_key = p_device_key) then
    raise exception 'perangkat tidak dikenal atau kunci salah' using errcode = '28000';
  end if;
  select * into dev from devices where id = p_device_id for update;
  select * into run_b from batches where device_id = p_device_id and status = 'running';

  -- 2) simpan telemetri, termasuk data buffer saat WiFi putus
  for r in select value from jsonb_array_elements(coalesce(p_readings, '[]'::jsonb)) loop
    r_ts := to_timestamp((r ->> 'ts')::double precision);
    insert into readings (device_id, ts, batch_id, t, rh, w, vbat, fan, tec, fan_why, tec_why)
    values (p_device_id, r_ts,
            case when run_b.id is not null and r_ts >= run_b.started_at then run_b.id end,
            (r ->> 't')::real, (r ->> 'rh')::real, (r ->> 'w')::real, (r ->> 'v')::real,
            coalesce((r ->> 'fan')::int, 0) = 1, coalesce((r ->> 'tec')::int, 0) = 1,
            r ->> 'fan_why', r ->> 'tec_why')
    on conflict (device_id, ts) do nothing;
    n_in := n_in + 1;
    last_cfg := coalesce((r ->> 'cfg')::int, last_cfg);
  end loop;

  -- 3) catat perintah yang sudah dijalankan ESP32
  update commands c
     set acked_at = now(), result = a.elem ->> 'result'
    from jsonb_array_elements(coalesce(p_acks, '[]'::jsonb)) as a (elem)
   where c.id = (a.elem ->> 'id')::bigint and c.device_id = p_device_id;

  -- 4) status perangkat
  if not dev.online and dev.last_seen is not null then
    perform notify(p_device_id, null, 'online', 'ESP32 tersambung lagi',
      format('%s data diterima, termasuk data yang tertahan di buffer.', n_in),
      interval '1 minute');
  end if;
  update devices set
    last_seen      = now(),
    online         = true,
    ip             = coalesce(p_meta ->> 'ip', ip),
    rssi           = coalesce((p_meta ->> 'rssi')::int, rssi),
    fw             = coalesce(p_meta ->> 'fw', fw),
    uptime_s       = coalesce((p_meta ->> 'uptime')::bigint, uptime_s),
    applied_config = coalesce(last_cfg, applied_config)
  where id = p_device_id;

  -- 5) evaluasi batch & notifikasi
  if n_in > 0 then
    perform evaluate_device(p_device_id);
  end if;

  -- 6) perintah yang belum dikirim, atau belum di-ack lebih dari 2 menit
  with pending as (
    update commands set sent_at = now()
     where device_id = p_device_id and acked_at is null
       and (sent_at is null or sent_at < now() - interval '2 minutes')
    returning id, type, payload
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'payload', payload)), '[]'::jsonb)
    into cmds from pending;

  return jsonb_build_object(
    'server_time', floor(extract(epoch from now())),
    'config', jsonb_build_object(
      'version',      dev.config_version,
      'fan_mode',     dev.fan_mode,
      'tec_mode',     dev.tec_mode,
      'estop',        dev.estop,
      'batch_active', run_b.id is not null,
      'batch_id',     run_b.id,
      'thresholds',   dev.thresholds),
    'commands', cmds);
end $$;

-- ============ Deteksi offline (dijadwalkan pg_cron tiap menit) ============

create or replace function public.check_offline()
returns void language plpgsql security definer set search_path = public as $$
declare
  d record;
begin
  for d in
    update devices set online = false
     where online and last_seen < now() - interval '2 minutes'
    returning id, last_seen
  loop
    perform notify(d.id, null, 'offline', 'ESP32 offline',
      format('Tidak ada data sejak %s WIB. Data disimpan di buffer perangkat dan dikirim saat tersambung lagi.',
             to_char(d.last_seen at time zone 'Asia/Jakarta', 'DD/MM HH24:MI')),
      interval '1 minute');
  end loop;
end $$;

-- ============ Data grafik riwayat (rata-rata per interval) ============

create or replace function public.batch_series(p_batch bigint, p_bucket interval default interval '5 minutes')
returns table (ts timestamptz, t real, rh real, w real, vbat real, fan_ratio real, tec_ratio real)
language sql stable set search_path = public as $$
  select date_bin(p_bucket, r.ts, timestamptz '2000-01-01 00:00:00+00'),
         avg(r.t)::real, avg(r.rh)::real, avg(r.w)::real, avg(r.vbat)::real,
         avg(r.fan::int)::real, avg(r.tec::int)::real
    from readings r
   where r.batch_id = p_batch
   group by 1
   order by 1
$$;

-- ============ Hak akses ============

-- fungsi internal tidak boleh dipanggil dari luar
revoke execute on function public.notify(text, bigint, text, text, text, interval) from public, anon, authenticated;
revoke execute on function public.evaluate_device(text) from public, anon, authenticated;
revoke execute on function public.check_offline() from public, anon, authenticated;
grant execute on function public.ingest(text, text, jsonb, jsonb, jsonb) to anon, authenticated;

alter table public.devices        enable row level security;
alter table public.device_secrets enable row level security;
alter table public.products       enable row level security;
alter table public.batches        enable row level security;
alter table public.readings       enable row level security;
alter table public.commands       enable row level security;
alter table public.notifications  enable row level security;
alter table public.app_secrets    enable row level security;

-- anggota kelompok yang login boleh melihat & mengatur; device_secrets dan app_secrets tanpa policy
create policy "anggota: lihat perangkat" on public.devices       for select to authenticated using (true);
create policy "anggota: atur perangkat"  on public.devices       for update to authenticated using (true) with check (true);
create policy "anggota: kelola produk"   on public.products      for all    to authenticated using (true) with check (true);
create policy "anggota: kelola batch"    on public.batches       for all    to authenticated using (true) with check (true);
create policy "anggota: lihat data"      on public.readings      for select to authenticated using (true);
create policy "anggota: kirim perintah"  on public.commands      for all    to authenticated using (true) with check (true);
create policy "anggota: notifikasi"      on public.notifications for all    to authenticated using (true) with check (true);

-- ============ Realtime ============

alter publication supabase_realtime
  add table public.readings, public.devices, public.notifications, public.batches, public.commands;
