-- Make retries of the same queued action idempotent.
alter table public.game_events add column if not exists client_action_id uuid;
alter table public.game_events add column if not exists related_player_id uuid references public.players(id);
create unique index if not exists game_events_game_client_action_unique
  on public.game_events(game_id,client_action_id) where client_action_id is not null;

create or replace function public.record_game_event_once(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  actor uuid:=auth.uid();
  game_id_value uuid:=(p_payload->>'game_id')::uuid;
  action_id uuid:=(p_payload->>'client_action_id')::uuid;
  g public.games;
  e public.game_events;
  result jsonb;
begin
  if actor is null or action_id is null then raise exception 'AUTH_OR_ACTION_ID_REQUIRED'; end if;
  select * into g from public.games where id=game_id_value for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if not exists(select 1 from public.organization_members m
    where m.organization_id=g.organization_id and m.user_id=actor and m.active
      and m.role::text in ('OWNER','ADMIN','STAFF','SCORER','STATISTICIAN')) then
    raise exception 'FORBIDDEN';
  end if;
  if (p_payload->>'organization_id')::uuid is distinct from g.organization_id then
    raise exception 'ORGANIZATION_MISMATCH';
  end if;
  select * into e from public.game_events
    where game_id=game_id_value and client_action_id=action_id;
  if found then return to_jsonb(e); end if;

  result:=public.record_game_event(actor,p_payload);
  update public.game_events
    set client_action_id=action_id,
        related_player_id=coalesce(nullif(p_payload->>'related_player_id','')::uuid,related_player_id)
    where id=(result->>'id')::uuid and game_id=game_id_value
    returning * into e;
  if not found then raise exception 'EVENT_RECEIPT_NOT_FOUND'; end if;
  return to_jsonb(e);
end;
$$;
revoke all on function public.record_game_event_once(jsonb) from public, anon;
grant execute on function public.record_game_event_once(jsonb) to authenticated;
