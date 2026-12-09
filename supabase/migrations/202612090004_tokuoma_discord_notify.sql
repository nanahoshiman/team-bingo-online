begin;
alter table public.tokuoma_rooms add column if not exists discord_notified_at timestamptz;
commit;
