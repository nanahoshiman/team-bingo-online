begin;

-- Serialize with start_all_battle_game so an exit cannot remove an active fighter.
create or replace function public.leave_all_battle_lobby(p_room_code text, p_player_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if public.is_player_owner(p_player_id, p_room_code) is not true then
    raise exception 'player_access_required' using errcode = '42501';
  end if;

  perform 1
  from public.rooms
  where room_code = p_room_code
    and game_mode = 'all_battle'
    and status = 'waiting'
  for update;

  if not found then
    raise exception 'battle_lobby_not_waiting' using errcode = '55000';
  end if;

  -- Existing membership removal and host handoff; it re-checks ownership.
  perform public.leave_bingo_room(p_room_code, p_player_id);
  if not exists (select 1 from public.player where room_code = p_room_code) then
    update public.rooms set status = 'closed' where room_code = p_room_code;
  end if;
end;
$$;

revoke all on function public.leave_all_battle_lobby(text, uuid) from public, anon, authenticated;
grant execute on function public.leave_all_battle_lobby(text, uuid) to authenticated;

commit;
