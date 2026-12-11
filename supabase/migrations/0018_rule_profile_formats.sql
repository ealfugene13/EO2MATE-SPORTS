alter table public.competition_rule_profiles
  add column if not exists competition_format text not null default 'ROUND_ROBIN_SINGLE'
    check (competition_format in ('ROUND_ROBIN_SINGLE','ROUND_ROBIN_DOUBLE','SINGLE_ELIMINATION','GROUP_BRACKET')),
  add column if not exists game_format text not null default 'BASKETBALL_5V5'
    check (game_format in ('BASKETBALL_5V5'));

alter table public.competitions
  add column if not exists game_format text not null default 'BASKETBALL_5V5'
    check (game_format in ('BASKETBALL_5V5'));
