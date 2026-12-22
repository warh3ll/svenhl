-- SVENHL Fantasy step 6 (docs/fantasy-plan.md): the leaderboard.
--
-- Only adds read-only views for the page; nothing existing changes. The sync already saves every
-- team's rank after new games (rank_snapshots), which gives each team's change since the last update.

-- ---------- the last two updates ----------

-- Finding them stays quick however many snapshots there are
create index rank_snapshots_board_taken_at on public.rank_snapshots (board, taken_at);

-- When a board was last updated, and the update before that. The weekly board only counts this
-- week's updates, so on Monday every team starts without a change. p_now is only for tests.
create function public.fantasy_board_updates(p_board text, p_now timestamptz default now())
returns table (latest timestamptz, previous timestamptz)
language sql
stable
set search_path = ''
as $$
  with since as (
    select case
      when p_board = 'week' then public.fantasy_week_start(public.fantasy_week(p_now))
      else '-infinity'::timestamptz
    end as t
  ),
  latest as (
    select max(s.taken_at) as t
    from public.rank_snapshots s, since
    where s.board = p_board and s.taken_at >= since.t and s.taken_at <= p_now
  )
  select
    latest.t,
    (
      select max(s.taken_at)
      from public.rank_snapshots s, since
      where s.board = p_board and s.taken_at >= since.t and s.taken_at < latest.t
    )
  from latest
$$;

-- ---------- the leaderboard ----------

-- Both boards, with each team's rank at the update before the latest one (null for a team that
-- wasn't on the board then). Hidden teams are left out, as in team_points_season and _week.
create view public.fantasy_leaderboard with (security_invoker = true) as
select
  'season'::text as board,
  b.season,
  b.team_id,
  b.name,
  b.points,
  b.rank::int as rank,
  s.rank as previous_rank,
  u.latest as updated_at
from public.team_points_season b
cross join public.fantasy_board_updates('season') u
left join public.rank_snapshots s
  on s.team_id = b.team_id and s.board = 'season' and s.taken_at = u.previous
union all
select
  'week',
  b.season,
  b.team_id,
  b.name,
  b.points,
  b.rank::int,
  s.rank,
  u.latest
from public.team_points_week b
cross join public.fantasy_board_updates('week') u
left join public.rank_snapshots s
  on s.team_id = b.team_id and s.board = 'week' and s.taken_at = u.previous;

-- ---------- a team's games ----------

-- Every game a team's players have scored from for it, with the stats behind the points
create view public.fantasy_pick_games with (security_invoker = true) as
select
  k.pick_id,
  k.team_id,
  k.player_id,
  k.slot,
  k.game_id,
  k.game_start,
  k.points,
  s.team,
  s.played,
  s.goals,
  s.assists,
  s.blocked_shots,
  s.penalty_minutes,
  s.win,
  s.shutout,
  s.saves
from public.pick_points k
join public.player_game_stats s on s.game_id = k.game_id and s.player_id = k.player_id;

-- ---------- access ----------

revoke all on public.fantasy_leaderboard, public.fantasy_pick_games from anon, authenticated;
grant select on public.fantasy_leaderboard, public.fantasy_pick_games to anon, authenticated;
-- The views call it with the reader's rights; it only returns two times
grant execute on function public.fantasy_board_updates(text, timestamptz) to anon, authenticated;
