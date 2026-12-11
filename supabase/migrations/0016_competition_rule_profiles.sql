create table if not exists public.competition_rule_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 100),
  sport text not null default 'BASKETBALL' check (sport = 'BASKETBALL'),
  rule_settings jsonb not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists competition_rule_profiles_org_name_uq
  on public.competition_rule_profiles (organization_id, lower(name));
create index if not exists competition_rule_profiles_org_updated_idx
  on public.competition_rule_profiles (organization_id, updated_at desc);

alter table public.competition_rule_profiles enable row level security;
create policy competition_rule_profiles_member_read
  on public.competition_rule_profiles for select to authenticated
  using (public.is_org_member(organization_id));
create policy competition_rule_profiles_admin_insert
  on public.competition_rule_profiles for insert to authenticated
  with check (public.has_org_role(organization_id, array['OWNER','ADMIN']::public.org_role[]));
create policy competition_rule_profiles_admin_update
  on public.competition_rule_profiles for update to authenticated
  using (public.has_org_role(organization_id, array['OWNER','ADMIN']::public.org_role[]))
  with check (public.has_org_role(organization_id, array['OWNER','ADMIN']::public.org_role[]));
create policy competition_rule_profiles_admin_delete
  on public.competition_rule_profiles for delete to authenticated
  using (public.has_org_role(organization_id, array['OWNER','ADMIN']::public.org_role[]));
grant select, insert, update, delete on public.competition_rule_profiles to authenticated;

alter table public.competitions
  add column if not exists rule_profile_id uuid references public.competition_rule_profiles(id) on delete set null;
create index if not exists competitions_rule_profile_idx on public.competitions(rule_profile_id);
