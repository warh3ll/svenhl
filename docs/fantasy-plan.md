# SVENHL Fantasy: plan

Status: planned, not built. Decisions made in December 2026.

## The idea

Visitors build a fantasy team of Swedish NHL players and collect points from every game those
players play. It is just for fun: there is no real money, no prizes and no gambling of any kind.
Everyone plays in one shared leaderboard, and many teams can hold the same player.

## Rules

### Account

- Signing up with an email address is required to have a team.
- Sign-in is by magic link: the user enters their email and clicks the link they get. The same
  email has a code that can be typed on the page instead, for when the email is read on another
  device or a mail scanner has already opened the link. There are no passwords.
- The browser remembers the sign-in. Supabase keeps the session in the browser and renews it on
  its own, so users stay signed in until they sign out or clear their browser data. A magic link
  is only needed on a new device or browser.
- Each account has one team per season.

### Team

- Every team has a name, chosen when the team is created and changeable later. Names are shown
  publicly, so they have:
  - a length limit (3–30 characters)
  - a uniqueness check within the season
  - a simple bad-word filter
  - a way for the site owner to rename or hide a team
- A team has exactly 6 players: 1 goalie, 2 defensemen and 3 forwards (centres and wingers).
  Only Swedish players in the current season can be picked.
- Building the team for the first time is free. After that, every player change is a swap.

### Swaps

- 2 swaps per week, usable at any time.
- Swaps reset every Monday at 08:00 Swedish time (Europe/Stockholm). By then the weekend's
  games, Sunday night's included, have all ended. Unused swaps do not carry over.
- A player who is swapped in only scores in games that start after the swap.
- A player who is swapped out keeps the points he already earned for the team.
- After every swap the team must still be 1 goalie, 2 defensemen and 3 forwards.

### Scoring

| Event | Points |
|---|---|
| Goal | +40 |
| Assist | +20 |
| Blocked shot (any skater) | +4 |
| Penalty minute | −5 |
| Goalie win | +40 |
| Shutout | +60 |
| Save | +1 |

A 2-minute minor penalty costs 10 points, a 5-minute major 25, and a 10-minute misconduct 50.

Every value is a whole number, so points never have decimals. (They started at a twentieth of
these, with a save worth 0.05; all of them were multiplied by 20 in December 2026, which changed
no prices, since prices come from how players compare with each other.)

Goals, assists and penalty minutes count for every player, goalies included, at the same values
as for skaters. A goalie goal or assist is rare but does happen: in 2026–27 Jesper Wallstedt has
scored a goal and Jonas Johansson has an assist. The sync reads goalies' goals, assists and penalty
minutes from the boxscore along with their saves.

The point values live in one settings table, so they can be tuned without code changes. Raw
stats are stored per game and points are computed from them. A change to the values recalculates
every game automatically.

### Leaderboard

- **Season tab:** total points so far.
- **This week tab:** points since Monday 08:00, matching the swap reset.
- Each row shows the rank, team name, points and the change since the last update.
- The signed-in user's own team is highlighted.
- Anyone can join at any time and appears on both tabs. A team that joins late is behind on the
  season tab, but the weekly tab gives every team the same start each Monday.
- Opening a team shows its six players and their points game by game.

### Prices and budget

Every player has a price in virtual coins, and every team has a budget. Coins are only a
team-building limit: they never involve real money and cannot be bought.

The point of the budget is that nobody can field the six best players. A team can afford one or
two stars and has to fill the rest with cheaper players.

**Starting price.** The game starts in the middle of a season, so prices come from this season
only. Last season is not used. Each player's price comes from:

- **This season's fantasy points per game.** Points are pulled toward the position average for
  players with few games, so a player who scored in his only game isn't priced as a star, and a
  newly called-up player starts near the average.
  - **Skaters:** points per game played. Games missed through injury, healthy scratches or the
    minors don't lower the price.
  - **Goalies:** points per game dressed, counting games as starter or backup. Goalies share the
    net, and a goalie only scores for a fantasy team on nights he plays, so the one who starts
    most often is worth the most. Games he wasn't dressed for, injured or in the minors, don't
    count, so an injury doesn't lower his price either. Example, December 2026: Wallstedt has
    played 31 of Minnesota's 38 games and has more fantasy points than any other Swedish goalie,
    but per game played he looks only third-best.
- **This season's cap hit.** It carries little weight, because young stars on cheap entry-level
  contracts would otherwise be priced far below how they play.
- **Compared within the position:** goalies, defensemen and forwards are each compared only
  among themselves, so a goalie's high point totals don't make every goalie expensive.
  - **Skaters** are ranked by points per game. There are about 80 of them, so each step in the
    ranking is a small price change.
  - **Goalies** are scored by their actual points per game, from the lowest (0) to the highest
    (1), not by rank. With only about 9 Swedish goalies, each step in a ranking would be a big
    price jump, and a goalie just ahead of another would cost far more. Example, December 2026:
    a third-string goalie with 9 games dressed would cost 83 by rank, close to the starters, and
    costs 49 by points per game.
- **Blend and curve:** the points score and the cap-hit rank are blended (85% points, 15% cap
  hit), then put on a curve
  from the lowest to the highest price (40 to 150 coins, always whole coins). Only the top few
  players at each position are expensive, and most are cheap.

The player pool is every Swede with at least one NHL game this season. A player called up later
joins once he has played.

**From next season.** At the start of a season no games have been played, so prices start from the
end of last season. Once players have about 10 games, prices switch to this season's stats only.

**Budget.** Every team starts with 500 coins. With this season's numbers as of December 2026:

- The cheapest possible team costs 242 coins, a typical team about 450 and the best possible
  team 878.
- The most expensive players are Dahlin and Ullmark (150), Forsberg (147), Carlsson (146) and
  Erik Karlsson (143). Young stars price by how they play: Ivar Stenberg 111, Anton Frondell 75,
  Viggo Björck 40.
- Two stars fit: Dahlin and Forsberg with the cheapest goalie, defenseman and two forwards cost
  457, leaving 43 coins to upgrade one of them.
- Three stars don't: Dahlin, Forsberg and Carlsson with the cheapest fill cost 563.

All of these values are settings that can be tuned. The pricing sheet (private, kept outside the
repo) works the numbers out with the same formulas.

**Weekly price changes.** Prices change every Monday at 08:00, when the weekly swaps reset:

- A player on a hot streak gets more expensive, and one on a cold streak gets cheaper.
- Each week a target price comes from the starting-price formula, run on a blend: half the
  player's season points per game and half his last 5 games (for goalies, his last 5 games
  dressed). The price moves toward the target. One formula covers both: a hot streak pulls the
  price up, and a long good season keeps it high.
- **Injured players keep their price.** A player who didn't play during the week, whether
  injured, scratched or in the minors, gets no price change that week. His price is frozen and he
  comes back at the same cost, since he may play just as well after his return.
- A price moves at most 10 coins a week and stays between the lowest and highest price, so prices
  drift with form instead of jumping.
- The new prices are known before the week's swaps start, so everyone swaps on the same prices.
  They count games that started before Sunday 12:00 Swedish time, so they can be written on
  Sunday and known for the rest of the day. Sunday's games count toward the next week's prices.

**Coins in a team.**

- A team starts with the full budget and buys its six players at their current prices.
- A swap sells a player at his current price and buys the new one at his.
- A team keeps its players when their prices change, even if the team is then worth more than
  the budget. Every swap must leave the coin balance at 0 or more.
- Buying a player before his price rises, and selling before it falls, is part of the game.

## How it fits the site

The site today is static. GitHub Actions runs `scripts/sync.mjs`, writes JSON to `public/data/`,
builds the site and deploys it to GitHub Pages. Runs come every 20 minutes while games are on,
and otherwise up to 6 hours apart (GitHub skips most scheduled runs, so each run starts the next).
Player stats stay that way.

Accounts, teams, picks and fantasy points need a database, so the feature adds **Supabase** on
the free plan:

| Need | Service | Cost |
|---|---|---|
| Database and magic-link sign-in | Supabase Free (500 MB, 50,000 monthly users) | Free |
| Sending magic-link emails | Resend free plan (100 emails a day), set up as Supabase's mail server | Free |
| Hosting | GitHub Pages (as today) | Free |
| Score updates | GitHub Actions (as today) | Free |
| Weekly prices | Supabase's built-in scheduler (pg_cron) | Free |

Notes:

- **Data size:** one season of fantasy stats is about 80 players × 82 games ≈ 6,500 rows, a few
  MB in total.
- **Pausing:** Supabase pauses a free project after about a week with too little activity. The
  sync writes to the database at least every 6 hours, which keeps it active, including in the
  off-season.
- **Email limits:** Supabase's built-in mail sender is only meant for testing and allows very few
  emails per hour, so an outside mail service is needed. It needs a few DNS records on
  svenhl.com.
- **No surprise bills:** the free plans have no card on file and stop at their limits instead of
  charging.

## Data model

| Table | Contents | Who can read it |
|---|---|---|
| `fantasy_players` | season, player id, slot (G/D/F), team, status (`playing`, `scratched` or `out`), out_since: the players who can be picked | everyone |
| `player_game_stats` | season, game id, game start, player id, team, played (false for a goalie who dressed as backup), goals, assists, blocked shots, penalty minutes, win, shutout, saves | everyone |
| `scoring` | one row per event with its point value | everyone |
| `settings` | the pricing settings: weights, lowest and highest price, curve, games before stats count fully, budget, form games, weekly limit | everyone |
| `player_cap_hits` | season, player id, cap hit | nobody: only the price job reads it |
| `player_prices` | season, player id, week (its Monday), price: one row per player per week | everyone |
| `teams` | id, owner (the user's account id), season, name, coins (the team's coin balance), hidden, created_at | everyone; hidden teams are left out |
| `picks` | team, player id, slot, bought_for, sold_for, added_at, removed_at | everyone |
| `swaps` | team, week, player out, player in, made_at: counts the week's swaps | the team's owner |
| `rank_snapshots` | season, team, board (season or week), rank, taken_at: for the change since the last update | everyone |

Player names, team logos and headshots are not stored. The site already has them in
`public/data/players-<season>.json` and `goalies-<season>.json`, and the fantasy pages look them up by
player id.

Views compute the points:

- `player_game_points`: each stat line multiplied by the `scoring` values gives a player's fantasy
  points per game.
- `pick_points`: a pick counts for the games that start at or after its `added_at` and before its
  `removed_at`. A game that is on when a player is swapped out still counts for the team that had
  him. One that is on when he is swapped in doesn't count for his new team.
- `team_points_season` adds up the season total.
- `team_points_week` adds up the points since the latest Monday 08:00 Swedish time.

## Security

- **Reading:** everyone can read teams, picks and points, since the leaderboard is public. Hidden
  teams are left out.
- **Writing:** users change their own team only, through database functions, never by writing
  to tables directly. The functions check:
  - the roster mix (1 goalie, 2 defensemen, 3 forwards)
  - the weekly swap count
  - that the team can afford the player at this week's price
  - that the player is in `fantasy_players` for the current season
  - the team-name rules
- **Cap hits stay private:** `player_cap_hits` has no read access for the browser. Only prices,
  which blend in the cap hit, are public.
- **Keys:** the browser uses Supabase's publishable key, which is safe to publish because of the
  access rules above. The sync uses the secret key (it acts as the database's service role),
  stored as the GitHub secret `SUPABASE_SECRET_KEY`, and never ships to the browser.
- **Privacy:**
  - a short privacy note says that email addresses are stored, and why
  - users can delete their account and team
  - email addresses are never shown anywhere on the site

## Implementation

The work is split into steps that each end in something that can be checked. The data comes
first: stats and prices can then be compared with the pricing sheet before anyone signs in. The
header link to Fantasy is only added at launch. Until then the pages work but aren't linked.

### Setup by hand (Henrik)

These need an account owner and can't be done from code:

1. **Supabase (done):** the project `svenhl` on the free plan, in the EU (Ireland).
2. **Email:** create a Resend account, verify svenhl.com with the DNS records it lists, and connect
   it with Resend's Supabase integration, which fills in Supabase's mail settings. Brevo is the
   fallback: 300 free emails a day instead of 100, but its free plan adds "Sent with Brevo" to
   every email. Switching is only a settings change in Supabase.
3. **Sign-in links (from code):** the site URL `https://svenhl.com` and the allowed return
   addresses (the fantasy page in both languages and the local dev server) are in
   `supabase/config.jsonc` and pushed with `supabase config push`.
4. **GitHub:**
   - the secret `SUPABASE_SECRET_KEY` (done)
   - the variable `SUPABASE_URL` (done), and `SUPABASE_PUBLISHABLE_KEY` for the site's build in
     step 4 (the publishable key is public)
5. **Cap hits:** import this season's cap hits from the private pricing sheet into
   `player_cap_hits`, as a CSV in Supabase's table editor. They're entered by hand once a season
   and never go through the repo.

### Step 1: database

- **Build:**
  - the tables, views, access rules and functions above, as SQL files in
    `supabase/migrations/`, applied with the Supabase CLI
  - seed rows for `scoring` and `settings` with the values in this plan
- **Done when:** the migrations apply to an empty project, and the browser's publishable key can read
  `scoring` but not `player_cap_hits`.

### Step 2: the sync stores stats

- **Build:** a fantasy step in `scripts/sync.mjs`, after `syncGames`, that writes to Supabase with
  `@supabase/supabase-js`. It is skipped when `SUPABASE_URL` isn't set, so local syncs and forks
  keep working.
  - **Recent games:** `games.json` already has each Swede's stat line for the past week's finished
    games, in `swedish_skaters` and `swedish_goalies`. They're upserted on every run, which also
    picks up the NHL's corrections to a game's stats in its first days.
  - **Older games:** finished games from `schedule-<season>.json` that aren't in
    `player_game_stats` yet are fetched a few dozen per run, like the Impact records. The first
    runs fill in the season so far, and later runs fill any gap.
  - **Goalies:** a backup goalie gets a row with `played` false, so games dressed can be counted.
    A win is decision `W`. A shutout is a win with 0 goals against, when he was his team's only
    goalie in the game: the NHL doesn't credit shared shutouts.
  - **`fantasy_players`:** refreshed from the season's player and goalie lists. When a Swede's
    team finishes a game he wasn't in (for a goalie: wasn't dressed for), status and
    `out_since` are set. Status is `scratched` when the game's `swedish_absent` list says so,
    otherwise `out` (injured, ill or sent down). Both are cleared when he plays again.
  - **`rank_snapshots`:** after new stats are written, the current ranks are saved, so the
    leaderboard can show each team's change since the last update.
- **`.github/workflows/deploy.yml`:** pass `SUPABASE_URL` and `SUPABASE_SECRET_KEY` to the
  sync step.
- **Done when:** after the backfill, each Swede's goals, assists and saves in Supabase add up to the
  season totals in `players-<season>.json` and `goalies-<season>.json`, and each goalie's games dressed
  match a count from the boxscores of his team's games, as done for the pricing sheet.

### Step 3: prices

- **Build:** a database function that writes a week's prices, run by pg_cron every hour. It
  does nothing once the week has its prices, so a missed hour doesn't matter. A player new to the
  pool gets his price within the hour.
  - **Timing:** from Sunday 12:00 Swedish time the job writes the next week's prices from games
    that started before then, as soon as the sync has stored them. They take effect on Monday at
    08:00.
  - **Complete stats:** each sync run records how far its stats are complete: up to the start of
    the earliest game that has started but isn't stored yet. The job writes a week's prices only
    once that is past the week's Sunday 12:00, so a game that failed to download never leaves
    a price too low.
  - **First week:** the starting-price formula from "Prices and budget", in SQL. Skaters' points
    rank uses `percent_rank()`, which is the same rank the sheet works out. Goalies are scored
    from lowest to highest points per game.
  - **Every later week:** the form rule from "Weekly price changes", the 10-coin limit and the freeze
    for a player who didn't play.
  - **New season:** the first weeks start from last season's final prices, until players have
    about 10 games. This can wait until the summer.
  - **Fallback:** if a week has no prices yet (the sync is late), the team functions use each
    player's latest price, as for a frozen player.
  - **Cap hits:** loaded into `player_cap_hits` by hand from a file outside the repo, never
    committed.
- **Done when:** the first week's prices match the pricing sheet's Price column for every player,
  with the sheet's stats updated to the same games. On December 21, 2026, the sheet had
  Ullmark 150, Wallstedt 106, Dahlin 150, Stenberg 111 and Björck 40.

### Step 4: sign-in and account

- **Build:**
  - `src/lib/supabase.ts`: the Supabase client, from `VITE_SUPABASE_URL` and
    `VITE_SUPABASE_PUBLISHABLE_KEY`. Without them (local development), the fantasy pages say the game
    isn't available here.
  - a sign-in form (email, then "check your inbox" with a field for the code) and an account card
    with sign-out, the privacy note and delete account, both on the fantasy page
  - the sign-in emails in English and Swedish, with the link and the code. A free project can only
    change its email texts once it sends through its own mail server, so they go live after
    Resend is connected.
  - `delete_my_account()`: a database function that deletes the user and, through the foreign
    keys, their team
  - the build step in `deploy.yml` gets the public URL and publishable key
- **Load only where needed:** the Supabase library is only loaded on the fantasy pages, so the
  rest of the site doesn't get slower. An account button in the header comes with the header link
  at launch, and loads the library on first use.
- **Done when:** a magic link signs in on svenhl.com, a reload keeps the user signed in, and
  deleting the account removes the user and the team.

### Step 5: my team

- **Build:**
  - `create_team(name, players)`: the first build of six players, with the name rules and the
    budget checked
  - `swap_player(out, in)`: one swap, checking the slot, the week's swap count, the coin balance
    and that the new player isn't already on the team
  - `rename_team(name)`
  - each of the three passes the signed-in user and the moment to an inner function that only the
    database can call, so the tests can try the rules at any moment. A refused change comes back
    as a short code, such as `over_budget`, and the page shows its own text for it.
  - the bad-word filter: a private list of English and Swedish words, `team_name_blocklist`,
    matched at the start of any word in a name. Swedish words that are also ordinary words, such
    as "slut" (as in slutspel), aren't on it.
  - views for the page: `fantasy_now` (season, week, budget, swaps per week),
    `fantasy_player_totals` (each player's games and points this season) and
    `fantasy_pick_totals` (what each pick has earned for its team)
  - the page `/fantasy` (`src/pages/Fantasy.tsx`): the team with each player's price, points and
    games, the coin balance, the swaps left this week, and a player picker filtered by slot and
    sorted by price or points, and a short "how it works" with the scoring table for everyone
  - the injury icon: a player who is `out` gets an injury icon, and a `scratched` player gets a
    small "scratched" label, in the team, the picker and the team panel. Hovering or tapping
    says he hasn't played since that date, so he earns no points until he's back and his price
    doesn't change in a week he doesn't play.
  - the Swedish page at `/sv/fantasy` ("Fantasy" is the name in both languages), its slug in
    `src/i18n/routes.json`, the page in
    `scripts/prerender-routes.mjs`, and every text in `src/i18n/en.json` and `sv.json`
    (`npm run i18n:check` passes)
- **Done when:**
  - a new account builds a team under 500 coins and can't save one over it
  - a third swap in a week is refused
  - a player swapped in during a live game doesn't score from that game

### Step 6: leaderboard

- **Build:** the page `/fantasy/leaderboard` with the season and weekly tabs, rank changes from
  `rank_snapshots` and the signed-in user's team highlighted. Opening a team shows its six players
  and their points game by game in a side panel, since Pages can't serve a URL per team. Swedish
  version and prerendering as for `/fantasy`.
  - **Database:** the view `fantasy_leaderboard` gives both boards with each team's rank at the
    update before the latest one. On the weekly board only this week's updates count, so every
    team starts Monday without a change. `fantasy_pick_games` gives a team's games with the stats
    behind the points. Both leave hidden teams out.
  - **Page:** 50 teams at a time, with the user's own team always shown. The panel lists current and
    earlier players, each with their games for the team: date, opponent, stats and points.
  - **`/fantasy`:** a link to the leaderboard, and the team's season rank in the team view.
- **Done when:** the totals on the page match `team_points_season` and `team_points_week` for a few
  test teams.

### Step 7: launch

- **Build:**
  - **Header:** a Fantasy tab (also marked on `/fantasy/leaderboard`) and an account button:
    "Sign in", or "Your team" with an account icon when signed in, both going to `/fantasy`. The
    header tells which from the session supabase-js keeps in localStorage, so the Supabase library
    still loads only on the fantasy pages; they tell the header when the user signs in or out.
    With five tabs the desktop header starts at 1024 px (the menu button below that), the account
    button is an icon until 1280 px, and the tagline under the logo is hidden from 1024 to 1280 px.
  - **Sitemap:** `/fantasy` (0.8) and `/fantasy/leaderboard` (0.7), in both languages.
- **Launched December 23, 2026,** before the first Monday reset: with no other users yet, the
  site owner tests the game live. The first reset, with new prices and swaps, is Monday December
  28, 2026, and is checked with the site owner's team.
- **Moderation:** the site owner hides or renames a team from Supabase's table editor; no admin
  page is needed (`supabase/README.md`, "Teams").
- **Done when:** after the Monday reset the test team has 2 swaps again, the weekly board starts
  from 0, the new week has prices, and svenhl.com shows the Fantasy tab.
