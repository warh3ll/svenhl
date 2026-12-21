# SVENHL Fantasy: plan

Status: planned, not built. Decisions made in December 2026.

## The idea

Visitors build a fantasy team of Swedish NHL players and collect points from every game those
players play. It is just for fun: there is no real money, no prizes and no gambling of any kind.
Everyone plays in one shared leaderboard, and many teams can hold the same player.

## Rules

### Account

- Signing up with an email address is required to have a team.
- Sign-in is by magic link: the user enters their email and clicks the link they get. There are
  no passwords.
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
- Swaps reset every Sunday at 00:00 Swedish time (Europe/Stockholm). Unused swaps do not carry
  over.
- A player who is swapped in only scores in games that start after the swap.
- A player who is swapped out keeps the points he already earned for the team.
- After every swap the team must still be 1 goalie, 2 defensemen and 3 forwards.

### Scoring

| Event | Points |
|---|---|
| Goal | +2 |
| Assist | +1 |
| Blocked shot (any skater) | +0.2 |
| Penalty minute | −0.25 |
| Goalie win | +2 |
| Shutout | +3 |
| Save | +0.05 |

A 2-minute minor penalty costs 0.5 points, a 5-minute major 1.25, and a 10-minute misconduct 2.5.

Goals, assists and penalty minutes count for every player, goalies included, at the same values
as for skaters. A goalie goal or assist is rare but does happen: in 2026–27 Jesper Wallstedt has
scored a goal and Jonas Johansson has an assist. The sync reads goalies' goals, assists and penalty
minutes from the boxscore along with their saves.

The point values live in one settings table, so they can be tuned without code changes. Raw
stats are stored per game and points are computed from them. A change to the values recalculates
every game automatically.

### Leaderboard

- **Season tab:** total points so far.
- **This week tab:** points since Sunday, matching the swap reset.
- Each row shows the rank, team name, points and the change since the last update.
- The signed-in user's own team is highlighted.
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

**Weekly price changes.** Prices change every Sunday at 00:00, when the weekly swaps reset:

- A player on a hot streak gets more expensive, and one on a cold streak gets cheaper.
- Form is the player's fantasy points per game over his last 5 games (for goalies, his last 5
  games dressed), compared with what his price expects.
- **Injured players keep their price.** A player who didn't play during the week, whether
  injured, scratched or in the minors, gets no price change that week. His price is frozen and he
  comes back at the same cost, since he may play just as well after his return.
- A price moves at most 10 coins a week and stays between the lowest and highest price, so prices
  drift with form instead of jumping.
- The new prices are known before the week's swaps start, so everyone swaps on the same prices.

**Coins in a team.**

- A team starts with the full budget and buys its six players at their current prices.
- A swap sells a player at his current price and buys the new one at his.
- A team keeps its players when their prices change, even if the team is then worth more than
  the budget. Every swap must leave the coin balance at 0 or more.
- Buying a player before his price rises, and selling before it falls, is part of the game.

## How it fits the site

The site today is static. GitHub Actions runs `scripts/sync.mjs` every hour, writes JSON to
`public/data/`, builds the site and deploys it to GitHub Pages. Player stats stay that way.

Accounts, teams, picks and fantasy points need a database, so the feature adds **Supabase** on
the free plan:

| Need | Service | Cost |
|---|---|---|
| Database and magic-link sign-in | Supabase Free (500 MB, 50,000 monthly users) | Free |
| Sending magic-link emails | Resend or Brevo free plan, set up as Supabase's mail server | Free |
| Hosting | GitHub Pages (as today) | Free |
| Hourly score updates | GitHub Actions (as today) | Free |

Notes:

- **Data size:** one season of fantasy stats is about 80 players × 82 games ≈ 6,500 rows, a few
  MB in total.
- **Pausing:** Supabase pauses a free project after about a week with too little activity. The
  hourly sync writes to the database, which keeps it active, including in the off-season.
- **Email limits:** Supabase's built-in mail sender is only meant for testing and allows very few
  emails per hour, so an outside mail service is needed. It needs a few DNS records on
  svenhl.com.
- **No surprise bills:** the free plans have no card on file and stop at their limits instead of
  charging.

## Data model (sketch)

| Table | Contents |
|---|---|
| `teams` | id, owner (the user's account id), season, name, coins (the team's coin balance), hidden, created_at |
| `picks` | team, player id, slot (G/D/F), bought_for, sold_for, added_at, removed_at |
| `player_prices` | season, player id, week (its Sunday), price: one row per player per week |
| `settings` | the pricing settings: weights, lowest and highest price, curve, budget, form games, weekly limit |
| `player_game_stats` | season, game id, game start time, player id, played (false for a goalie who dressed as backup), goals, assists, blocked shots, penalty minutes, goalie win, shutout, saves |
| `scoring` | one row per event with its point value |
| `fantasy_players` | season, player id, name, slot (G/D/F), team, out_since (date of the first team game he missed, empty while he plays): the players who can be picked |

Views compute each team's points:

- A pick counts for the games whose start time falls between its `added_at` and `removed_at`.
- `team_points_season` adds up the season total.
- `team_points_week` adds up the points since the latest Sunday 00:00 Stockholm time.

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
- **Keys:** the browser uses Supabase's public (anon) key, which is safe to publish because of the
  access rules above. The sync uses the service-role key, stored as the GitHub secret
  `SUPABASE_SERVICE_ROLE_KEY`, and never ships to the browser.
- **Privacy:**
  - a short privacy note says that email addresses are stored, and why
  - users can delete their account and team
  - email addresses are never shown anywhere on the site

## Changes to the site

- **`scripts/sync.mjs`:**
  - after reading each finished game's boxscore, upsert the stats of every Swede who played into
    `player_game_stats`, including a Swedish goalie who dressed as the backup (the boxscore lists
    both goalies), so games dressed can be counted
  - refresh `fantasy_players` from the season's player lists
  - set `out_since` when a Swede's team finishes a game he wasn't in (for a goalie: wasn't
    dressed for), and clear it when he plays again
  - on the first run after Sunday 00:00 Swedish time, write the week's prices into
    `player_prices`: starting prices once at the start of the season, then the weekly changes
- **`.github/workflows/deploy.yml`:**
  - pass `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the sync
  - pass the public URL and anon key to the build
- **New pages:**
  - `/fantasy`: sign in, my team, and building or swapping players
  - `/fantasy/leaderboard`
  - Swedish versions under `/sv`, with slugs in `src/i18n/routes.json`
  - both are added to `scripts/prerender-routes.mjs`
- **Single teams:** GitHub Pages has no fallback for routes with an id in them, so a single team
  opens in a panel on the leaderboard page instead of on its own URL.
- **Injury icon:** a player with `out_since` set gets a small injury icon wherever he appears:
  in my team, the player picker and the team panel. Hovering or tapping it says he hasn't
  played since that date, so he earns no points and his price is frozen until he's back. The
  NHL API doesn't say why a player is out (injury, scratch or the minors), so the text says
  "out" and doesn't name a reason.
- **Header:** a link to Fantasy, and a sign-in or account button.
- **Texts:** all text goes in `src/i18n/en.json` and `src/i18n/sv.json`, as for the rest of the
  site.

## Build order

1. **Supabase and sign-in:** create the project, set up email, magic-link sign-in, account menu,
   privacy note and delete account.
2. **Scores:** the sync stores per-game stats; the scoring table and points views.
3. **Prices:** starting prices and the budget, then the weekly price changes in the sync.
4. **My team:** create a team with a name and buy 6 players under the 1/2/3 rule within the
   budget, then swap with the weekly limit.
5. **Leaderboard:** season and weekly tabs, and the team panel.

## Open questions

- The exact form rule for weekly price changes: how many games, and how big the step.
- The Swedish name for the feature and its URL slug.
- Whether a team can join mid-season and still compete on the season tab, or only on the weekly
  tab.
