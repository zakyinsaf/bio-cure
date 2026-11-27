-- supabase/migrasi-01-antrean-batch.sql
-- HANYA untuk database yang sudah dibuat dengan schema.sql versi lama (sebelum ada antrean batch).
-- Database baru cukup menjalankan schema.sql terbaru; file ini tidak perlu.
-- Jalankan sekali di SQL Editor. Aman dijalankan ulang.

-- 1) berat awal & waktu mulai boleh kosong selama batch menunggu di antrean
alter table public.batches alter column w0 drop not null;
alter table public.batches alter column started_at drop not null;
alter table public.batches alter column started_at drop default;

-- 2) urutan antrean
alter table public.batches add column if not exists created_at timestamptz not null default now();
update public.batches set created_at = started_at where started_at is not null and created_at > started_at;

-- 3) status baru: planned (antre)
alter table public.batches drop constraint if exists batches_status_check;
alter table public.batches add constraint batches_status_check
  check (status in ('planned', 'running', 'done', 'cancelled'));
alter table public.batches alter column status set default 'planned';

alter table public.batches drop constraint if exists batches_started_check;
alter table public.batches add constraint batches_started_check
  check (status in ('planned', 'cancelled') or (w0 is not null and started_at is not null));

create index if not exists batches_queue on public.batches (device_id, created_at) where status = 'planned';

-- 4) waktu mulai & selesai memakai jam server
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

drop trigger if exists batches_times on public.batches;
create trigger batches_times
before insert or update on public.batches
for each row execute function public.batch_times();
