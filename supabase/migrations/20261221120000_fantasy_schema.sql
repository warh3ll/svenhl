-- SVENHL Fantasy, step 1: tables, views and access rules (see docs/fantasy-plan.md).
--
-- Who writes what:
--   * the sync (scripts/sync.mjs) writes stats, players and rank snapshots with the service-role
--     key, which bypasses row level security
--   * the weekly price job (step 3) and the team functions (step 5) are database functions
--   * the browser (anon key, signed in or not) only reads, and never sees player_cap_hits

-- ---------- fantasy weeks ----------

-- A fantasy week starts on Sunday at 00:00 Swedish time, when swaps reset and prices change.
-- Returns the Sunday of the week a moment falls in.
create function public.fantasy_week(moment timestamptz default now())
returns date
language sql
stable
set search_path = ''
as $$
  select (moment at time zone 'Europe/Stockholm')::date
         - extract(dow from moment at time zone 'Europe/Stockholm')::int
$$;

-- The moment a fantasy week starts
create function public.fantasy_week_start(week date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select week::timestamp at time zone 'Europe/Stockholm'
$$;

-- ---------- settings ----------

create table public.scoring (
  event text primary key
    check (event in ('goal', 'assist', 'blocked_shot', 'penalty_minute', 'win', 'shutout', 'save')),
  points numeric not null
);
comment on table public.scoring is
  'Fantasy points per event. Points are computed from the stored stats, so a change here recalculates every game.';

create table public.settings (
  season text primary key check (season ~ '^\d{8}$'),
  points_weight numeric not null check (points_weight >= 0),
  cap_weight numeric not null check (cap_weight >= 0),
  lowest_price int not null check (lowest_price > 0),
  highest_price int not null,
  curve numeric not null check (curve > 0),
  full_weight_games numeric not null check (full_weight_games >= 0),
  budget int not null check (budget > 0),
  form_games int not null check (form_games > 0),
  weekly_price_limit int not null check (weekly_price_limit >= 0),
  weekly_swaps int not null check (weekly_swaps >= 0),
  check (highest_price > lowest_price),
  check (points_weight + cap_weight > 0)
);
comment on table public.settings is 'Pricing settings and budget, one row per season.';
comment on column public.settings.full_weight_games is
  'Games before a player''s own stats count fully; with fewer, his points per game are pulled toward his position''s average.';
comment on column public.settings.form_games is 'Recent games that count as form in the weekly price change.';
comment on column public.settings.weekly_price_limit is 'Most coins a price can move in one week.';

-- ---------- players and stats ----------

create table public.fantasy_players (
  season text not null check (season ~ '^\d{8}$'),
  player_id int not null,
  slot text not null check (slot in ('G', 'D', 'F')),
  team text not null,
  status text not null default 'playing' check (status in ('playing', 'scratched', 'out')),
  out_since timestamptz,
  primary key (season, player_id),
  check ((status = 'playing') = (out_since is null))
);
comment on table public.fantasy_players is
  'Swedes who can be picked. Names, logos and headshots come from the site''s own player files.';
comment on column public.fantasy_players.out_since is
  'Start of the first team game he missed (for a goalie: wasn''t dressed for); empty while he plays.';

create table public.player_game_stats (
  season text not null check (season ~ '^\d{8}$'),
  game_id bigint not null,
  game_start timestamptz not null,
  player_id int not null,
  team text not null,
  played boolean not null default true,
  goals int not null default 0,
  assists int not null default 0,
  blocked_shots int not null default 0,
  penalty_minutes int not null default 0,
  win boolean not null default false,
  shutout boolean not null default false,
  saves int not null default 0,
  primary key (game_id, player_id)
);
comment on table public.player_game_stats is
  'One stat line per Swede per game. A goalie who dressed as backup has a row with played = false, so games dressed can be counted.';
create index player_game_stats_player on public.player_game_stats (season, player_id, game_start);

-- Cap hits blend into the starting price. Private: no access for the browser (see grants below).
create table public.player_cap_hits (
  season text not null check (season ~ '^\d{8}$'),
  player_id int not null,
  cap_hit numeric not null check (cap_hit > 0),
  primary key (season, player_id)
);
comment on table public.player_cap_hits is
  'Cap hits in millions of USD, entered by hand once a season. Private: never shown on the site.';

create table public.player_prices (
  season text not null check (season ~ '^\d{8}$'),
  player_id int not null,
  week date not null check (extract(dow from week) = 0),
  price int not null check (price > 0),
  primary key (season, player_id, week)
);
comment on table public.player_prices is 'Each player''s price for a fantasy week (the week''s Sunday).';
create index player_prices_week on public.player_prices (season, week);

-- ---------- teams ----------

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id) on delete cascade,
  season text not null check (season ~ '^\d{8}$'),
  name text not null check (char_length(name) between 3 and 30 and name = btrim(name)),
  coins int not null check (coins >= 0),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (owner, season)
);
comment on table public.teams is 'One team per account per season. coins is the team''s coin balance.';
comment on column public.teams.hidden is 'Set by the site owner to take a team off the leaderboard.';
create unique index teams_unique_name on public.teams (season, lower(name));

create table public.picks (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams (id) on delete cascade,
  player_id int not null,
  slot text not null check (slot in ('G', 'D', 'F')),
  bought_for int not null check (bought_for > 0),
  sold_for int check (sold_for > 0),
  added_at timestamptz not null default now(),
  removed_at timestamptz,
  check (removed_at is null or removed_at >= added_at),
  check ((removed_at is null) = (sold_for is null))
);
comment on table public.picks is
  'Every player a team has held. A pick scores from games that start at or after added_at and before removed_at.';
create index picks_team on public.picks (team_id);
-- A player can be on a team only once at a time
create unique index picks_one_active on public.picks (team_id, player_id) where removed_at is null;

create table public.swaps (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams (id) on delete cascade,
  week date not null check (extract(dow from week) = 0),
  player_out int not null,
  player_in int not null,
  made_at timestamptz not null default now()
);
comment on table public.swaps is 'Swaps made, to count each week''s swaps.';
create index swaps_team_week on public.swaps (team_id, week);

create table public.rank_snapshots (
  team_id uuid not null references public.teams (id) on delete cascade,
  board text not null check (board in ('season', 'week')),
  taken_at timestamptz not null,
  rank int not null check (rank > 0),
  points numeric not null,
  primary key (team_id, board, taken_at)
);
comment on table public.rank_snapshots is
  'Ranks saved by the sync after new stats, for the leaderboard''s change since the last update.';

-- ---------- points ----------

-- Views run with the caller's rights (security_invoker), so the tables' access rules still apply.

-- Each stat line's fantasy points. A backup goalie's line is all zeros, so it scores 0.
create view public.player_game_points with (security_invoker = true) as
select
  s.season,
  s.game_id,
  s.game_start,
  s.player_id,
  s.team,
  s.played,
  s.goals * p.goal
    + s.assists * p.assist
    + s.blocked_shots * p.blocked_shot
    + s.penalty_minutes * p.penalty_minute
    + s.win::int * p.win
    + s.shutout::int * p.shutout
    + s.saves * p.save as points
from public.player_game_stats s
cross join (
  select
    coalesce(max(points) filter (where event = 'goal'), 0) as goal,
    coalesce(max(points) filter (where event = 'assist'), 0) as assist,
    coalesce(max(points) filter (where event = 'blocked_shot'), 0) as blocked_shot,
    coalesce(max(points) filter (where event = 'penalty_minute'), 0) as penalty_minute,
    coalesce(max(points) filter (where event = 'win'), 0) as win,
    coalesce(max(points) filter (where event = 'shutout'), 0) as shutout,
    coalesce(max(points) filter (where event = 'save'), 0) as save
  from public.scoring
) p;

-- The games each pick scores from: a game on when a player is swapped out still counts for
-- the team that had him; one on when he is swapped in doesn't count for his new team.
create view public.pick_points with (security_invoker = true) as
select
  k.id as pick_id,
  k.team_id,
  k.player_id,
  k.slot,
  g.game_id,
  g.game_start,
  g.points
from public.picks k
join public.teams t on t.id = k.team_id
join public.player_game_points g
  on g.player_id = k.player_id
  and g.season = t.season
  and g.game_start >= k.added_at
  and (k.removed_at is null or g.game_start < k.removed_at);

create view public.team_points_season with (security_invoker = true) as
select
  t.id as team_id,
  t.season,
  t.name,
  t.owner,
  coalesce(sum(p.points), 0) as points,
  rank() over (partition by t.season order by coalesce(sum(p.points), 0) desc) as rank
from public.teams t
left join public.pick_points p on p.team_id = t.id
where not t.hidden
group by t.id;

-- Points since the latest Sunday 00:00 Swedish time
create view public.team_points_week with (security_invoker = true) as
select
  t.id as team_id,
  t.season,
  t.name,
  t.owner,
  coalesce(sum(p.points), 0) as points,
  rank() over (partition by t.season order by coalesce(sum(p.points), 0) desc) as rank
from public.teams t
left join public.pick_points p
  on p.team_id = t.id
  and p.game_start >= public.fantasy_week_start(public.fantasy_week())
where not t.hidden
group by t.id;

-- ---------- access ----------

alter table public.scoring enable row level security;
alter table public.settings enable row level security;
alter table public.fantasy_players enable row level security;
alter table public.player_game_stats enable row level security;
alter table public.player_cap_hits enable row level security;
alter table public.player_prices enable row level security;
alter table public.teams enable row level security;
alter table public.picks enable row level security;
alter table public.swaps enable row level security;
alter table public.rank_snapshots enable row level security;

-- The browser only reads. Writes go through the service role or, later, database functions.
revoke all on
  public.scoring, public.settings, public.fantasy_players, public.player_game_stats,
  public.player_cap_hits, public.player_prices, public.teams, public.picks, public.swaps,
  public.rank_snapshots, public.player_game_points, public.pick_points,
  public.team_points_season, public.team_points_week
  from anon, authenticated;
grant select on
  public.scoring, public.settings, public.fantasy_players, public.player_game_stats,
  public.player_prices, public.teams, public.picks, public.swaps, public.rank_snapshots,
  public.player_game_points, public.pick_points, public.team_points_season, public.team_points_week
  to anon, authenticated;
-- player_cap_hits: no grant and no policy, so the browser can't read it at all

create policy "Everyone can read" on public.scoring for select to anon, authenticated using (true);
create policy "Everyone can read" on public.settings for select to anon, authenticated using (true);
create policy "Everyone can read" on public.fantasy_players for select to anon, authenticated using (true);
create policy "Everyone can read" on public.player_game_stats for select to anon, authenticated using (true);
create policy "Everyone can read" on public.player_prices for select to anon, authenticated using (true);

-- Hidden teams are only visible to their owner
create policy "Visible teams, and your own" on public.teams for select to anon, authenticated
  using (not hidden or owner = (select auth.uid()));

-- Picks and ranks of the teams you can see
create policy "Picks of visible teams" on public.picks for select to anon, authenticated
  using (exists (select 1 from public.teams t where t.id = team_id));
create policy "Ranks of visible teams" on public.rank_snapshots for select to anon, authenticated
  using (exists (select 1 from public.teams t where t.id = team_id));

-- Your own swaps only
create policy "Your own swaps" on public.swaps for select to authenticated
  using (exists (select 1 from public.teams t where t.id = team_id and t.owner = (select auth.uid())));

-- ---------- starting values ----------

insert into public.scoring (event, points) values
  ('goal', 2),
  ('assist', 1),
  ('blocked_shot', 0.2),
  ('penalty_minute', -0.25),
  ('win', 2),
  ('shutout', 3),
  ('save', 0.05);

insert into public.settings (
  season, points_weight, cap_weight, lowest_price, highest_price, curve, full_weight_games,
  budget, form_games, weekly_price_limit, weekly_swaps
) values ('20262027', 0.85, 0.15, 40, 150, 2, 20, 500, 5, 10, 2);
