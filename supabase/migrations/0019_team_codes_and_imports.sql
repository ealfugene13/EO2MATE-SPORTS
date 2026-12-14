-- Team codes are stable identifiers used by CSV imports and image filenames.
-- Backfill missing/invalid/duplicate legacy values before enforcing the contract.
do $migration$
declare
  item record;
  candidate text;
  base_code text;
  suffix text;
  used_codes text[] := array[]::text[];
  key text;
  attempt integer;
begin
  for item in
    select id, organization_id, name, code
    from public.teams
    order by organization_id, created_at nulls first, id
  loop
    candidate := upper(btrim(coalesce(item.code, '')));
    key := item.organization_id::text || ':' || lower(candidate);
    if candidate !~ '^[A-Z0-9_-]{1,10}$' or key = any(used_codes) then
      base_code := upper(left(regexp_replace(coalesce(item.name, ''), '[^A-Za-z0-9]+', '', 'g'), 8));
      if base_code = '' then base_code := 'TEAM'; end if;
      attempt := 1;
      loop
        suffix := attempt::text;
        candidate := left(base_code, greatest(1, 10 - length(suffix))) || suffix;
        key := item.organization_id::text || ':' || lower(candidate);
        exit when not (key = any(used_codes));
        attempt := attempt + 1;
      end loop;
    end if;
    update public.teams set code = candidate where id = item.id;
    used_codes := array_append(used_codes, item.organization_id::text || ':' || lower(candidate));
  end loop;
end;
$migration$;

alter table public.teams alter column code type varchar(10) using upper(btrim(code));
alter table public.teams alter column code set not null;
alter table public.teams drop constraint if exists teams_code_format_check;
alter table public.teams add constraint teams_code_format_check
  check (code ~ '^[A-Z0-9_-]{1,10}$');
create unique index if not exists teams_organization_code_unique
  on public.teams (organization_id, upper(btrim(code)));

create or replace function public.bulk_import_master_directory_with_codes(
  p_organization_id uuid,
  p_kind text,
  p_rows jsonb,
  p_season_id uuid default null
) returns jsonb
language plpgsql security definer set search_path=public as $function$
declare
  item jsonb;
  v_code text;
  v_name text;
  v_team_name text;
  v_first text;
  v_last text;
  v_jersey integer;
  v_team_id uuid;
  v_player_id uuid;
  v_created integer := 0;
  v_assignments integer := 0;
  v_row_count integer := 0;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if not public.has_org_role(p_organization_id, array['OWNER','ADMIN']::public.org_role[]) then raise exception 'FORBIDDEN'; end if;
  if p_kind is null or p_kind not in ('teams','players') then raise exception 'IMPORT_KIND_INVALID'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'IMPORT_ROWS_OUT_OF_RANGE'; end if;
  if jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 2000 then raise exception 'IMPORT_ROWS_OUT_OF_RANGE'; end if;
  if p_kind = 'players' and not exists (select 1 from public.seasons where id=p_season_id and organization_id=p_organization_id and active=true) then raise exception 'ACTIVE_SEASON_REQUIRED'; end if;

  for item in select value from jsonb_array_elements(p_rows)
  loop
    v_row_count := v_row_count + 1;
    v_code := upper(btrim(coalesce(item->>'team_code','')));
    if v_code !~ '^[A-Z0-9_-]{1,10}$' then raise exception 'TEAM_CODE_INVALID_AT_ROW_%', v_row_count; end if;

    if p_kind = 'teams' then
      v_name := btrim(coalesce(item->>'team_name',''));
      if v_name = '' then raise exception 'TEAM_NAME_REQUIRED_AT_ROW_%', v_row_count; end if;
      if exists(select 1 from public.teams where organization_id=p_organization_id and upper(btrim(code))=v_code and lower(name)<>lower(v_name)) then
        raise exception 'TEAM_CODE_ALREADY_USED_AT_ROW_%', v_row_count;
      end if;
      insert into public.teams(organization_id,name,code,active)
      values(p_organization_id,v_name,v_code,true)
      on conflict (organization_id, (upper(btrim(code)))) do update set name=excluded.name,active=true;
      v_created := v_created + 1;
    else
      v_name := btrim(coalesce(item->>'player_name',''));
      v_jersey := nullif(btrim(coalesce(item->>'jersey_number','')), '')::integer;
      if v_name = '' then raise exception 'PLAYER_NAME_REQUIRED_AT_ROW_%', v_row_count; end if;
      if v_jersey is null or v_jersey < 0 or v_jersey > 99 then raise exception 'JERSEY_NUMBER_INVALID_AT_ROW_%', v_row_count; end if;
      select id,name into v_team_id,v_team_name from public.teams
      where organization_id=p_organization_id and upper(btrim(code))=v_code and coalesce(active,true)
      for update;
      if not found then raise exception 'TEAM_CODE_NOT_FOUND_AT_ROW_%', v_row_count; end if;
      v_first := split_part(v_name, ' ', 1);
      v_last := btrim(substr(v_name, length(v_first)+1));
      if exists(select 1 from public.rosters r where r.season_id=p_season_id and r.team_id=v_team_id and r.jersey_number=v_jersey and r.status='ACTIVE' and not exists(select 1 from public.players p where p.id=r.player_id and lower(p.first_name)=lower(v_first) and lower(p.last_name)=lower(v_last))) then
        raise exception 'JERSEY_NUMBER_ALREADY_USED_AT_ROW_%', v_row_count;
      end if;
      select id into v_player_id from public.players
      where organization_id=p_organization_id and lower(first_name)=lower(v_first) and lower(last_name)=lower(v_last)
      order by active desc nulls last,created_at nulls last limit 1 for update;
      if not found then
        insert into public.players(organization_id,first_name,last_name,active)
        values(p_organization_id,v_first,v_last,true) returning id into v_player_id;
        v_created := v_created + 1;
      end if;
      insert into public.rosters(organization_id,season_id,team_id,player_id,jersey_number,status)
      values(p_organization_id,p_season_id,v_team_id,v_player_id,v_jersey,'ACTIVE')
      on conflict (season_id,team_id,player_id) do update set jersey_number=excluded.jersey_number,status='ACTIVE';
      v_assignments := v_assignments + 1;
    end if;
  end loop;

  return jsonb_build_object(
    case when p_kind='teams' then 'teams_processed' else 'players_created' end, v_created,
    'assignments', v_assignments,
    'rows_processed', v_row_count
  );
end;
$function$;
revoke all on function public.bulk_import_master_directory_with_codes(uuid,text,jsonb,uuid) from public;
grant execute on function public.bulk_import_master_directory_with_codes(uuid,text,jsonb,uuid) to authenticated;
