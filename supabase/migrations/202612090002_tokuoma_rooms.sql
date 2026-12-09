begin;
create table public.tokuoma_rooms (
  room_code text primary key check (room_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  version integer not null default 0 check (version >= 0),
  player_one_id uuid not null,
  player_two_id uuid,
  player_one_name text not null check (char_length(player_one_name) between 1 and 32),
  player_two_name text check (char_length(player_two_name) between 1 and 32),
  player_one_excluded text[] not null default '{}',
  player_two_excluded text[] not null default '{}',
  player_one_stream boolean not null default false,
  player_two_stream boolean not null default false,
  stream_token uuid unique,
  state jsonb,
  created_at timestamptz not null default now(),
  check (player_one_id <> player_two_id),
  check ((player_two_id is null) = (player_two_name is null)),
  check ((player_two_id is null) = (state is null)),
  check (not player_two_stream or player_two_id is not null),
  check ((stream_token is not null) = (player_one_stream and player_two_stream))
);
alter table public.tokuoma_rooms enable row level security;
revoke all on public.tokuoma_rooms from public, anon, authenticated;
grant select, insert, update on public.tokuoma_rooms to service_role;
commit;
