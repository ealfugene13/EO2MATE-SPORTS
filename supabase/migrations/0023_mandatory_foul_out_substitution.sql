begin;
-- Determine who is currently on court using starters and unreversed substitutions.
create or replace function public.sports_fouled_out_on_court(p_game_id uuid)
returns table(team_id uuid,player_id uuid,foul_count bigint,foul_limit integer)
language sql stable security definer set search_path=public as $$
  with game as (
    select g.*, coalesce(to_jsonb(g)->'rule_snapshot','{}'::jsonb) as rules
    from public.games g where g.id=p_game_id
  ), config as (
    select case when coalesce(rules->>'playerFoulLimit',rules->'rule_settings'->>'playerFoulLimit','') ~ '^[1-9][0-9]?$'
      then coalesce(rules->>'playerFoulLimit',rules->'rule_settings'->>'playerFoulLimit')::integer else 5 end as lim
    from game
  ), valid_events as (
    select e.* from public.game_events e where e.game_id=p_game_id
      and e.reversed_event_id is null
      and not exists(select 1 from public.game_events r where r.reversed_event_id=e.id)
  ), candidates as (
    select l.team_id,l.player_id from public.game_lineups l where l.game_id=p_game_id
    union
    select e.team_id,e.player_id from valid_events e where e.event_type='SUB_IN' and e.player_id is not null
  ), on_court as (
    select c.* from candidates c
    left join lateral (
      select e.event_type from valid_events e where e.team_id=c.team_id and e.player_id=c.player_id
        and e.event_type in ('SUB_IN','SUB_OUT') order by e.created_at desc,e.id desc limit 1
    ) last_sub on true
    where last_sub.event_type='SUB_IN' or
      (last_sub.event_type is null and exists(select 1 from public.game_lineups l
        where l.game_id=p_game_id and l.team_id=c.team_id and l.player_id=c.player_id))
  )
  select c.team_id,c.player_id,count(*),cfg.lim
  from on_court c join valid_events e on e.team_id=c.team_id and e.player_id=c.player_id
  cross join config cfg
  where e.event_type in ('FOUL','FLAGRANT_FOUL')
  group by c.team_id,c.player_id,cfg.lim having count(*)>=cfg.lim;
$$;
revoke all on function public.sports_fouled_out_on_court(uuid) from public,anon,authenticated;

create or replace function public.sports_stop_on_foul_out()
returns trigger language plpgsql security definer set search_path=public as $$
declare g public.games;
begin
  if new.event_type not in ('FOUL','FLAGRANT_FOUL') or new.player_id is null then return new; end if;
  if not exists(select 1 from public.sports_fouled_out_on_court(new.game_id) f
    where f.team_id=new.team_id and f.player_id=new.player_id) then return new; end if;
  select * into g from public.games where id=new.game_id for update;
  if g.status::text='LIVE' and g.clock_running then
    perform public.sports_control_game_clock(g.id,'STOP',g.current_period,null,g.clock_anchor_at);
  end if;
  return new;
end;
$$;
revoke all on function public.sports_stop_on_foul_out() from public,anon,authenticated;
drop trigger if exists sports_stop_on_foul_out on public.game_events;
create trigger sports_stop_on_foul_out after insert on public.game_events
for each row execute function public.sports_stop_on_foul_out();

create or replace function public.sports_require_foul_out_replacement()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.clock_running and not coalesce(old.clock_running,false)
    and exists(select 1 from public.sports_fouled_out_on_court(new.id)) then
    raise exception 'FOUL_OUT_SUBSTITUTION_REQUIRED';
  end if;
  return new;
end;
$$;
revoke all on function public.sports_require_foul_out_replacement() from public,anon,authenticated;
drop trigger if exists sports_require_foul_out_replacement on public.games;
create trigger sports_require_foul_out_replacement before update of clock_running on public.games
for each row execute function public.sports_require_foul_out_replacement();

-- The confirmation itself authorizes the required dead-ball replacement.
-- A fouled-out player is valid as the outgoing player only.
create or replace function public.sports_replace_fouled_out_player(
  p_game_id uuid,p_team_id uuid,p_out uuid,p_in uuid
) returns void language plpgsql security definer set search_path=public as $$
declare
  g public.games;
  required record;
  last_sub text;
  starter boolean;
  in_fouls bigint;
  prior_flag text;
begin
  select * into g from public.games where id=p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if auth.uid() is null or public.has_user_role(g.organization_id,
    array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']) is not true then raise exception 'FORBIDDEN'; end if;
  if g.status::text<>'LIVE' or g.clock_running then raise exception 'PAUSE_CLOCK_FIRST'; end if;
  select * into required from public.sports_fouled_out_on_court(p_game_id) f
    where f.team_id=p_team_id and f.player_id=p_out;
  if not found then raise exception 'PLAYER_NO_LONGER_REQUIRES_REPLACEMENT'; end if;
  if p_in is null or p_in=p_out then raise exception 'INVALID_REPLACEMENT'; end if;
  if not exists(select 1 from public.rosters r where r.organization_id=g.organization_id
    and r.team_id=p_team_id and r.player_id=p_in and r.status::text='ACTIVE'
    and (g.season_id is null or r.season_id=g.season_id)) then raise exception 'REPLACEMENT_NOT_ON_ROSTER'; end if;

  select e.event_type into last_sub from public.game_events e
    where e.game_id=p_game_id and e.team_id=p_team_id and e.player_id=p_in
      and e.event_type in ('SUB_IN','SUB_OUT') and e.reversed_event_id is null
      and not exists(select 1 from public.game_events r where r.reversed_event_id=e.id)
    order by e.created_at desc,e.id desc limit 1;
  select exists(select 1 from public.game_lineups l where l.game_id=p_game_id
    and l.team_id=p_team_id and l.player_id=p_in) into starter;
  if last_sub='SUB_IN' or (last_sub is null and starter) then raise exception 'REPLACEMENT_ALREADY_ON_COURT'; end if;
  select count(*) into in_fouls from public.game_events e where e.game_id=p_game_id
    and e.team_id=p_team_id and e.player_id=p_in and e.event_type in ('FOUL','FLAGRANT_FOUL')
    and e.reversed_event_id is null and not exists(select 1 from public.game_events r where r.reversed_event_id=e.id);
  if in_fouls>=required.foul_limit then raise exception 'REPLACEMENT_FOULED_OUT'; end if;

  prior_flag:=current_setting('eo2mate.recording_game_event',true);
  perform set_config('eo2mate.recording_game_event','on',true);
  insert into public.game_events(organization_id,game_id,team_id,player_id,event_type,period,clock_ms,points,actor_id,client_action_id)
  values
    (g.organization_id,g.id,p_team_id,p_out,'SUB_OUT',g.current_period,g.clock_ms,0,auth.uid(),gen_random_uuid()),
    (g.organization_id,g.id,p_team_id,p_in,'SUB_IN',g.current_period,g.clock_ms,0,auth.uid(),gen_random_uuid());
  perform set_config('eo2mate.recording_game_event',coalesce(prior_flag,''),true);
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,metadata)
  values(g.organization_id,auth.uid(),'MANDATORY_SUBSTITUTION','GAME',g.id::text,
    jsonb_build_object('team_id',p_team_id,'out',p_out,'in',p_in,'period',g.current_period,'clock_ms',g.clock_ms));
end;
$$;
revoke all on function public.sports_replace_fouled_out_player(uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.sports_replace_fouled_out_player(uuid,uuid,uuid,uuid) to authenticated;
commit;
