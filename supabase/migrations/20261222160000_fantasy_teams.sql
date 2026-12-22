-- SVENHL Fantasy, step 5: building a team, swaps and renaming (see docs/fantasy-plan.md).
--
-- The browser never writes to the tables. A signed-in user calls create_team, swap_player or
-- rename_team, which check the rules and write as the database. Each passes the user and the
-- moment of the change to an inner function (fantasy_create_team and so on), so the tests can try
-- the rules at any moment; only the database itself can call the inner functions.
--
-- A refused change raises an error whose message is a short code, such as 'over_budget'. The
-- page shows its own text for each code.

-- ---------- the current season ----------

-- Teams are built for the latest season with settings. A new season starts when its settings
-- row is added.
create function public.fantasy_season()
returns text
language sql
stable
set search_path = ''
as $$
  select max(season) from public.settings
$$;

-- What the team page needs to know about now: the season, this fantasy week and when it started,
-- the budget and the swaps per week.
create view public.fantasy_now with (security_invoker = true) as
select
  s.season,
  public.fantasy_week() as week,
  public.fantasy_week_start(public.fantasy_week()) as week_start,
  s.budget,
  s.weekly_swaps
from public.settings s
where s.season = public.fantasy_season();

-- A player's price at a moment: the latest price set for a week that has started by then.
create function public.fantasy_price(p_season text, p_player int, p_now timestamptz)
returns int
language sql
stable
set search_path = ''
as $$
  select price
  from public.player_prices
  where season = p_season and player_id = p_player and week <= public.fantasy_week(p_now)
  order by week desc
  limit 1
$$;

-- ---------- totals for the team page and the leaderboard ----------

-- Each player's season so far: games played (for a goalie, games he played in, not only dressed
-- for) and fantasy points.
create view public.fantasy_player_totals with (security_invoker = true) as
select
  season,
  player_id,
  count(*) filter (where played) as games,
  coalesce(sum(points), 0) as points
from public.player_game_points
group by season, player_id;

-- What each pick has earned for its team: the games it counts (see pick_points) and their points.
create view public.fantasy_pick_totals with (security_invoker = true) as
select
  k.id as pick_id,
  k.team_id,
  k.player_id,
  k.slot,
  k.bought_for,
  k.sold_for,
  k.added_at,
  k.removed_at,
  count(g.game_id) filter (where g.played) as games,
  coalesce(sum(g.points), 0) as points
from public.picks k
join public.teams t on t.id = k.team_id
left join public.player_game_points g
  on g.player_id = k.player_id
  and g.season = t.season
  and g.game_start >= k.added_at
  and (k.removed_at is null or g.game_start < k.removed_at)
group by k.id;

-- ---------- team names ----------

create table public.team_name_blocklist (
  word text primary key check (word ~ '^[a-zåäöé]+$'),
  whole_word boolean not null default false
);
comment on table public.team_name_blocklist is
  'Words a team name can''t contain, at the start of any word in it (so endings such as -ing are caught too). whole_word: only as a word of its own, for words that start ordinary words.';

-- Tidies a team name (trims it and turns runs of spaces into one) and checks the rules: 3 to 30
-- characters, no blocked words, and no other team this season with the same name in any case.
-- p_team is the team being renamed, which may keep its own name.
create function public.fantasy_clean_team_name(p_season text, p_name text, p_team uuid default null)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_words text;
begin
  if v_name ~ '[[:cntrl:]]' then
    raise exception 'name_invalid';
  end if;
  if char_length(v_name) not between 3 and 30 then
    raise exception 'name_length';
  end if;

  -- Lower case, digits read as the letters they stand in for (sh1t), everything but letters
  -- turned into spaces, and a space at each end so every word starts and ends with one
  v_words := ' ' || regexp_replace(translate(lower(v_name), '013457@$', 'oieastas'), '[^a-zà-öø-ÿ]+', ' ', 'g') || ' ';
  if exists (
    select 1
    from public.team_name_blocklist b
    where position(' ' || b.word || case when b.whole_word then ' ' else '' end in v_words) > 0
  ) then
    raise exception 'name_blocked';
  end if;

  if exists (
    select 1
    from public.teams t
    where t.season = p_season and lower(t.name) = lower(v_name) and t.id is distinct from p_team
  ) then
    raise exception 'name_taken';
  end if;
  return v_name;
end
$$;

-- ---------- building a team ----------

-- The first build: six players, 1 goalie, 2 defensemen and 3 forwards, bought at their current
-- prices within the budget. Building is free; every change after it is a swap.
create function public.fantasy_create_team(
  p_owner uuid,
  p_season text,
  p_name text,
  p_players int[],
  p_now timestamptz
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_budget int;
  v_name text;
  v_cost int;
  v_team uuid;
  v_constraint text;
begin
  select budget into v_budget from public.settings where season = p_season;
  if not found then
    raise exception 'no_season';
  end if;
  if exists (select 1 from public.teams where owner = p_owner and season = p_season) then
    raise exception 'team_exists';
  end if;
  v_name := public.fantasy_clean_team_name(p_season, p_name);

  if coalesce(cardinality(p_players), 0) <> 6
     or (select count(distinct x) from unnest(p_players) x) <> 6 then
    raise exception 'roster_size';
  end if;
  if exists (
    select 1
    from unnest(p_players) x
    where not exists (select 1 from public.fantasy_players fp where fp.season = p_season and fp.player_id = x)
  ) then
    raise exception 'unknown_player';
  end if;
  if not (
    select count(*) filter (where slot = 'G') = 1
       and count(*) filter (where slot = 'D') = 2
       and count(*) filter (where slot = 'F') = 3
    from public.fantasy_players
    where season = p_season and player_id = any (p_players)
  ) then
    raise exception 'roster_mix';
  end if;
  if exists (select 1 from unnest(p_players) x where public.fantasy_price(p_season, x, p_now) is null) then
    raise exception 'no_price';
  end if;

  select sum(public.fantasy_price(p_season, x, p_now)) into v_cost from unnest(p_players) x;
  if v_cost > v_budget then
    raise exception 'over_budget';
  end if;

  begin
    insert into public.teams (owner, season, name, coins, created_at)
    values (p_owner, p_season, v_name, v_budget - v_cost, p_now)
    returning id into v_team;
  exception when unique_violation then
    -- Someone took the name, or this user built a team, in the same moment
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'teams_unique_name' then
      raise exception 'name_taken';
    end if;
    raise exception 'team_exists';
  end;

  insert into public.picks (team_id, player_id, slot, bought_for, added_at)
  select v_team, fp.player_id, fp.slot, public.fantasy_price(p_season, fp.player_id, p_now), p_now
  from public.fantasy_players fp
  where fp.season = p_season and fp.player_id = any (p_players);

  return v_team;
end
$$;

-- ---------- swaps ----------

-- One swap: sells a player at his current price and buys another for the same position at his.
-- The new player scores from games that start after the swap; the old one keeps what he earned.
create function public.fantasy_swap_player(
  p_owner uuid,
  p_season text,
  p_out int,
  p_in int,
  p_now timestamptz
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_team public.teams;
  v_pick public.picks;
  v_slot text;
  v_week date := public.fantasy_week(p_now);
  v_sell int;
  v_buy int;
begin
  -- Locking the team makes two swaps at the same moment take turns
  select * into v_team from public.teams where owner = p_owner and season = p_season for update;
  if not found then
    raise exception 'no_team';
  end if;
  select * into v_pick
  from public.picks
  where team_id = v_team.id and player_id = p_out and removed_at is null;
  if not found then
    raise exception 'not_on_team';
  end if;

  select slot into v_slot from public.fantasy_players where season = p_season and player_id = p_in;
  if not found then
    raise exception 'unknown_player';
  end if;
  if v_slot <> v_pick.slot then
    raise exception 'wrong_slot';
  end if;
  if exists (select 1 from public.picks where team_id = v_team.id and player_id = p_in and removed_at is null) then
    raise exception 'already_on_team';
  end if;
  if (select count(*) from public.swaps where team_id = v_team.id and week = v_week)
     >= (select weekly_swaps from public.settings where season = p_season) then
    raise exception 'no_swaps_left';
  end if;

  v_buy := public.fantasy_price(p_season, p_in, p_now);
  if v_buy is null then
    raise exception 'no_price';
  end if;
  v_sell := coalesce(public.fantasy_price(p_season, p_out, p_now), v_pick.bought_for);
  if v_team.coins + v_sell - v_buy < 0 then
    raise exception 'over_budget';
  end if;

  update public.picks set removed_at = p_now, sold_for = v_sell where id = v_pick.id;
  insert into public.picks (team_id, player_id, slot, bought_for, added_at)
  values (v_team.id, p_in, v_slot, v_buy, p_now);
  insert into public.swaps (team_id, week, player_out, player_in, made_at)
  values (v_team.id, v_week, p_out, p_in, p_now);
  update public.teams set coins = coins + v_sell - v_buy where id = v_team.id;
end
$$;

-- ---------- renaming ----------

create function public.fantasy_rename_team(p_owner uuid, p_season text, p_name text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_team uuid;
  v_name text;
begin
  select id into v_team from public.teams where owner = p_owner and season = p_season for update;
  if not found then
    raise exception 'no_team';
  end if;
  v_name := public.fantasy_clean_team_name(p_season, p_name, v_team);
  begin
    update public.teams set name = v_name where id = v_team;
  exception when unique_violation then
    raise exception 'name_taken';
  end;
  return v_name;
end
$$;

-- ---------- what the browser calls ----------

-- These run as the database (security definer) for the signed-in user, now.

create function public.create_team(team_name text, players int[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return public.fantasy_create_team(v_user, public.fantasy_season(), team_name, players, now());
end
$$;

create function public.swap_player(player_out int, player_in int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  perform public.fantasy_swap_player(v_user, public.fantasy_season(), player_out, player_in, now());
end
$$;

create function public.rename_team(team_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return public.fantasy_rename_team(v_user, public.fantasy_season(), team_name);
end
$$;

-- ---------- access ----------

alter table public.team_name_blocklist enable row level security;
revoke all on public.team_name_blocklist from anon, authenticated;

revoke all on public.fantasy_now, public.fantasy_player_totals, public.fantasy_pick_totals from anon, authenticated;
grant select on public.fantasy_now, public.fantasy_player_totals, public.fantasy_pick_totals to anon, authenticated;

-- The inner functions take any user and moment: only for the database itself. Supabase grants
-- execute on new functions to anon and authenticated, so those are revoked too.
revoke execute on function public.fantasy_clean_team_name(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.fantasy_create_team(uuid, text, text, int[], timestamptz) from public, anon, authenticated;
revoke execute on function public.fantasy_swap_player(uuid, text, int, int, timestamptz) from public, anon, authenticated;
revoke execute on function public.fantasy_rename_team(uuid, text, text) from public, anon, authenticated;

-- Changing a team needs a signed-in user
revoke execute on function public.create_team(text, int[]) from public, anon, authenticated;
revoke execute on function public.swap_player(int, int) from public, anon, authenticated;
revoke execute on function public.rename_team(text) from public, anon, authenticated;
grant execute on function public.create_team(text, int[]) to authenticated;
grant execute on function public.swap_player(int, int) to authenticated;
grant execute on function public.rename_team(text) to authenticated;

-- ---------- blocked words ----------

-- A short list in English and Swedish. The site owner can rename or hide a team that gets
-- past it (see supabase/README.md). Left out on purpose: Swedish words that are ordinary words
-- too, such as "slut" (end, as in slutspel) and "skit".
insert into public.team_name_blocklist (word, whole_word) values
  ('fuck', false), ('shit', false), ('cunt', false), ('bitch', false), ('whore', false),
  ('nigg', false), ('fagg', false), ('fag', true), ('retard', false), ('nazi', false),
  ('hitler', false), ('heil', true), ('kkk', true), ('rapist', false), ('rape', true),
  ('porn', false), ('wank', false), ('twat', false), ('pedo', false), ('penis', false),
  ('dick', true), ('cock', true), ('pussy', false), ('cum', true), ('tits', true), ('anal', true),
  ('fitta', false), ('knull', false), ('kuksug', false), ('kuk', true), ('kuken', true),
  ('runk', false), ('hora', true), ('horor', true), ('horunge', false), ('neger', false),
  ('blatte', false), ('svartskalle', false), ('mongo', true);
