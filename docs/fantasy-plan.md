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

The point values live in one settings table, so they can be tuned without code changes. Raw
stats are stored per game and points are computed from them. A change to the values recalculates
every game automatically.

### Leaderboard

- **Season tab:** total points so far.
- **This week tab:** points since Sunday, matching the swap reset.
- Each row shows the rank, team name, points and the change since the last update.
- The signed-in user's own team is highlighted.
- Opening a team shows its six players and their points game by game.

### Economy (later)

There will be a virtual-coin economy, for example a budget for the six players with a price per
player. It will never involve real money. The details are not decided. To make room for it, every
pick stores the player's price from the start (empty for now), so a budget can be added later
without breaking existing teams.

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
| `teams` | id, owner (the user's account id), season, name, hidden, created_at |
| `picks` | team, player id, slot (G/D/F), price (empty for now), added_at, removed_at |
| `player_game_stats` | season, game id, game start time, player id, goals, assists, blocked shots, penalty minutes, goalie win, shutout, saves |
| `scoring` | one row per event with its point value |
| `fantasy_players` | season, player id, name, slot (G/D/F), team: the players who can be picked |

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
    `player_game_stats`
  - refresh `fantasy_players` from the season's player lists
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
- **Header:** a link to Fantasy, and a sign-in or account button.
- **Texts:** all text goes in `src/i18n/en.json` and `src/i18n/sv.json`, as for the rest of the
  site.

## Build order

1. **Supabase and sign-in:** create the project, set up email, magic-link sign-in, account menu,
   privacy note and delete account.
2. **Scores:** the sync stores per-game stats; the scoring table and points views.
3. **My team:** create a team with a name and pick 6 players under the 1/2/3 rule, then swap
   with the weekly limit.
4. **Leaderboard:** season and weekly tabs, and the team panel.
5. **Later:** the virtual-coin economy.

## Open questions

- How the economy works: the budget size, how player prices are set, and whether prices change
  during the season.
- The Swedish name for the feature and its URL slug.
- Whether a team can join mid-season and still compete on the season tab, or only on the weekly
  tab.
