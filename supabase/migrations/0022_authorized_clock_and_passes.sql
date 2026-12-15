begin;
-- Extend only the existing game guard's authorized, clock-only LIVE updates.
-- Abort if the deployed guard cannot be identified safely.
do $patch$
declare
  f record;
  src text;
  marker text;
  patched text;
  definition text;
  pos integer;
  found_count integer:=0;
begin
  for f in
    select distinct p.oid,p.prosrc
    from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    join pg_namespace n on n.oid=p.pronamespace
    where t.tgrelid='public.games'::regclass and not t.tgisinternal
      and n.nspname='public' and p.prolang=(select oid from pg_language where lanname='plpgsql')
      and (p.prosrc like '%GAME_CLOCK_MUST_BE_CHANGED_BY_AUTHORIZED_GAME_ACTION%'
        or p.prosrc like '%GAME_NOT_YET_SCHEDULED%')
  loop
    found_count:=found_count+1;
    src:=f.prosrc;
    if position('EO2MATE_CLOCK_CONTROL_V1' in src)>0 then continue; end if;
    marker:=substring(src from '(?im)^[ \t]*begin[ \t]*\r?$');
    if marker is null then raise exception 'CLOCK_GUARD_PATCH_REQUIRES_REVIEW: cannot locate function body'; end if;
    pos:=strpos(src,marker);
    patched:=substr(src,1,pos+length(marker)-1)||$insert$

  -- EO2MATE_CLOCK_CONTROL_V1
  if tg_op='UPDATE' then
    if current_setting('eo2mate.authorized_clock_control',true)='on'
       and old.status::text='LIVE' and new.status::text='LIVE'
       and (to_jsonb(new)-array['clock_ms','clock_running','clock_anchor_at','current_period','dead_ball_confirmed_at'])
         is not distinct from
           (to_jsonb(old)-array['clock_ms','clock_running','clock_anchor_at','current_period','dead_ball_confirmed_at'])
    then return new; end if;
  end if;
$insert$||substr(src,pos+length(marker));
    definition:=pg_get_functiondef(f.oid);
    if strpos(definition,src)=0 then raise exception 'CLOCK_GUARD_PATCH_REQUIRES_REVIEW: source mismatch'; end if;
    execute replace(definition,src,patched);
  end loop;
  if found_count=0 then raise exception 'CLOCK_GUARD_PATCH_REQUIRES_REVIEW: guard not found; run the diagnostic query'; end if;
end;
$patch$;

create or replace function public.sports_control_game_clock(
  p_game_id uuid, p_action text, p_period integer default null,
  p_clock_ms integer default null, p_anchor timestamptz default null
) returns jsonb language plpgsql security definer set search_path=public as $clock$
declare
  g public.games;
  remaining integer;
  next_period integer;
  mins numeric;
  rules jsonb;
  key_name text;
  prior_flag text;
begin
  select * into g from public.games where id=p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if auth.uid() is null or public.has_user_role(g.organization_id,array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']) is not true then
    raise exception 'FORBIDDEN';
  end if;
  if g.status::text<>'LIVE' then raise exception 'GAME_NOT_LIVE'; end if;
  if p_action not in ('START','PAUSE','SET','ADVANCE','STOP','ELAPSED') or p_action is null then raise exception 'INVALID_CLOCK_ACTION'; end if;
  if g.clock_running and g.clock_anchor_at is not null then
    remaining:=greatest(0,g.clock_ms-floor(extract(epoch from (clock_timestamp()-g.clock_anchor_at))*1000)::integer);
  else remaining:=g.clock_ms; end if;
  if p_action in ('STOP','ELAPSED') and
     (g.current_period is distinct from p_period or g.clock_anchor_at is distinct from p_anchor or not g.clock_running)
  then return to_jsonb(g); end if;
  prior_flag:=current_setting('eo2mate.authorized_clock_control',true);
  perform set_config('eo2mate.authorized_clock_control','on',true);
  if p_action='START' then
    if remaining<=0 then raise exception 'CLOCK_AT_ZERO'; end if;
    if not g.clock_running then
      update public.games set clock_ms=remaining,clock_running=true,clock_anchor_at=clock_timestamp(),
        dead_ball_confirmed_at=null where id=g.id returning * into g;
    end if;
  elsif p_action in ('PAUSE','STOP') then
    update public.games set clock_ms=remaining,clock_running=false,clock_anchor_at=null,
      dead_ball_confirmed_at=null where id=g.id returning * into g;
  elsif p_action='SET' then
    if g.clock_running or p_period is null or p_period not between 1 and 20
      or p_clock_ms is null or p_clock_ms not between 0 and 3600000 then raise exception 'INVALID_CLOCK_SET'; end if;
    update public.games set current_period=p_period,clock_ms=p_clock_ms,clock_running=false,
      clock_anchor_at=null,dead_ball_confirmed_at=null where id=g.id returning * into g;
  elsif p_action in ('ADVANCE','ELAPSED') then
    if remaining>0 then
      if p_action='ADVANCE' then raise exception 'CLOCK_NOT_AT_ZERO'; end if;
      perform set_config('eo2mate.authorized_clock_control',coalesce(prior_flag,''),true);
      return to_jsonb(g);
    end if;
    if g.current_period<4 or g.home_score=g.away_score then
      next_period:=g.current_period+1;
      if next_period>20 then raise exception 'PERIOD_LIMIT_REACHED'; end if;
      rules:=coalesce(to_jsonb(g)->'rule_snapshot','{}'::jsonb);
      if jsonb_typeof(rules->'rule_settings')='object' then rules:=rules->'rule_settings'; end if;
      key_name:=case when next_period<=4 then 'periodLengthMinutes' else 'overtimeMinutes' end;
      if jsonb_typeof(rules->key_name)='number' then mins:=(rules->>key_name)::numeric; end if;
      if mins is null or mins<=0 or mins>60 then mins:=case when next_period<=4 then 10 else 5 end; end if;
      update public.games set current_period=next_period,clock_ms=(mins*60000)::integer,
        clock_running=false,clock_anchor_at=null,dead_ball_confirmed_at=null where id=g.id returning * into g;
    else
      update public.games set clock_ms=0,clock_running=false,clock_anchor_at=null,
        dead_ball_confirmed_at=null where id=g.id returning * into g;
    end if;
  end if;
  perform set_config('eo2mate.authorized_clock_control',coalesce(prior_flag,''),true);
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,metadata)
  values(g.organization_id,auth.uid(),'CLOCK_'||p_action,'GAME',g.id::text,
    jsonb_build_object('period',g.current_period,'clock_ms',g.clock_ms,'running',g.clock_running));
  return to_jsonb(g);
end;
$clock$;
revoke all on function public.sports_control_game_clock(uuid,text,integer,integer,timestamptz) from public,anon;
grant execute on function public.sports_control_game_clock(uuid,text,integer,integer,timestamptz) to authenticated;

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
  if public.has_user_role(g.organization_id,array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']) is not true then
    raise exception 'FORBIDDEN';
  end if;
  if (p_payload->>'organization_id')::uuid is distinct from g.organization_id then
    raise exception 'ORGANIZATION_MISMATCH';
  end if;
  select * into e from public.game_events
    where game_id=game_id_value and client_action_id=action_id;
  if found then return to_jsonb(e); end if;

  if p_payload->>'event_type'='PASS' then
    if g.status::text<>'LIVE' then raise exception 'GAME_NOT_LIVE'; end if;
    if (p_payload->>'team_id')::uuid not in (g.home_team_id,g.away_team_id)
      or nullif(p_payload->>'player_id','') is null
      or nullif(p_payload->>'related_player_id','') is null
      or p_payload->>'player_id'=p_payload->>'related_player_id'
    then raise exception 'INVALID_PASS'; end if;
    if not exists(select 1 from public.rosters r where r.organization_id=g.organization_id
      and r.team_id=(p_payload->>'team_id')::uuid and r.player_id=(p_payload->>'player_id')::uuid
      and (g.season_id is null or r.season_id=g.season_id))
      or not exists(select 1 from public.rosters r where r.organization_id=g.organization_id
      and r.team_id=(p_payload->>'team_id')::uuid and r.player_id=(p_payload->>'related_player_id')::uuid
      and (g.season_id is null or r.season_id=g.season_id))
    then raise exception 'PASS_PLAYERS_NOT_ON_TEAM'; end if;
    insert into public.game_events(organization_id,game_id,team_id,player_id,related_player_id,
      event_type,period,clock_ms,points,actor_id,client_action_id)
    values(g.organization_id,g.id,(p_payload->>'team_id')::uuid,(p_payload->>'player_id')::uuid,
      (p_payload->>'related_player_id')::uuid,'PASS',(p_payload->>'period')::integer,
      (p_payload->>'clock_ms')::integer,0,actor,action_id) returning * into e;
    insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,metadata)
      values(g.organization_id,actor,'CREATE','GAME_EVENT',e.id::text,to_jsonb(e));
    return to_jsonb(e);
  end if;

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

commit;
