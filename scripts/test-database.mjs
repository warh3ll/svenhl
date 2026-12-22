// Checks the fantasy database (docs/fantasy-plan.md) without a Supabase project: applies every
// migration in supabase/migrations/ to an in-memory Postgres (PGlite), with stand-ins for what
// Supabase provides (the anon and authenticated roles, auth.users, auth.uid()), then checks the
// access rules, views and constraints.
//
// Usage: npm run db:test

import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
const db = new PGlite();

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase grants everything on public tables to these roles by default
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
`);
for (const file of migrations) await db.exec(readFileSync(path.join(migrationsDir, file), "utf8"));
console.log(`Applied ${migrations.length} migration(s)\n`);
await db.exec(`grant all on all tables in schema public to service_role;`);

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
};
// Run a query as a role, optionally signed in as a user
async function as(role, user, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user || ""}', false); set role ${role};`);
  try {
    return { rows: (await db.query(sql, params)).rows };
  } catch (e) {
    return { error: e.message };
  } finally {
    await db.exec("reset role;");
  }
}

// ---------- fantasy weeks ----------
const week = async (ts) => (await db.query(`select public.fantasy_week($1::timestamptz)::text as w`, [ts])).rows[0].w;
check("Saturday 23:30 Swedish time is still last week", (await week("2026-12-19T22:30:00Z")) === "2026-12-13");
check("Sunday 00:30 Swedish time starts the new week", (await week("2026-12-19T23:30:00Z")) === "2026-12-20");
check("Monday is in the week of the Sunday before", (await week("2026-12-21T12:00:00Z")) === "2026-12-20");
check("Summer time: Sunday 00:30 CEST", (await week("2027-06-05T22:30:00Z")) === "2027-06-06");
check("Night clocks go forward (March 28, 2027)", (await week("2027-03-27T23:30:00Z")) === "2027-03-28");
const start = (await db.query(`select public.fantasy_week_start('2026-12-20')::text as s`)).rows[0].s;
check("Week start is Sunday 00:00 Swedish time", start.startsWith("2026-12-19 23:00:00"), start);

// ---------- seed rows ----------
check("7 scoring values", (await db.query(`select count(*)::int n from public.scoring`)).rows[0].n === 7);
check("Settings for 2026-27", (await db.query(`select budget from public.settings where season = '20262027'`)).rows[0]?.budget === 500);

// ---------- test data, written as the sync would (service role) ----------
const alice = "11111111-1111-1111-1111-111111111111";
const bob = "22222222-2222-2222-2222-222222222222";
await db.exec(`
  insert into auth.users values ('${alice}'), ('${bob}');
  insert into public.fantasy_players (season, player_id, slot, team) values
    ('20262027', 1, 'F', 'NSH'), ('20262027', 2, 'F', 'OTT'), ('20262027', 3, 'G', 'MIN');
  insert into public.player_cap_hits values ('20262027', 1, 8.5);
  -- player 1: goal + assist + 2 blocks + 2 PIM in game 100; 1 assist in game 101
  -- player 3 (goalie): win, shutout, 30 saves in game 100; backup in game 101
  insert into public.player_game_stats (season, game_id, game_start, player_id, team, played, goals, assists, blocked_shots, penalty_minutes, win, shutout, saves) values
    ('20262027', 100, '2026-12-18T00:00:00Z', 1, 'NSH', true, 1, 1, 2, 2, false, false, 0),
    ('20262027', 101, '2026-12-21T00:00:00Z', 1, 'NSH', true, 0, 1, 0, 0, false, false, 0),
    ('20262027', 100, '2026-12-18T00:00:00Z', 3, 'MIN', true, 0, 0, 0, 0, true, true, 30),
    ('20262027', 101, '2026-12-21T00:00:00Z', 3, 'MIN', false, 0, 0, 0, 0, false, false, 0);
  insert into public.teams (id, owner, season, name, coins) values
    ('aaaaaaaa-0000-0000-0000-000000000001', '${alice}', '20262027', 'Alice FC', 100),
    ('bbbbbbbb-0000-0000-0000-000000000002', '${bob}', '20262027', 'Bob United', 50);
  update public.teams set hidden = true where name = 'Bob United';
  -- Alice: player 1 from the start; goalie 3 swapped in after game 100 started
  insert into public.picks (team_id, player_id, slot, bought_for, added_at) values
    ('aaaaaaaa-0000-0000-0000-000000000001', 1, 'F', 140, '2026-12-01T00:00:00Z'),
    ('aaaaaaaa-0000-0000-0000-000000000001', 3, 'G', 100, '2026-12-18T00:30:00Z');
  insert into public.swaps (team_id, week, player_out, player_in) values
    ('aaaaaaaa-0000-0000-0000-000000000001', '2026-12-13', 2, 3);
`);

// ---------- points ----------
const pts = (await db.query(`select game_id, player_id, points::float p from public.player_game_points order by 1, 2`)).rows;
const p = (g, pl) => pts.find((r) => Number(r.game_id) === g && r.player_id === pl)?.p;
check("Skater: goal 2 + assist 1 + 2 blocks 0.4 - 2 PIM 0.5 = 2.9", Math.abs(p(100, 1) - 2.9) < 1e-9, p(100, 1));
check("Goalie: win 2 + shutout 3 + 30 saves 1.5 = 6.5", Math.abs(p(100, 3) - 6.5) < 1e-9, p(100, 3));
check("Backup goalie scores 0", p(101, 3) === 0);

const pickRows = (await db.query(`select player_id, game_id from public.pick_points order by 1, 2`)).rows;
check(
  "A goalie swapped in during a game doesn't score from it",
  !pickRows.some((r) => r.player_id === 3 && Number(r.game_id) === 100),
);
check("Picks score from later games", pickRows.filter((r) => r.player_id === 1).length === 2);

// ---------- access as the browser ----------
const anonScoring = await as("anon", null, `select * from public.scoring`);
check("Anon can read scoring", anonScoring.rows?.length === 7, anonScoring.error);
const anonCaps = await as("anon", null, `select * from public.player_cap_hits`);
check("Anon can't read cap hits", Boolean(anonCaps.error), anonCaps.error || "returned rows");
const authCaps = await as("authenticated", alice, `select * from public.player_cap_hits`);
check("Signed-in users can't read cap hits", Boolean(authCaps.error), authCaps.error || "returned rows");

const anonWrite = await as("anon", null, `insert into public.scoring values ('goal', 100)`);
check("Anon can't change scoring", Boolean(anonWrite.error), anonWrite.error);
const ownWrite = await as("authenticated", alice, `update public.teams set coins = 9999 where owner = $1`, [alice]);
check("A user can't write to their own team directly", Boolean(ownWrite.error), ownWrite.error);

const anonTeams = await as("anon", null, `select name from public.teams`);
check("Hidden teams are left out for others", anonTeams.rows?.length === 1 && anonTeams.rows[0].name === "Alice FC");
const bobTeams = await as("authenticated", bob, `select name from public.teams order by name`);
check("The owner still sees his hidden team", bobTeams.rows?.length === 2);

const board = await as("anon", null, `select name, points::float points, rank::int rank from public.team_points_season`);
check(
  "Season board: Alice 2.9 + 1 = 3.9, hidden team left out",
  board.rows?.length === 1 && Math.abs(board.rows[0].points - 3.9) < 1e-9 && board.rows[0].rank === 1,
  JSON.stringify(board.rows || board.error),
);
const bobBoard = await as("authenticated", bob, `select name from public.team_points_season`);
check("Hidden team is off the board even for its owner", bobBoard.rows?.length === 1);

const anonSwaps = await as("anon", null, `select * from public.swaps`);
check("Anon sees no swaps", anonSwaps.rows?.length === 0, anonSwaps.error);
const aliceSwaps = await as("authenticated", alice, `select * from public.swaps`);
check("Owner sees own swaps", aliceSwaps.rows?.length === 1, aliceSwaps.error);
const bobSwaps = await as("authenticated", bob, `select * from public.swaps`);
check("Others don't see your swaps", bobSwaps.rows?.length === 0, bobSwaps.error);

// ---------- constraints ----------
const bad = async (name, sql) => {
  try {
    await db.exec(sql);
    check(name, false, "was accepted");
  } catch (e) {
    check(name, true, e.message.split("\n")[0]);
  }
};
await bad("Team names need 3 characters", `insert into public.teams (owner, season, name, coins) values ('${bob}', '20272028', 'ab', 10)`);
await db.exec("insert into auth.users values ('33333333-3333-3333-3333-333333333333')");
await bad("Team names are unique, ignoring case", `insert into public.teams (owner, season, name, coins) values ('33333333-3333-3333-3333-333333333333', '20262027', 'alice fc', 10)`);
await bad("One team per account per season", `insert into public.teams (owner, season, name, coins) values ('${alice}', '20262027', 'Second', 10)`);
await bad("Coins can't go below 0", `update public.teams set coins = -1 where name = 'Alice FC'`);
await bad("A player is on a team only once at a time", `insert into public.picks (team_id, player_id, slot, bought_for) values ('aaaaaaaa-0000-0000-0000-000000000001', 1, 'F', 10)`);
await bad("Prices are set for a Sunday", `insert into public.player_prices values ('20262027', 1, '2026-12-21', 100)`);
await bad("Out players have an out_since", `update public.fantasy_players set status = 'out' where player_id = 2`);

// ---------- deleting an account ----------
await db.exec(`delete from auth.users where id = '${alice}'`);
const left = (await db.query(`select (select count(*) from public.teams where owner = '${alice}')::int teams, (select count(*) from public.picks)::int picks, (select count(*) from public.swaps)::int swaps`)).rows[0];
check("Deleting an account removes its team, picks and swaps", left.teams === 0 && left.picks === 0 && left.swaps === 0, JSON.stringify(left));

console.log(failures ? `\n${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
