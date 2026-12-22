# svenhl

## Every change must account for the fantasy league

SVENHL Fantasy (plan: `docs/fantasy-plan.md`, database: `supabase/`) runs on the same data as the
rest of the site. Before making any change, work out how it affects the fantasy league. Say so in
the plan for the change and in the pull request, even when the answer is "no effect".

Changes that affect it:

- **Synced data:** `scripts/sync.mjs` and what it writes, such as the shape of `games.json`, the
  player and goalie files and the season schedule. The fantasy step (`scripts/fantasy.mjs`) reads
  them, and the site's fantasy pages look up player names by player id.
- **NHL API handling:** a field that is renamed, missing or newly filtered can silently change
  stats and points. Positions, team abbreviations, player and game ids, game types and season ids
  all feed the stats.
- **Timing:** the sync's schedule, the weekly reset on Monday at 08:00 Swedish time, and when a game counts as
  finished.
- **The database:** never edit a migration that has been applied. Add a new one, and run
  `npm run db:test`. Changes to scoring or pricing settings recalculate every team's points or
  move prices.
- **Pages and shared components:** the header, routes, translations and prerendering also serve
  the fantasy pages.
- **Secrets:** the Supabase secret key is only for the sync. Never ship it to the browser, and
  never publish the cap hits in `player_cap_hits`.

## Merging pull requests

Claude merges pull requests for Henrik, but only after he confirms each one:

- When a pull request looks ready, say which one and why (what it changes on svenhl.com or in
  Supabase, and whether anything must happen first), then ask "Shall I merge #N?" and wait.
- Merge with a merge commit (`gh pr merge N --merge`), not a squash, so stacked pull requests
  stay clean. Merge stacked pull requests in order, and point each one at `main` first.
- A confirmation covers only the pull requests it names. Ask again for the next one.
- After merging, check that the site update and the sync ran, and report what changed.
