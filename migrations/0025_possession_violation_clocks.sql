begin;
create table public.game_possession_clocks (
  game_id uuid primary key references public.games(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  team_id uuid not null references public.teams(id),
  period integer not null,
  anchor_game_ms integer not null,
  shot_ms integer not null check (shot_ms between 0 and 24000),
  backcourt_ms integer check (backcourt_ms between 0 and 8000),
  court text not null check (court in ('UNKNOWN','BACKCOURT','FRONTCOURT')),
  state text not null check (state in ('ACTIVE','SHOT_IN_FLIGHT','EXPIRED')),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now()
);
alter table public.game_possession_clocks enable row level security;
create policy possession_clock_staff_read on public.game_possession_clocks for select to authenticated
  using (public.has_user_role(organization_id,array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']));
revoke all on public.game_possession_clocks from anon,authenticated;
grant select on public.game_possession_clocks to authenticated;

create function public.sports_effective_game_ms(g public.games)
returns integer language sql volatile set search_path=public as $$
  select greatest(0,coalesce(g.clock_ms,0)-case when g.clock_running and g.clock_anchor_at is not null
    then greatest(0,floor(extract(epoch from (clock_timestamp()-g.clock_anchor_at))*1000)::integer) else 0 end);
$$;
revoke all on function public.sports_effective_game_ms(public.games) from public,anon,authenticated;

-- Internal helper. All callers lock the game row first.
create function public.sports_init_possession(g public.games,p_team uuid,p_seconds integer,p_court text)
returns void language plpgsql security definer set search_path=public as $$
begin
  if p_team is null or p_team not in (g.home_team_id,g.away_team_id)
    or p_seconds not in (14,24) or p_court not in ('UNKNOWN','BACKCOURT','FRONTCOURT')
  then raise exception 'INVALID_POSSESSION'; end if;
  insert into public.game_possession_clocks(game_id,organization_id,team_id,period,anchor_game_ms,shot_ms,backcourt_ms,court,state)
  values(g.id,g.organization_id,p_team,g.current_period,public.sports_effective_game_ms(g),p_seconds*1000,
    case when p_court='BACKCOURT' then 8000 else null end,p_court,'ACTIVE')
  on conflict(game_id) do update set team_id=excluded.team_id,period=excluded.period,
    anchor_game_ms=excluded.anchor_game_ms,shot_ms=excluded.shot_ms,backcourt_ms=excluded.backcourt_ms,
    court=excluded.court,state='ACTIVE',revision=gen_random_uuid(),updated_at=now();
end $$;
revoke all on function public.sports_init_possession(public.games,uuid,integer,text) from public,anon,authenticated;

create function public.sports_possession_action(p_game_id uuid,p_action text,p_team_id uuid default null,
  p_court text default null,p_seconds integer default null,p_revision uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare g public.games%rowtype; s public.game_possession_clocks%rowtype; elapsed integer; remaining integer;
begin
  select * into g from public.games where id=p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if auth.uid() is null or public.has_user_role(g.organization_id,array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']) is not true
    then raise exception 'FORBIDDEN'; end if;
  if g.status::text<>'LIVE' then raise exception 'GAME_NOT_LIVE'; end if;
  select * into s from public.game_possession_clocks where game_id=g.id for update;
  if p_action='SET' then
    if p_seconds is null or p_court is null or (g.clock_running and found)
      then raise exception 'PAUSE_BEFORE_RESET'; end if;
    perform public.sports_init_possession(g,p_team_id,p_seconds,p_court);
  else
    if s.game_id is null or s.revision is distinct from p_revision or s.period<>g.current_period
      or s.state='EXPIRED' then raise exception 'POSSESSION_CHANGED'; end if;
    remaining:=public.sports_effective_game_ms(g);
    elapsed:=greatest(0,s.anchor_game_ms-remaining);
    if p_action='BACKCOURT' then
      if s.court<>'UNKNOWN' then raise exception 'COURT_ALREADY_SET'; end if;
      if elapsed>=8000 then raise exception 'BACKCOURT_DEADLINE_PASSED_RESET_REQUIRED'; end if;
      update public.game_possession_clocks set court='BACKCOURT',backcourt_ms=8000-elapsed,
        shot_ms=greatest(0,s.shot_ms-elapsed),anchor_game_ms=remaining,
        revision=gen_random_uuid(),updated_at=now() where game_id=g.id;
    elsif p_action='FRONTCOURT' then
      if s.court='FRONTCOURT' then raise exception 'ALREADY_FRONTCOURT'; end if;
      if s.backcourt_ms is not null and elapsed>=s.backcourt_ms then raise exception 'VIOLATION_DUE'; end if;
      update public.game_possession_clocks set shot_ms=greatest(0,s.shot_ms-elapsed),backcourt_ms=null,
        court='FRONTCOURT',anchor_game_ms=remaining,state='ACTIVE',revision=gen_random_uuid(),updated_at=now()
        where game_id=g.id;
    elsif p_action='SHOT_RELEASE' then
      if s.court<>'FRONTCOURT' or s.state<>'ACTIVE' or elapsed>=s.shot_ms then raise exception 'INVALID_SHOT_RELEASE'; end if;
      update public.game_possession_clocks set shot_ms=greatest(0,s.shot_ms-elapsed),anchor_game_ms=remaining,
        state='SHOT_IN_FLIGHT',revision=gen_random_uuid(),updated_at=now() where game_id=g.id;
    elsif p_action='NO_RIM' then
      if s.state<>'SHOT_IN_FLIGHT' then raise exception 'NO_SHOT_IN_FLIGHT'; end if;
      update public.game_possession_clocks set anchor_game_ms=remaining,state='ACTIVE',
        revision=gen_random_uuid(),updated_at=now() where game_id=g.id;
    elsif p_action='RIM_MISS' then
      if s.state<>'SHOT_IN_FLIGHT' then raise exception 'NO_SHOT_IN_FLIGHT'; end if;
      -- Select the team gaining control. Same team receives 14; opponent receives 24.
      if p_team_id is null or p_team_id not in (g.home_team_id,g.away_team_id) then raise exception 'INVALID_POSSESSION'; end if;
      perform public.sports_init_possession(g,p_team_id,case when p_team_id=s.team_id then 14 else 24 end,
        case when p_team_id=s.team_id then 'FRONTCOURT' else 'UNKNOWN' end);
    elsif p_action='CLEAR' then
      delete from public.game_possession_clocks where game_id=g.id;
    else raise exception 'INVALID_POSSESSION_ACTION'; end if;
  end if;
  return (select to_jsonb(x) from public.game_possession_clocks x where game_id=g.id);
end $$;
revoke all on function public.sports_possession_action(uuid,text,uuid,text,integer,uuid) from public,anon;
grant execute on function public.sports_possession_action(uuid,text,uuid,text,integer,uuid) to authenticated;

-- Server validates the deadline and commits the stop and violation atomically.
create function public.sports_expire_possession_clock(p_game_id uuid,p_revision uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare g public.games%rowtype; s public.game_possession_clocks%rowtype; deadline integer;
  kind text; at_ms integer; remaining integer; e uuid; prior_expiry text; prior_event text;
begin
  select * into g from public.games where id=p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if auth.uid() is null or public.has_user_role(g.organization_id,array['OWNER','ADMIN','STAFF','SCORER','STATISTICIAN']) is not true
    then raise exception 'FORBIDDEN'; end if;
  select * into s from public.game_possession_clocks where game_id=g.id for update;
  if not found or s.revision is distinct from p_revision or s.state<>'ACTIVE'
    or g.status::text<>'LIVE' or not g.clock_running or s.period<>g.current_period then return null; end if;
  deadline:=least(s.shot_ms,coalesce(s.backcourt_ms,2147483647));
  at_ms:=s.anchor_game_ms-deadline;
  remaining:=public.sports_effective_game_ms(g);
  -- A period ending at or before the deadline takes precedence.
  if at_ms<=0 or remaining>at_ms then return null; end if;
  kind:=case when s.backcourt_ms is not null and s.backcourt_ms<=s.shot_ms
    then 'EIGHT_SECOND_VIOLATION' else 'SHOT_CLOCK_VIOLATION' end;
  prior_expiry:=current_setting('eo2mate.possession_expiry',true);
  perform set_config('eo2mate.possession_expiry','on',true);
  perform public.sports_control_game_clock(g.id,'PAUSE');
  perform public.sports_control_game_clock(g.id,'SET',g.current_period,at_ms);
  prior_event:=current_setting('eo2mate.recording_game_event',true);
  perform set_config('eo2mate.recording_game_event','on',true);
  insert into public.game_events(organization_id,game_id,team_id,event_type,period,clock_ms,points,actor_id,client_action_id)
    values(g.organization_id,g.id,s.team_id,kind,g.current_period,at_ms,0,auth.uid(),gen_random_uuid()) returning id into e;
  perform set_config('eo2mate.recording_game_event',coalesce(prior_event,''),true);
  perform set_config('eo2mate.possession_expiry',coalesce(prior_expiry,''),true);
  update public.game_possession_clocks set state='EXPIRED',revision=gen_random_uuid(),updated_at=now() where game_id=g.id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,metadata)
    values(g.organization_id,auth.uid(),kind,'GAME_EVENT',e::text,jsonb_build_object('game_id',g.id,'clock_ms',at_ms));
  return jsonb_build_object('event_id',e,'violation',kind);
end $$;
revoke all on function public.sports_expire_possession_clock(uuid,uuid) from public,anon;
grant execute on function public.sports_expire_possession_clock(uuid,uuid) to authenticated;

-- Derive possession changes only from explicit control events. A shot block alone
-- does not change possession or reset the shot clock.
create function public.sports_track_possession_event() returns trigger
language plpgsql security definer set search_path=public as $$
declare g public.games%rowtype; s public.game_possession_clocks%rowtype;
begin
  if new.event_type not in ('STEAL','REBOUND_DEF','REBOUND_OFF','OUT_OF_BOUNDS','TURNOVER',
    '2PT_MADE','3PT_MADE','2PT_MISSED','3PT_MISSED') then return new; end if;
  select * into g from public.games where id=new.game_id for update;
  if not found or g.status::text<>'LIVE' then return new; end if;
  if new.period<>g.current_period or new.clock_ms<0 then return new; end if;
  select * into s from public.game_possession_clocks where game_id=g.id for update;
  -- A delayed offline event must not replace a newer possession.
  if s.game_id is not null and s.period=new.period and new.clock_ms>s.anchor_game_ms then return new; end if;
  if new.event_type in ('STEAL','REBOUND_DEF') then
    if new.team_id in (g.home_team_id,g.away_team_id) and
      (s.team_id is distinct from new.team_id or s.state='EXPIRED' or s.period<>g.current_period) then
      perform public.sports_init_possession(g,new.team_id,24,'UNKNOWN');
      update public.game_possession_clocks set anchor_game_ms=new.clock_ms where game_id=g.id;
    end if;
  elsif new.event_type='OUT_OF_BOUNDS' then
    if new.team_id in (g.home_team_id,g.away_team_id) and
      (s.team_id is distinct from new.team_id or s.state='EXPIRED' or s.period<>g.current_period) then
      -- New possession after a stoppage. Court must be confirmed by the scorer.
      perform public.sports_init_possession(g,new.team_id,24,'UNKNOWN');
      update public.game_possession_clocks set anchor_game_ms=new.clock_ms where game_id=g.id;
    end if;
  elsif new.event_type in ('2PT_MISSED','3PT_MISSED') and s.team_id=new.team_id
    and s.state='ACTIVE' and s.court='FRONTCOURT' and s.period=g.current_period then
    update public.game_possession_clocks set
      shot_ms=greatest(0,s.shot_ms-greatest(0,s.anchor_game_ms-new.clock_ms)),
      anchor_game_ms=new.clock_ms,state='SHOT_IN_FLIGHT',
      revision=gen_random_uuid(),updated_at=now() where game_id=g.id;
  elsif new.event_type='REBOUND_OFF' and s.state='SHOT_IN_FLIGHT' and new.team_id=s.team_id then
    -- Rim contact is not inferable from a missed shot. Keep the prior clock
    -- until the scorer explicitly confirms rim contact.
    null;
  elsif new.event_type in ('2PT_MADE','3PT_MADE','TURNOVER') and new.team_id=s.team_id then
    delete from public.game_possession_clocks where game_id=g.id;
  end if;
  return new;
end $$;
revoke all on function public.sports_track_possession_event() from public,anon,authenticated;
create trigger sports_track_possession_event after insert on public.game_events
  for each row execute function public.sports_track_possession_event();

create function public.sports_clear_possession_on_period_change() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if current_setting('eo2mate.possession_expiry',true)='on' then return new; end if;
  if new.current_period is distinct from old.current_period or new.status::text<>'LIVE'
    or (not old.clock_running and new.clock_ms>old.clock_ms) then
    delete from public.game_possession_clocks where game_id=new.id;
  end if;
  return new;
end $$;
revoke all on function public.sports_clear_possession_on_period_change() from public,anon,authenticated;
create trigger sports_clear_possession_on_period_change after update of current_period,status,clock_ms on public.games
  for each row execute function public.sports_clear_possession_on_period_change();
create function public.sports_require_new_possession() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.clock_running and not coalesce(old.clock_running,false) and exists (
    select 1 from public.game_possession_clocks where game_id=new.id and state='EXPIRED'
  ) then raise exception 'SET_NEW_POSSESSION_BEFORE_RESUMING'; end if;
  return new;
end $$;
revoke all on function public.sports_require_new_possession() from public,anon,authenticated;
create trigger sports_require_new_possession before update of clock_running on public.games
  for each row execute function public.sports_require_new_possession();
commit;
