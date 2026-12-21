-- SVENHL Fantasy, step 2: what the sync keeps track of (see docs/fantasy-plan.md).
-- Both are only for the sync (service role): the browser can't read them.

-- Finished games the sync has read, so it fetches each older game once, including games in which
-- no Swede played (those leave no rows in player_game_stats).
create table public.fantasy_synced_games (
  game_id bigint primary key,
  season text not null check (season ~ '^\d{8}$'),
  game_start timestamptz not null,
  synced_at timestamptz not null default now()
);
comment on table public.fantasy_synced_games is 'Finished games the sync has read stats from.';
create index fantasy_synced_games_season on public.fantasy_synced_games (season);

-- Each player's latest game: played for skaters, dressed for goalies (a backup goalie has a row
-- with played = false). The sync compares it with his team's games to tell who is out.
create view public.fantasy_last_games with (security_invoker = true) as
select season, player_id, max(game_start) as last_game
from public.player_game_stats
group by season, player_id;

alter table public.fantasy_synced_games enable row level security;
revoke all on public.fantasy_synced_games, public.fantasy_last_games from anon, authenticated;
