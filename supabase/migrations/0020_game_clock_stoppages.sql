-- Server-authoritative stoppages and period expiry.
create or replace function public.handle_game_clock_boundary(
  p_game_id uuid, p_action text, p_period integer, p_anchor timestamptz
) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  g public.games;
  remaining integer;
  duration integer;
  rules jsonb;
  mins numeric;
begin
  select * into g from public.games where id=p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if auth.uid() is null or not exists (
    select 1 from public.organization_members m
    where m.organization_id=g.organization_id and m.user_id=auth.uid()
      and m.active and m.role::text in ('OWNER','ADMIN','STAFF','SCORER','STATISTICIAN')
  ) then raise exception 'FORBIDDEN'; end if;
  if g.status::text <> 'LIVE' then raise exception 'GAME_NOT_LIVE'; end if;
  if p_action not in ('STOP','ELAPSED') then raise exception 'INVALID_CLOCK_ACTION'; end if;
  -- Repeated requests and stale tabs must never advance a second period.
  if g.current_period <> p_period or not g.clock_running
     or g.clock_anchor_at is distinct from p_anchor then
    return to_jsonb(g);
  end if;
  remaining := greatest(0, g.clock_ms - floor(extract(epoch from
    (clock_timestamp()-g.clock_anchor_at))*1000)::integer);
  if p_action='STOP' then
    update public.games set clock_ms=remaining, clock_running=false,
      clock_anchor_at=null, dead_ball_confirmed_at=null
      where id=g.id returning * into g;
  elsif remaining=0 then
    if g.current_period < 4 or g.home_score=g.away_score then
      rules := coalesce(to_jsonb(g)->'rule_snapshot','{}'::jsonb);
      if jsonb_typeof(rules->'rule_settings')='object' then rules:=rules->'rule_settings'; end if;
      if jsonb_typeof(rules->(case when g.current_period<4 then 'periodLengthMinutes' else 'overtimeMinutes' end))='number' then
        mins := (rules->>(case when g.current_period<4 then 'periodLengthMinutes' else 'overtimeMinutes' end))::numeric;
      end if;
      if mins is null or mins<=0 or mins>60 then
        mins := case when g.current_period<4 then 10 else 5 end;
      end if;
      duration := (mins*60000)::integer;
      update public.games set current_period=g.current_period+1, clock_ms=duration,
        clock_running=false, clock_anchor_at=null, dead_ball_confirmed_at=null
        where id=g.id returning * into g;
    else
      update public.games set clock_ms=0, clock_running=false, clock_anchor_at=null,
        dead_ball_confirmed_at=null where id=g.id returning * into g;
    end if;
  end if;
  return to_jsonb(g);
end;
$$;
revoke all on function public.handle_game_clock_boundary(uuid,text,integer,timestamptz) from public, anon;
grant execute on function public.handle_game_clock_boundary(uuid,text,integer,timestamptz) to authenticated;
