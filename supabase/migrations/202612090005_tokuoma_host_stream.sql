-- Replace the staging-era two-player opt-in with an explicit host action.
begin;
do $migration$
declare old_check name;
begin
  select conname into strict old_check
  from pg_catalog.pg_constraint
  where conrelid = 'public.tokuoma_rooms'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%stream_token%'
    and pg_get_constraintdef(oid) like '%player_one_stream%'
    and pg_get_constraintdef(oid) like '%player_two_stream%';
  execute format('alter table public.tokuoma_rooms drop constraint %I', old_check);
end;
$migration$;

-- Preserve already started streams. Old partial opt-ins were not active streams.
update public.tokuoma_rooms
set player_one_stream = (stream_token is not null), player_two_stream = false, version = version + 1
where player_two_stream or player_one_stream <> (stream_token is not null);

alter table public.tokuoma_rooms
  add constraint tokuoma_rooms_host_stream_token_check
  check (not player_two_stream and (stream_token is not null) = player_one_stream
    and (stream_token is null or state is not null));

create function public.clear_tokuoma_obs_on_stop()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.obs_stream_links
  set room_code = null, is_tokuoma = false
  where owner_id = new.player_one_id and room_code = new.room_code and is_tokuoma;
  return new;
end;
$$;
revoke all on function public.clear_tokuoma_obs_on_stop() from public, anon, authenticated;
create trigger tokuoma_stop_obs_link
after update of stream_token on public.tokuoma_rooms
for each row when (old.stream_token is not null and new.stream_token is null)
execute function public.clear_tokuoma_obs_on_stop();

create or replace function public.manage_obs_stream(p_action text, p_room_code text default null)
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
    -- Picking this room in OBS starts the host's feed without a separate approval step.
    update public.tokuoma_rooms t
    set player_one_stream = true,
        stream_token = coalesce(t.stream_token, gen_random_uuid()),
        version = t.version + case when t.stream_token is null then 1 else 0 end
    where t.room_code = p_room_code and t.player_one_id = actor
      and t.state->>'phase' <> 'finished';
    if not found then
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

create or replace function public.resolve_obs_stream(p_token uuid)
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
    and link.owner_id = t.player_one_id
$$;
revoke all on function public.manage_obs_stream(text, text) from public, anon, authenticated;
grant execute on function public.manage_obs_stream(text, text) to authenticated;
revoke all on function public.resolve_obs_stream(uuid) from public, anon, authenticated;
grant execute on function public.resolve_obs_stream(uuid) to anon, authenticated;
commit;
