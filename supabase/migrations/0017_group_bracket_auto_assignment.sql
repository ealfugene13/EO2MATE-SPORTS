create or replace function public.auto_assign_competition_groups(
  p_competition_id uuid,
  p_group_count integer,
  p_qualifiers_per_group integer
) returns integer
language plpgsql security definer set search_path=public as $function$
declare
  v_comp public.competitions%rowtype;
  v_team_count integer;
  v_qualifier_total integer;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_comp from public.competitions where id=p_competition_id for update;
  if not found then raise exception 'COMPETITION_NOT_FOUND'; end if;
  if v_comp.status <> 'APPROVED' then raise exception 'COMPETITION_MUST_BE_APPROVED'; end if;
  if v_comp.format <> 'GROUP_BRACKET' then raise exception 'GROUP_BRACKET_FORMAT_REQUIRED'; end if;
  if not public.has_org_role(v_comp.organization_id,array['OWNER']::public.org_role[]) then raise exception 'ONLY_OWNER_CAN_START_COMPETITION'; end if;
  if p_group_count not between 2 and 16 then raise exception 'GROUP_COUNT_OUT_OF_RANGE'; end if;
  if p_qualifiers_per_group not between 1 and 2 then raise exception 'QUALIFIERS_OUT_OF_RANGE'; end if;
  v_qualifier_total := p_group_count * p_qualifiers_per_group;
  if (v_qualifier_total & (v_qualifier_total - 1)) <> 0 then raise exception 'QUALIFIER_TOTAL_MUST_BE_POWER_OF_TWO'; end if;
  if exists(select 1 from public.competition_matches where competition_id=p_competition_id)
     or exists(select 1 from public.games where competition_id=p_competition_id) then
    raise exception 'FIXTURES_ALREADY_GENERATED';
  end if;

  select count(*) into v_team_count from public.competition_teams where competition_id=p_competition_id;
  if v_team_count < p_group_count * greatest(2,p_qualifiers_per_group) then
    raise exception 'NOT_ENOUGH_TEAMS_FOR_GROUPS_AND_QUALIFIERS';
  end if;

  insert into public.competition_group_settings(competition_id,organization_id,group_count,qualifiers_per_group,updated_by,updated_at)
  values(p_competition_id,v_comp.organization_id,p_group_count,p_qualifiers_per_group,auth.uid(),now())
  on conflict(competition_id) do update set
    group_count=excluded.group_count,
    qualifiers_per_group=excluded.qualifiers_per_group,
    updated_by=excluded.updated_by,
    updated_at=excluded.updated_at;

  delete from public.competition_group_assignments where competition_id=p_competition_id;
  with shuffled as (
    select ct.team_id, row_number() over(order by gen_random_uuid()) as rn
    from public.competition_teams ct
    where ct.competition_id=p_competition_id
  )
  insert into public.competition_group_assignments(competition_id,organization_id,team_id,group_no)
  select p_competition_id,v_comp.organization_id,team_id,(((rn-1)::integer % p_group_count)+1)
  from shuffled;

  return v_team_count;
end;
$function$;
revoke all on function public.auto_assign_competition_groups(uuid,integer,integer) from public;
grant execute on function public.auto_assign_competition_groups(uuid,integer,integer) to authenticated;
revoke all on function public.save_competition_group_plan(uuid,integer,integer,jsonb) from public, authenticated;
