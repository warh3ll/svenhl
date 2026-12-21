-- SVENHL Fantasy, step 3: player prices (see docs/fantasy-plan.md, "Prices and budget").
--
-- Every hour pg_cron runs ensure_fantasy_prices(), which
--   * gives every player in the pool a price for the current fantasy week (a player new to the
--     pool gets his price within the hour)
--   * from Saturday 22:00 Swedish time writes the coming week's prices, so they are known before
--     the Sunday 00:00 reset
-- A week's prices count games that started before Saturday 12:00 Swedish time. Saturday's games
-- start in the evening and may still be on at the reset, so they count toward the next week.
-- Prices are only written once the sync has stored every game that counts (fantasy_sync_status).

-- ---------- settings ----------

alter table public.settings
  add column form_weight numeric not null default 0.5 check (form_weight between 0 and 1);
comment on column public.settings.form_weight is
  'Share of the weekly target price from the last form_games games; the rest is from the season so far.';

-- ---------- how far the sync has got ----------

create table public.fantasy_sync_status (
  season text primary key check (season ~ '^\d{8}$'),
  read_through timestamptz not null,
  updated_at timestamptz not null default now()
);
comment on table public.fantasy_sync_status is
  'Written by the sync: every regular season game that started before read_through is stored.';
alter table public.fantasy_sync_status enable row level security;
revoke all on public.fantasy_sync_status from anon, authenticated;

-- ---------- price functions ----------

-- When a week's prices stop counting games: Saturday 12:00 Swedish time before the week starts
create function public.fantasy_price_cutoff(week date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((week - 1)::timestamp + interval '12 hours') at time zone 'Europe/Stockholm'
$$;

-- What each player in the pool would cost from the games that started before p_cutoff.
--   * Without p_with_form: the starting-price formula on the season so far.
--   * With p_with_form: his value blends in his last form_games games, which gives the target a
--     weekly price moves toward.
-- Skaters count the games they played, goalies the games they dressed for, so an injury never
-- lowers a price. games_since counts those games from p_since, to freeze the price of a player
-- who didn't play in a week.
create function public.fantasy_target_prices(
  p_season text,
  p_cutoff timestamptz,
  p_with_form boolean default false,
  p_since timestamptz default null
)
returns table (player_id int, slot text, games int, value numeric, target int, games_since int)
language sql
stable
set search_path = ''
as $$
  with s as (
    select * from public.settings where season = p_season
  ),
  counted as (
    select g.player_id, g.game_start, g.points::numeric as points
    from public.player_game_points g
    join public.fantasy_players p on p.season = g.season and p.player_id = g.player_id
    where g.season = p_season and g.game_start < p_cutoff and (g.played or p.slot = 'G')
  ),
  totals as (
    select
      p.player_id,
      p.slot,
      count(c.player_id)::int as games,
      coalesce(sum(c.points), 0) as points,
      (count(c.player_id) filter (where c.game_start >= p_since))::int as games_since
    from public.fantasy_players p
    left join counted c on c.player_id = p.player_id
    where p.season = p_season
    group by p.player_id, p.slot
  ),
  position_average as (
    select slot, sum(points) / nullif(sum(games), 0) as ppg
    from totals
    group by slot
  ),
  form as (
    select r.player_id, avg(r.points) as ppg
    from (
      select c.player_id, c.points, row_number() over (partition by c.player_id order by c.game_start desc) as n
      from counted c
    ) r
    cross join s
    where r.n <= s.form_games
    group by r.player_id
  ),
  valued as (
    select
      t.player_id,
      t.slot,
      t.games,
      t.games_since,
      -- Points per game, pulled toward the position's average while he has few games
      case
        when p_with_form and f.ppg is not null then
          (1 - s.form_weight) * coalesce((t.points + s.full_weight_games * a.ppg) / nullif(t.games + s.full_weight_games, 0), a.ppg, 0)
          + s.form_weight * f.ppg
        else
          coalesce((t.points + s.full_weight_games * a.ppg) / nullif(t.games + s.full_weight_games, 0), a.ppg, 0)
      end as value
    from totals t
    cross join s
    left join position_average a on a.slot = t.slot
    left join form f on f.player_id = t.player_id
  ),
  scored as (
    select
      v.*,
      case
        -- Goalies by how far apart their values are: with about 9 of them, each step in a
        -- ranking would be a big price jump
        when v.slot = 'G' then
          (v.value - min(v.value) over w) / greatest(max(v.value) over w - min(v.value) over w, 0.000001)
        -- Skaters by rank within their position
        else (percent_rank() over (partition by v.slot order by v.value))::numeric
      end as points_score
    from valued v
    window w as (partition by v.slot)
  ),
  cap_scored as (
    select sc.player_id, (percent_rank() over (partition by sc.slot order by c.cap_hit))::numeric as cap_score
    from scored sc
    join public.player_cap_hits c on c.season = p_season and c.player_id = sc.player_id
  )
  select
    sc.player_id,
    sc.slot,
    sc.games,
    round(sc.value, 4),
    -- Blend the scores, then put them on the curve from the lowest to the highest price
    round(
      s.lowest_price + (s.highest_price - s.lowest_price) * power(
        case
          when cs.cap_score is null then sc.points_score
          else (s.points_weight * sc.points_score + s.cap_weight * cs.cap_score) / (s.points_weight + s.cap_weight)
        end,
        s.curve
      )
    )::int,
    sc.games_since
  from scored sc
  cross join s
  left join cap_scored cs on cs.player_id = sc.player_id
$$;

-- Writes a week's price for every player in the pool who has none for it yet; returns how many.
-- The first week of a season gets starting prices. In later weeks each price moves toward its
-- target by at most weekly_price_limit, a player who didn't play since the last prices keeps
-- his price, and a player new to the pool gets his target.
create function public.write_fantasy_prices(p_season text, p_week date)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.settings;
  v_last_week date;
  v_written int;
begin
  select * into v_settings from public.settings where season = p_season;
  if not found then
    return 0;
  end if;
  -- One writer at a time per season, so two runs never work out the same week together
  perform pg_advisory_xact_lock(hashtext('fantasy_prices_' || p_season));

  select max(week) into v_last_week
  from public.player_prices
  where season = p_season and week < p_week;

  insert into public.player_prices (season, player_id, week, price)
  select
    p_season,
    t.player_id,
    p_week,
    case
      when last.price is null then t.target
      when t.games_since = 0 then last.price
      else greatest(v_settings.lowest_price, least(v_settings.highest_price,
        last.price + greatest(-v_settings.weekly_price_limit, least(v_settings.weekly_price_limit, t.target - last.price))))
    end
  from public.fantasy_target_prices(
    p_season,
    public.fantasy_price_cutoff(p_week),
    v_last_week is not null,
    case when v_last_week is not null then public.fantasy_price_cutoff(v_last_week) end
  ) t
  left join lateral (
    select pp.price
    from public.player_prices pp
    where pp.season = p_season and pp.player_id = t.player_id and pp.week < p_week
    order by pp.week desc
    limit 1
  ) last on true
  on conflict (season, player_id, week) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end
$$;

-- Run every hour by pg_cron (p_now is only for tests). Returns how many prices it wrote.
create function public.ensure_fantasy_prices(p_now timestamptz default now())
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_season text;
  v_read_through timestamptz;
  v_week date := public.fantasy_week(p_now);
  v_written int := 0;
begin
  select max(season) into v_season from public.settings;
  select read_through into v_read_through from public.fantasy_sync_status where season = v_season;
  if v_season is null or v_read_through is null then
    return 0;
  end if;

  -- A week's prices only once every game they count is stored. Until then players keep their
  -- latest price (fantasy_current_prices).
  if v_read_through >= public.fantasy_price_cutoff(v_week) then
    v_written := public.write_fantasy_prices(v_season, v_week);
  end if;
  -- The coming week's prices from Saturday 22:00, two hours before the reset: late enough for the
  -- sync to have stored Friday's games, which end in the Swedish morning
  if p_now >= public.fantasy_week_start(v_week + 7) - interval '2 hours'
     and v_read_through >= public.fantasy_price_cutoff(v_week + 7) then
    v_written := v_written + public.write_fantasy_prices(v_season, v_week + 7);
  end if;
  return v_written;
end
$$;

-- ---------- current prices, for the site ----------

-- Each player's price now: his price for the current week, or his latest one before it
create view public.fantasy_current_prices with (security_invoker = true) as
select distinct on (pp.season, pp.player_id)
  pp.season,
  pp.player_id,
  pp.price,
  pp.week
from public.player_prices pp
where pp.week <= public.fantasy_week()
order by pp.season, pp.player_id, pp.week desc;

-- ---------- access ----------

revoke all on public.fantasy_current_prices from anon, authenticated;
grant select on public.fantasy_current_prices to anon, authenticated;

-- The price functions read the private cap hits and write prices: only for the database itself.
-- Supabase grants execute on new functions to anon and authenticated, so those are revoked too.
revoke execute on function public.fantasy_target_prices(text, timestamptz, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.write_fantasy_prices(text, date) from public, anon, authenticated;
revoke execute on function public.ensure_fantasy_prices(timestamptz) from public, anon, authenticated;

-- ---------- the hourly job ----------

-- pg_cron is part of Supabase; the local test database (PGlite) doesn't have it
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    grant usage on schema cron to postgres;
    grant all privileges on all tables in schema cron to postgres;
    perform cron.schedule('fantasy-prices', '7 * * * *', 'select public.ensure_fantasy_prices()');
    -- Supabase never clears the job history by itself
    perform cron.schedule(
      'fantasy-cron-cleanup',
      '37 3 * * *',
      $$delete from cron.job_run_details where end_time < now() - interval '14 days'$$
    );
  else
    raise notice 'pg_cron is not available: prices are only written by calling public.ensure_fantasy_prices()';
  end if;
end
$do$;
