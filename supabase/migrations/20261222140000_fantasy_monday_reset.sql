-- SVENHL Fantasy: the week resets on Monday at 08:00 Swedish time instead of Sunday 00:00.
-- By then every game of the weekend, Sunday night's included, has ended, so a week's points and
-- swaps cover whole game nights. Weeks are now named by their Monday.
--
-- A week's prices count games that started before Sunday 12:00 Swedish time, the day before the
-- reset. They are written as soon as the sync has stored those games, so they are known for most
-- of Sunday. Sunday's games count toward the next week's prices.

-- ---------- fantasy weeks ----------

-- Returns the Monday of the week a moment falls in
create or replace function public.fantasy_week(moment timestamptz default now())
returns date
language sql
stable
set search_path = ''
as $$
  select (moment at time zone 'Europe/Stockholm' - interval '8 hours')::date
         - (extract(isodow from moment at time zone 'Europe/Stockholm' - interval '8 hours')::int - 1)
$$;

-- The moment a fantasy week starts: its Monday at 08:00 Swedish time
create or replace function public.fantasy_week_start(week date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (week::timestamp + interval '8 hours') at time zone 'Europe/Stockholm'
$$;

-- When a week's prices stop counting games: Sunday 12:00 Swedish time before the week starts
create or replace function public.fantasy_price_cutoff(week date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((week - 1)::timestamp + interval '12 hours') at time zone 'Europe/Stockholm'
$$;

-- ---------- weeks are named by their Monday ----------

-- Both tables are still empty when this is applied
alter table public.player_prices drop constraint player_prices_week_check;
alter table public.player_prices add constraint player_prices_week_check check (extract(isodow from week) = 1);
comment on table public.player_prices is 'Each player''s price for a fantasy week (the week''s Monday).';

alter table public.swaps drop constraint swaps_week_check;
alter table public.swaps add constraint swaps_week_check check (extract(isodow from week) = 1);

comment on view public.team_points_week is 'Points since the latest Monday 08:00 Swedish time.';

-- ---------- the hourly price job ----------

-- Run every hour by pg_cron (p_now is only for tests). Returns how many prices it wrote.
create or replace function public.ensure_fantasy_prices(p_now timestamptz default now())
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
  -- The coming week's prices as soon as its games are stored, from Sunday 12:00 at the earliest
  if v_read_through >= public.fantasy_price_cutoff(v_week + 7) and p_now >= public.fantasy_price_cutoff(v_week + 7) then
    v_written := v_written + public.write_fantasy_prices(v_season, v_week + 7);
  end if;
  return v_written;
end
$$;

-- create or replace keeps the earlier grants, but to be sure
revoke execute on function public.ensure_fantasy_prices(timestamptz) from public, anon, authenticated;
