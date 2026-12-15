begin;
-- Seed each completed group independently. A missing game, unfinished game,
-- or tied score keeps that group unqualified.
create or replace function public.advance_group_bracket(p_competition_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare
  v_q integer; v_round integer; v_slot integer; v_side text;
  r record; m public.competition_matches%rowtype; v_game uuid;
begin
  perform 1 from public.competitions where id=p_competition_id and format='GROUP_BRACKET' for update;
  if not found then return; end if;
  select qualifiers_per_group into v_q from public.competition_group_settings where competition_id=p_competition_id;
  if v_q is null or v_q not in (1,2) then return; end if;
  select min(round_no) into v_round from public.competition_matches
    where competition_id=p_competition_id and stage_code='KNOCKOUT';
  if v_round is null then return; end if;

  for r in
    with complete_groups as (
      select cm.group_no from public.competition_matches cm
      left join public.games g on g.id=cm.game_id
      where cm.competition_id=p_competition_id and cm.stage_code='GROUP'
      group by cm.group_no
      having count(*)=count(g.id) and bool_and(g.status::text='FINAL'
        and g.home_score is not null and g.away_score is not null and g.home_score<>g.away_score)
    ), sides as (
      select cm.group_no,g.home_team_id team_id,g.home_score pf,g.away_score pa,
        case when g.home_score>g.away_score then 1 else 0 end win
      from public.competition_matches cm join public.games g on g.id=cm.game_id
      where cm.competition_id=p_competition_id and cm.stage_code='GROUP' and g.status::text='FINAL'
      union all
      select cm.group_no,g.away_team_id,g.away_score,g.home_score,
        case when g.away_score>g.home_score then 1 else 0 end
      from public.competition_matches cm join public.games g on g.id=cm.game_id
      where cm.competition_id=p_competition_id and cm.stage_code='GROUP' and g.status::text='FINAL'
    ), totals as (
      select a.group_no,t.id team_id,t.name,coalesce(sum(s.win),0) wins,
        coalesce(sum(s.pf-s.pa),0) diff,coalesce(sum(s.pf),0) pf
      from public.competition_group_assignments a join public.teams t on t.id=a.team_id
      join complete_groups cg on cg.group_no=a.group_no
      left join sides s on s.group_no=a.group_no and s.team_id=a.team_id
      where a.competition_id=p_competition_id group by a.group_no,t.id,t.name
    ), ranked as (
      select *,row_number() over(partition by group_no order by wins desc,diff desc,pf desc,name,team_id) rn,
        count(*) over(partition by group_no) n from totals
    )
    select group_no,team_id,rn from ranked where rn<=v_q and n>=v_q order by group_no,rn
  loop
    if v_q=1 then
      v_slot:=(r.group_no+1)/2; v_side:=case when r.group_no%2=1 then 'home' else 'away' end;
    elsif r.group_no%2=1 and r.rn=1 then v_slot:=((r.group_no-1)/2)*2+1; v_side:='home';
    elsif r.group_no%2=0 and r.rn=2 then v_slot:=((r.group_no-1)/2)*2+1; v_side:='away';
    elsif r.group_no%2=0 and r.rn=1 then v_slot:=((r.group_no-1)/2)*2+2; v_side:='home';
    else v_slot:=((r.group_no-1)/2)*2+2; v_side:='away'; end if;
    if v_side='home' then
      update public.competition_matches set home_team_id=r.team_id
      where competition_id=p_competition_id and stage_code='KNOCKOUT' and round_no=v_round
        and slot_no=v_slot and home_team_id is null and game_id is null;
    else
      update public.competition_matches set away_team_id=r.team_id
      where competition_id=p_competition_id and stage_code='KNOCKOUT' and round_no=v_round
        and slot_no=v_slot and away_team_id is null and game_id is null;
    end if;
  end loop;
  for m in select * from public.competition_matches
    where competition_id=p_competition_id and stage_code='KNOCKOUT' and round_no=v_round
      and home_team_id is not null and away_team_id is not null and game_id is null for update
  loop
    insert into public.games(organization_id,competition_id,season_id,home_team_id,away_team_id,status)
      select organization_id,id,season_id,m.home_team_id,m.away_team_id,'SCHEDULED'
      from public.competitions where id=p_competition_id returning id into v_game;
    update public.competition_matches set game_id=v_game,status='READY' where id=m.id;
  end loop;
end $$;
revoke all on function public.advance_group_bracket(uuid) from public,anon,authenticated;
-- Backfill completed groups in already-generated brackets.
do $$
declare c record;
begin
  for c in select id from public.competitions where format='GROUP_BRACKET' and status::text='ACTIVE'
  loop perform public.advance_group_bracket(c.id); end loop;
end $$;
commit;
