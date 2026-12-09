-- Dedicated read-only OBS link. The token grants no write access.
begin;
create table public.obs_stream_links (
  owner_id uuid primary key,
  token uuid not null unique default gen_random_uuid(),
  room_code text check (room_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  is_tokuoma boolean not null default false
);
alter table public.obs_stream_links enable row level security;
revoke all on public.obs_stream_links from public, anon, authenticated;

create function public.manage_obs_stream(p_action text, p_room_code text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  link public.obs_stream_links%rowtype;
begin
  if actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('read', 'issue', 'select', 'select_tokuoma', 'stop', 'rotate') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if p_action = 'issue' then
    insert into public.obs_stream_links(owner_id) values (actor)
    on conflict (owner_id) do nothing;
  elsif p_action = 'select' then
    if p_room_code is null or p_room_code !~ '^[A-HJ-NP-Z2-9]{6}$' or not exists (
      select 1 from public.rooms r
      join public.player p on p.room_code = r.room_code
      where r.room_code = p_room_code and p.auth_user_id = actor
        and r.game_mode::text in ('team_bingo', 'all_battle')
        and r.status::text not in ('finished', 'closed', 'ended')
    ) then
      raise exception 'room_access_required' using errcode = '42501';
    end if;
    insert into public.obs_stream_links(owner_id, room_code) values (actor, p_room_code)
    on conflict (owner_id) do update set room_code = excluded.room_code, is_tokuoma = false;
  elsif p_action = 'select_tokuoma' then
    if not exists (
      select 1 from public.tokuoma_rooms t where t.room_code = p_room_code
        and actor in (t.player_one_id, t.player_two_id)
        and t.stream_token is not null and t.state->>'phase' <> 'finished'
    ) then
      raise exception 'room_access_required' using errcode = '42501';
    end if;
    insert into public.obs_stream_links(owner_id, room_code, is_tokuoma) values (actor, p_room_code, true)
    on conflict (owner_id) do update set room_code = excluded.room_code, is_tokuoma = true;
  elsif p_action = 'stop' then
    update public.obs_stream_links set room_code = null where owner_id = actor;
  elsif p_action = 'rotate' then
    update public.obs_stream_links set token = gen_random_uuid() where owner_id = actor;
  end if;
  select * into link from public.obs_stream_links where owner_id = actor;
  return jsonb_build_object('token', link.token, 'roomCode', link.room_code);
end;
$$;

create function public.resolve_obs_stream(p_token uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('roomCode', r.room_code, 'mode', r.game_mode)
  from public.obs_stream_links link
  join public.rooms r on r.room_code = link.room_code
  where link.token = p_token and not link.is_tokuoma
    and r.game_mode::text in ('team_bingo', 'all_battle')
    and r.status::text not in ('finished', 'closed', 'ended')
    and exists (
      select 1 from public.player p
      where p.room_code = r.room_code and p.auth_user_id = link.owner_id
    )
    and not exists (
      select 1 from public.battle_games b where b.room_code = r.room_code
        and r.game_mode::text = 'all_battle' and b.battle_status::text = 'finished'
    )
  union all
  select jsonb_build_object('mode', 'tokuoma', 'watchToken', t.stream_token)
  from public.obs_stream_links link
  join public.tokuoma_rooms t on t.room_code = link.room_code
  where link.token = p_token and link.is_tokuoma and t.stream_token is not null
    and t.state->>'phase' <> 'finished'
    and link.owner_id in (t.player_one_id, t.player_two_id)
$$;
revoke all on function public.manage_obs_stream(text, text) from public, anon, authenticated;
grant execute on function public.manage_obs_stream(text, text) to authenticated;
revoke all on function public.resolve_obs_stream(uuid) from public, anon, authenticated;
grant execute on function public.resolve_obs_stream(uuid) to anon, authenticated;
commit;
