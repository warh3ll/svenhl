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
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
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
check("Monday 07:30 Swedish time is still last week", (await week("2026-12-21T06:30:00Z")) === "2026-12-14");
check("Monday 08:00 Swedish time starts the new week", (await week("2026-12-21T07:00:00Z")) === "2026-12-21");
check("Sunday night is in the week of the Monday before", (await week("2026-12-27T22:30:00Z")) === "2026-12-21");
check("Summer time: Monday 08:30 CEST", (await week("2027-06-07T06:30:00Z")) === "2027-06-07");
check("…and 07:30 CEST is still last week", (await week("2027-06-07T05:30:00Z")) === "2027-05-31");
check("The week the clocks go forward (March 28, 2027)", (await week("2027-03-28T22:00:00Z")) === "2027-03-22");
const start = (await db.query(`select public.fantasy_week_start('2026-12-21')::text as s`)).rows[0].s;
check("Week start is Monday 08:00 Swedish time", start.startsWith("2026-12-21 07:00:00"), start);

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
    ('aaaaaaaa-0000-0000-0000-000000000001', '2026-12-14', 2, 3);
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
await bad("Prices are set for a Monday", `insert into public.player_prices values ('20262027', 1, '2026-12-20', 100)`);
await bad("Out players have an out_since", `update public.fantasy_players set status = 'out' where player_id = 2`);

// ---------- deleting an account ----------
await db.exec(`delete from auth.users where id = '${alice}'`);
const left = (await db.query(`select (select count(*) from public.teams where owner = '${alice}')::int teams, (select count(*) from public.picks)::int picks, (select count(*) from public.swaps)::int swaps`)).rows[0];
check("Deleting an account removes its team, picks and swaps", left.teams === 0 && left.picks === 0 && left.swaps === 0, JSON.stringify(left));

// ---------- the sync's fantasy step (scripts/fantasy.mjs) on made-up games ----------
// Season 2027-28 keeps it apart from the rows above. NSH plays three games:
//   game 1: players 11 and 12 play
//   game 2: player 11 misses it, player 12 too
//   game 3: player 11 plays; player 12 is a healthy scratch
// Goalie 13 (MIN) starts game 1 with a shutout win and is the backup in games 2 and 3.
const { syncFantasy } = await import("./fantasy.mjs");
const store = {
  async selectAll(table, columns, s, orderBy) {
    const { rows } = await db.query(`select ${columns} from public.${table} where season = $1 order by ${orderBy}`, [s]);
    return rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : typeof v === "bigint" ? Number(v) : v])),
    );
  },
  async upsert(table, rows, conflict, { ignoreDuplicates = false } = {}) {
    for (const row of rows) {
      const cols = Object.keys(row);
      const keys = conflict.split(",");
      const update = cols.filter((c) => !keys.includes(c)).map((c) => `${c} = excluded.${c}`);
      await db.query(
        `insert into public.${table} (${cols}) values (${cols.map((_, i) => `$${i + 1}`)})
         on conflict (${conflict}) ${ignoreDuplicates ? "do nothing" : `do update set ${update}`}`,
        cols.map((c) => row[c]),
      );
    }
  },
  async insert(table, rows) {
    for (const row of rows) {
      const cols = Object.keys(row);
      await db.query(`insert into public.${table} (${cols}) values (${cols.map((_, i) => `$${i + 1}`)})`, cols.map((c) => row[c]));
    }
  },
};
const season2 = "20272028";
const gameDates = { 2027020001: "2027-10-10T23:00:00Z", 2027020002: "2027-10-12T23:00:00Z", 2027020003: "2027-10-14T23:00:00Z" };
const skater = (id, extra = {}) => ({ playerId: id, goals: 0, assists: 0, blockedShots: 0, pim: 0, ...extra });
const boxscores = {
  2027020001: {
    nsh: [skater(11, { goals: 1 }), skater(12, { assists: 1 })],
    min: [{ playerId: 13, toi: "60:00", decision: "W", goalsAgainst: 0, saves: 25 }, { playerId: 99, toi: "00:00" }],
  },
  2027020002: { nsh: [], min: [{ playerId: 99, toi: "60:00", decision: "L", goalsAgainst: 3 }, { playerId: 13, toi: "00:00" }] },
  2027020003: { nsh: [skater(11, { blockedShots: 2 })], min: [{ playerId: 99, toi: "60:00" }, { playerId: 13, toi: "00:00" }] },
};
const fakeGame = (id) => ({
  landing: { summary: { scoring: [] } },
  boxscore: {
    id: Number(id),
    season: Number(season2),
    gameType: 2,
    startTimeUTC: gameDates[id],
    homeTeam: { abbrev: "NSH" },
    awayTeam: { abbrev: "MIN" },
    playerByGameStats: {
      homeTeam: { forwards: boxscores[id].nsh, defense: [], goalies: [] },
      awayTeam: { forwards: [], defense: [], goalies: boxscores[id].min },
    },
  },
});
let reads = 0;
const syncArgs = {
  store,
  season: season2,
  players: [
    { id: "11", position: "C", team_abbr: "NSH" },
    { id: "12", position: "D", team_abbr: "NSH" },
  ],
  goalies: [{ id: "13", team_abbr: "MIN" }],
  recentGames: new Map(),
  schedule: { games: Object.entries(gameDates).map(([id, date]) => ({ id, date, home: "NSH", away: "MIN", status: "final" })) },
  absences: new Map([["2027020003:12", "scratched"]]),
  now: Date.parse("2027-10-20T12:00:00Z"),
  fetchGame: async (id) => {
    reads++;
    return fakeGame(id);
  },
};
const statusOf = async (id) =>
  (await db.query(`select status, out_since from public.fantasy_players where season = $1 and player_id = $2`, [season2, id])).rows[0];
const quiet = console.log;
console.log = () => {}; // the step's own summary line

// First run: game 3 can't be downloaded
await syncFantasy({
  ...syncArgs,
  fetchGame: async (id) => {
    if (id === "2027020003") throw new Error("refused");
    return fakeGame(id);
  },
});
const whileUnread = await statusOf(11);
const readThrough = async () =>
  (await db.query(`select read_through from public.fantasy_sync_status where season = $1`, [season2])).rows[0]?.read_through?.toISOString();
const firstReadThrough = await readThrough();
console.log = quiet;
check(
  "Stats count as complete up to the game that failed",
  firstReadThrough === gameDates[2027020003].replace("Z", ".000Z"),
  firstReadThrough,
);
check(
  "A player isn't marked out while a game of his team is unread",
  whileUnread?.status === "playing",
  `player 11 missed game 2 and played game 3, which failed: ${whileUnread?.status}`,
);

console.log = () => {};
await syncFantasy(syncArgs);
console.log = quiet;
check("The failed game is read on the next run", reads === 1, `${reads} reads`);
const secondReadThrough = await readThrough();
check("With every game read, stats are complete up to now", secondReadThrough === "2027-10-20T12:00:00.000Z", secondReadThrough);
const p11 = await statusOf(11);
const p12 = await statusOf(12);
const g13 = await statusOf(13);
check("A player who played the latest game is playing", p11?.status === "playing");
check(
  "A scratch is marked from the first game missed",
  p12?.status === "scratched" && new Date(p12.out_since).toISOString() === gameDates[2027020002].replace("Z", ".000Z"),
  JSON.stringify(p12),
);
check("A goalie dressed as backup isn't out", g13?.status === "playing", JSON.stringify(g13));
const lines = (await db.query(`select player_id, game_id::text, played, goals, assists, blocked_shots, win, shutout, saves from public.player_game_stats where season = $1 order by game_id, player_id`, [season2])).rows;
const line = (game, player) => lines.find((l) => l.game_id === String(game) && l.player_id === player);
check("Stat lines for every Swede who dressed", lines.length === 6, `${lines.length} lines`);
check("The shutout is credited", line(2027020001, 13)?.shutout === true && line(2027020001, 13)?.saves === 25);
check("The backup goalie's game is stored as not played", line(2027020002, 13)?.played === false);

reads = 0;
console.log = () => {};
await syncFantasy(syncArgs);
console.log = quiet;
const linesAgain = (await db.query(`select count(*)::int n from public.player_game_stats where season = $1`, [season2])).rows[0].n;
check("Another run reads nothing again and doubles nothing", reads === 0 && linesAgain === 6, `${reads} reads, ${linesAgain} lines`);

// ---------- prices ----------
// Season 2028-29 with simple settings, so the prices can be worked out by hand: prices from 40 to
// 140 on a straight line (curve 1), 2 games before a player's stats count fully, form = his last
// game, at most 10 coins a week.
//   Week 1 (Monday Oct 16, 2028) counts games before Sunday Oct 15, 12:00 Swedish time:
//     forward 21: 2 games, 4 points each; cap hit 1.0 (the lower)
//     forward 22: 2 games, 1 point each; cap hit 5.0 (the higher)
//     forward 23: no games, no cap hit
//     goalie 31: 2 wins with 20 saves (3 points each); goalie 32: a 10-save loss and a backup game
//   Week 2 (Oct 23) adds games from then until Sunday Oct 22, 12:00:
//     forward 21: 1 game, 0 points; forward 22: 2 goals on Sunday Oct 15 evening (after the
//     week 1 cutoff); forward 23 and goalie 31: no games (frozen); goalie 32: a 30-save shutout;
//     forward 24 joins the pool
const season3 = "20282029";
await db.exec(`
  insert into public.settings (season, points_weight, cap_weight, lowest_price, highest_price, curve, full_weight_games, budget, form_games, weekly_price_limit, weekly_swaps, form_weight)
    values ('${season3}', 0.85, 0.15, 40, 140, 1, 2, 500, 1, 10, 2, 0.5);
  insert into public.fantasy_players (season, player_id, slot, team) values
    ('${season3}', 21, 'F', 'NSH'), ('${season3}', 22, 'F', 'NSH'), ('${season3}', 23, 'F', 'NSH'),
    ('${season3}', 31, 'G', 'MIN'), ('${season3}', 32, 'G', 'MIN');
  insert into public.player_cap_hits values ('${season3}', 21, 1.0), ('${season3}', 22, 5.0);
  insert into public.player_game_stats (season, game_id, game_start, player_id, team, played, goals, assists, blocked_shots, penalty_minutes, win, shutout, saves) values
    ('${season3}', 2028020001, '2028-10-10T23:00:00Z', 21, 'NSH', true, 2, 0, 0, 0, false, false, 0),
    ('${season3}', 2028020002, '2028-10-12T23:00:00Z', 21, 'NSH', true, 2, 0, 0, 0, false, false, 0),
    ('${season3}', 2028020001, '2028-10-10T23:00:00Z', 22, 'NSH', true, 0, 1, 0, 0, false, false, 0),
    ('${season3}', 2028020002, '2028-10-12T23:00:00Z', 22, 'NSH', true, 0, 1, 0, 0, false, false, 0),
    ('${season3}', 2028020001, '2028-10-10T23:00:00Z', 31, 'MIN', true, 0, 0, 0, 0, true, false, 20),
    ('${season3}', 2028020002, '2028-10-12T23:00:00Z', 31, 'MIN', true, 0, 0, 0, 0, true, false, 20),
    ('${season3}', 2028020001, '2028-10-10T23:00:00Z', 32, 'MIN', true, 0, 0, 0, 0, false, false, 10),
    ('${season3}', 2028020002, '2028-10-12T23:00:00Z', 32, 'MIN', false, 0, 0, 0, 0, false, false, 0),
    ('${season3}', 2028020003, '2028-10-15T17:00:00Z', 22, 'NSH', true, 2, 0, 0, 0, false, false, 0),
    ('${season3}', 2028020004, '2028-10-17T23:00:00Z', 21, 'NSH', true, 0, 0, 0, 0, false, false, 0),
    ('${season3}', 2028020005, '2028-10-17T23:00:00Z', 32, 'MIN', true, 0, 0, 0, 0, true, true, 30);
`);
const ensure = async (now) => (await db.query(`select public.ensure_fantasy_prices($1::timestamptz) n`, [now])).rows[0].n;
const setReadThrough = (ts) =>
  db.query(
    `insert into public.fantasy_sync_status (season, read_through) values ($1, $2)
     on conflict (season) do update set read_through = excluded.read_through`,
    [season3, ts],
  );
const pricesFor = async (w) =>
  Object.fromEntries(
    (await db.query(`select player_id, price from public.player_prices where season = $1 and week = $2 order by 1`, [season3, w])).rows.map(
      (r) => [r.player_id, r.price],
    ),
  );
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const cutoff = async (w) => (await db.query(`select public.fantasy_price_cutoff($1::date) c`, [w])).rows[0].c.toISOString();
check("Prices count games before Sunday 12:00 Swedish time", (await cutoff("2026-12-21")) === "2026-12-20T11:00:00.000Z");
check("…in summer time too", (await cutoff("2027-06-07")) === "2027-06-06T10:00:00.000Z");

const monday = "2028-10-16T12:00:00Z";
check("No prices before the sync has said how far it has read", (await ensure(monday)) === 0);
await setReadThrough("2028-10-15T09:00:00Z");
check("No prices while a game they count is still unread", (await ensure(monday)) === 0);
await setReadThrough("2028-10-17T00:00:00Z");
const written = await ensure(monday);
const week1 = await pricesFor("2028-10-16");
check("Starting prices for everyone in the pool", written === 5, `${written} written`);
check(
  "Starting prices: points per game by rank, cap hit, shrinkage, goalies by points",
  same(week1, { 21: 125, 22: 55, 23: 90, 31: 140, 32: 40 }),
  JSON.stringify(week1),
);
await db.exec(`insert into public.fantasy_players (season, player_id, slot, team) values ('${season3}', 24, 'F', 'NSH')`);
check("A player new to the pool gets a price within the hour", (await ensure(monday)) === 1);
check("…without changing anyone else's", same(await pricesFor("2028-10-16"), { ...week1, 24: 73 }));

const sundayMorning = "2028-10-22T09:30:00Z"; // 11:30 Swedish time
const sundayAfternoon = "2028-10-22T14:00:00Z"; // 16:00 Swedish time
await setReadThrough(sundayMorning);
check("Next week's prices wait until Sunday 12:00", (await ensure(sundayMorning)) === 0);
await setReadThrough("2028-10-22T09:00:00Z");
check("…and until the games they count are read", (await ensure(sundayAfternoon)) === 0);
await setReadThrough(sundayAfternoon);
const written2 = await ensure(sundayAfternoon);
const week2 = await pricesFor("2028-10-23");
check("Next week's prices for everyone", written2 === 6, `${written2} written`);
check(
  "Weekly change: at most 10 coins, frozen without games, Sunday evening counts for next week",
  same(week2, { 21: 115, 22: 65, 23: 90, 24: 73, 31: 140, 32: 50 }),
  JSON.stringify(week2),
);
check("Running again changes nothing", (await ensure(sundayAfternoon)) === 0 && same(await pricesFor("2028-10-23"), week2));
check("Next week's prices aren't this week's yet", (await week(sundayAfternoon)) === "2028-10-16");

const anonPrices = await as("anon", null, `select * from public.fantasy_current_prices`);
check("Anon can read current prices", !anonPrices.error, anonPrices.error);
const anonStatus = await as("anon", null, `select * from public.fantasy_sync_status`);
check("Anon can't read the sync status", Boolean(anonStatus.error), anonStatus.error || "returned rows");
for (const [role, user, sql] of [
  ["anon", null, `select public.ensure_fantasy_prices()`],
  ["authenticated", alice, `select public.write_fantasy_prices('${season3}', '2028-10-30')`],
  ["authenticated", alice, `select * from public.fantasy_target_prices('${season3}', now())`],
]) {
  const result = await as(role, user, sql);
  check(`${role === "anon" ? "Anon" : "Signed-in users"} can't run ${sql.match(/public\.(\w+)/)[1]}`, Boolean(result.error), result.error || "ran");
}

// ---------- building a team, swaps and renaming (step 5) ----------
// Season 2029-30, the latest with settings and so the current one, with prices set by hand:
//   week of Monday Oct 15, 2029: goalies 41: 150, 42: 60; defensemen 51: 120, 52: 70, 53: 50;
//                                forwards 61: 140, 62: 80, 63: 60, 64: 40
//   week of Monday Oct 22: the same, but 61 costs 130 and 64 costs 50
const season4 = "20292030";
const dave = "55555555-5555-5555-5555-555555555555";
const erin = "66666666-6666-6666-6666-666666666666";
const frank = "77777777-7777-7777-7777-777777777777";
const slots = { 41: "G", 42: "G", 51: "D", 52: "D", 53: "D", 61: "F", 62: "F", 63: "F", 64: "F" };
const octPrices = { 41: 150, 42: 60, 51: 120, 52: 70, 53: 50, 61: 140, 62: 80, 63: 60, 64: 40 };
const priceRows = (w, prices) => Object.entries(prices).map(([id, price]) => `('${season4}', ${id}, '${w}', ${price})`);
await db.exec(`
  insert into auth.users values ('${dave}'), ('${erin}'), ('${frank}');
  insert into public.settings (season, points_weight, cap_weight, lowest_price, highest_price, curve, full_weight_games, budget, form_games, weekly_price_limit, weekly_swaps, form_weight)
    values ('${season4}', 0.85, 0.15, 40, 150, 2, 20, 500, 5, 10, 2, 0.5);
  insert into public.fantasy_players (season, player_id, slot, team) values
    ${Object.entries(slots).map(([id, slot]) => `('${season4}', ${id}, '${slot}', 'NSH')`).join(", ")};
  insert into public.player_prices (season, player_id, week, price) values
    ${[...priceRows("2029-10-15", octPrices), ...priceRows("2029-10-22", { ...octPrices, 61: 130, 64: 50 })].join(", ")};
`);
const attempt = async (sql, params) => {
  try {
    return { rows: (await db.query(sql, params)).rows };
  } catch (e) {
    return { error: e.message };
  }
};
const tuesday = "2029-10-16T12:00:00Z";
const daveSix = [42, 52, 53, 62, 63, 64]; // 360 coins
const createTeam = (owner, name, players, now = tuesday) =>
  attempt(`select public.fantasy_create_team($1, $2, $3, $4::int[], $5) id`, [owner, season4, name, `{${players.join(",")}}`, now]);
const swap = (owner, out, into, now) => attempt(`select public.fantasy_swap_player($1, $2, $3, $4, $5)`, [owner, season4, out, into, now]);
const rename = (owner, name) => attempt(`select public.fantasy_rename_team($1, $2, $3) n`, [owner, season4, name]);
const refused = (name, result, code) => check(name, result.error === code, result.error || "accepted");

check("The current season is the latest with settings", (await db.query(`select public.fantasy_season() s`)).rows[0].s === season4);
const anonNow = await as("anon", null, `select season, budget, weekly_swaps from public.fantasy_now`);
check(
  "Anon can read the season, budget and swaps per week",
  JSON.stringify(anonNow.rows) === JSON.stringify([{ season: season4, budget: 500, weekly_swaps: 2 }]),
  anonNow.error || JSON.stringify(anonNow.rows),
);

refused("A team over the budget is refused", await createTeam(erin, "Erin XI", [41, 51, 52, 61, 62, 63]), "over_budget");
refused("…and one with two goalies", await createTeam(erin, "Erin XI", [41, 42, 52, 62, 63, 64]), "roster_mix");
refused("…and one with five players", await createTeam(erin, "Erin XI", [42, 52, 53, 62, 63]), "roster_size");
refused("…and one with a player twice", await createTeam(erin, "Erin XI", [42, 52, 52, 62, 63, 64]), "roster_size");
refused("…and one with a player not in the pool", await createTeam(erin, "Erin XI", [42, 52, 53, 62, 63, 999]), "unknown_player");
refused("…and one built before there are prices", await createTeam(erin, "Erin XI", daveSix, "2029-10-14T12:00:00Z"), "no_price");

const built = await createTeam(dave, "  Dave's   Dragons ", daveSix);
const daveTeam = (await db.query(`select id, name, coins from public.teams where owner = $1`, [dave])).rows[0];
check(
  "A team under the budget is built, with its name tidied",
  !built.error && daveTeam?.name === "Dave's Dragons" && daveTeam.coins === 140,
  built.error || JSON.stringify(daveTeam),
);
const davePicks = (await db.query(`select player_id, slot, bought_for from public.picks where team_id = $1 order by player_id`, [daveTeam.id])).rows;
check(
  "…with its six players bought at this week's prices",
  same(davePicks.map((k) => [k.player_id, k.slot, k.bought_for]), [[42, "G", 60], [52, "D", 70], [53, "D", 50], [62, "F", 80], [63, "F", 60], [64, "F", 40]]),
  JSON.stringify(davePicks),
);
refused("A second team for the same account is refused", await createTeam(dave, "Dave Again", daveSix), "team_exists");
refused("A name another team has, in any case, is refused", await createTeam(erin, "DAVE'S DRAGONS", daveSix), "name_taken");
refused("A name under 3 characters is refused", await createTeam(erin, "  AB ", daveSix), "name_length");
refused("…and one over 30", await createTeam(erin, "x".repeat(31), daveSix), "name_length");
for (const name of ["Fuckers United", "Sh1t Happens", "Kuk FC", "Fittans IF"]) {
  refused(`A blocked word is refused: ${name}`, await createTeam(erin, name, daveSix), "name_blocked");
}
for (const name of ["Slutspelsgänget", "Analysgruppen", "Dickens IF", "Tre Kronor"]) {
  const ok = await attempt(`select public.fantasy_clean_team_name($1, $2) n`, [season4, name]);
  check(`An ordinary name is allowed: ${name}`, ok.rows?.[0].n === name, ok.error);
}
const erinBuilt = await createTeam(erin, "Erin XI", [42, 51, 53, 62, 63, 64]);
check("Two teams can have the same players", !erinBuilt.error, erinBuilt.error);

// Tuesday evening's game: 61 scores, 64 has an assist and 62 blocks two shots. 61 scores again on
// Thursday. Dave swaps 64 out for 61 during Tuesday's game.
await db.exec(`
  insert into public.player_game_stats (season, game_id, game_start, player_id, team, goals, assists, blocked_shots) values
    ('${season4}', 2029020001, '2029-10-16T23:00:00Z', 61, 'NSH', 1, 0, 0),
    ('${season4}', 2029020001, '2029-10-16T23:00:00Z', 62, 'NSH', 0, 0, 2),
    ('${season4}', 2029020001, '2029-10-16T23:00:00Z', 64, 'NSH', 0, 1, 0),
    ('${season4}', 2029020002, '2029-10-18T23:00:00Z', 61, 'NSH', 1, 0, 0);
`);
const coins = async () => (await db.query(`select coins from public.teams where id = $1`, [daveTeam.id])).rows[0].coins;
const duringGame = "2029-10-16T23:30:00Z";
const swap1 = await swap(dave, 64, 61, duringGame);
check("A swap sells at the current price and buys at the new player's", !swap1.error && (await coins()) === 40, swap1.error || `${await coins()} coins`);
refused("A swap to another position is refused", await swap(dave, 52, 41, duringGame), "wrong_slot");
refused("A player already on the team can't be bought again", await swap(dave, 62, 63, duringGame), "already_on_team");
refused("A player not on the team can't be sold", await swap(dave, 64, 63, duringGame), "not_on_team");
refused("A swap that would leave the team under 0 coins is refused", await swap(dave, 53, 51, duringGame), "over_budget");
const swap2 = await swap(dave, 63, 64, "2029-10-17T12:00:00Z");
check("A second swap in the week", !swap2.error && (await coins()) === 60, swap2.error || `${await coins()} coins`);
refused("A third swap in the week is refused", await swap(dave, 62, 63, "2029-10-20T12:00:00Z"), "no_swaps_left");
refused("…still on Monday at 07:30", await swap(dave, 62, 63, "2029-10-22T05:30:00Z"), "no_swaps_left");
const swap3 = await swap(dave, 61, 63, "2029-10-22T07:30:00Z");
const sold61 = (await db.query(`select sold_for from public.picks where team_id = $1 and player_id = 61`, [daveTeam.id])).rows[0];
check(
  "Swaps reset on Monday at 08:00, and sell at the new week's price",
  !swap3.error && sold61?.sold_for === 130 && (await coins()) === 130,
  swap3.error || JSON.stringify({ sold61, coins: await coins() }),
);

// Dave's points: 62's blocks (0.4) and 64's assist (1) in Tuesday's game, and 61's goal on
// Thursday (2). 61's goal on Tuesday came before the swap, so it doesn't count.
const davePoints = (await db.query(`select points::float p from public.team_points_season where team_id = $1`, [daveTeam.id])).rows[0]?.p;
check("A player swapped in during a game doesn't score from it, and the one swapped out does", Math.abs(davePoints - 3.4) < 1e-9, String(davePoints));
const pick61 = (await db.query(`select games::int, points::float from public.fantasy_pick_totals where team_id = $1 and player_id = 61`, [daveTeam.id])).rows[0];
check("A pick's totals count only its own games", pick61?.games === 1 && pick61.points === 2, JSON.stringify(pick61));
const season61 = (await db.query(`select games::int, points::float from public.fantasy_player_totals where season = $1 and player_id = 61`, [season4])).rows[0];
check("A player's totals count his whole season", season61?.games === 2 && season61.points === 4, JSON.stringify(season61));

refused("Renaming to another team's name is refused", await rename(dave, "erin xi"), "name_taken");
const recased = await rename(dave, "DAVE'S DRAGONS");
check("A team can change the case of its own name", recased.rows?.[0].n === "DAVE'S DRAGONS", recased.error);
refused("Renaming without a team is refused", await rename(frank, "Frank FC"), "no_team");

// What the browser can do
const anonCreate = await as("anon", null, `select public.create_team('Anon FC', '{42,52,53,62,63,64}')`);
check("Anon can't build a team", Boolean(anonCreate.error), anonCreate.error || "ran");
for (const sql of [
  `select public.fantasy_create_team('${frank}', '${season4}', 'Frank FC', '{42,52,53,62,63,64}', '${tuesday}')`,
  `select public.fantasy_swap_player('${dave}', '${season4}', 62, 61, now())`,
  `select public.fantasy_rename_team('${dave}', '${season4}', 'Taken Over')`,
  `select public.fantasy_clean_team_name('${season4}', 'Frank FC')`,
]) {
  const result = await as("authenticated", frank, sql);
  check(`Signed-in users can't run ${sql.match(/public\.(\w+)/)[1]}`, Boolean(result.error), result.error || "ran");
}
// Today has no 2029-30 prices, so these reach the rules and stop at the price
const frankBuild = await as("authenticated", frank, `select public.create_team('Frank FC', '{42,52,53,62,63,64}')`);
check("create_team checks the rules for the signed-in user, now", frankBuild.error === "no_price", frankBuild.error || "built");
const daveSwap = await as("authenticated", dave, `select public.swap_player(62, 61)`);
check("swap_player swaps on the signed-in user's own team, now", daveSwap.error === "no_price", daveSwap.error || "swapped");
const daveRename = await as("authenticated", dave, `select public.rename_team('  Dave  Rides Again ') n`);
check("rename_team renames the signed-in user's own team", daveRename.rows?.[0].n === "Dave Rides Again", daveRename.error);
const anonPicks = await as("anon", null, `select count(*)::int n from public.fantasy_pick_totals where team_id = $1`, [daveTeam.id]);
check("Anon can read a team's picks and their points", anonPicks.rows?.[0].n === 9, anonPicks.error || JSON.stringify(anonPicks.rows));
const frankSwaps = await as("authenticated", frank, `select count(*)::int n from public.swaps where team_id = $1`, [daveTeam.id]);
check("Other users can't see a team's swaps", frankSwaps.rows?.[0].n === 0, frankSwaps.error);
const anonWords = await as("anon", null, `select * from public.team_name_blocklist`);
check("Anon can't read the blocked words", Boolean(anonWords.error), anonWords.error || "returned rows");

// ---------- the leaderboard (step 6) ----------
// Dave's Dragons (renamed Dave Rides Again) has 3.4 points and Erin XI 1.4: 62's blocks and 64's assist.
// Two updates an hour apart: Erin led at the first and Dave at the second.
const erinTeam = (await db.query(`select id from public.teams where owner = $1`, [erin])).rows[0];
await db.exec(`
  insert into public.rank_snapshots (team_id, board, taken_at, rank, points) values
    ('${erinTeam.id}', 'season', now() - interval '2 hours', 1, 1.4),
    ('${daveTeam.id}', 'season', now() - interval '2 hours', 2, 0),
    ('${daveTeam.id}', 'season', now() - interval '1 hour', 1, 3.4),
    ('${erinTeam.id}', 'season', now() - interval '1 hour', 2, 1.4);
`);
const lb = await as(
  "anon",
  null,
  `select board, name, points::float points, rank, previous_rank from public.fantasy_leaderboard where season = $1 order by board, rank`,
  [season4],
);
const lbSeason = lb.rows?.filter((r) => r.board === "season");
check(
  "Season board: ranks and points, with each team's rank at the update before the latest",
  same(lbSeason?.map((r) => [r.name, r.points, r.rank, r.previous_rank]), [["Dave Rides Again", 3.4, 1, 2], ["Erin XI", 1.4, 2, 1]]),
  lb.error || JSON.stringify(lbSeason),
);
const pointsViews = await as(
  "anon",
  null,
  `select 'season' board, team_id, points::float, rank::int from public.team_points_season where season = $1
   union all select 'week', team_id, points::float, rank::int from public.team_points_week where season = $1 order by 1, 2`,
  [season4],
);
const lbAll = await as(
  "anon",
  null,
  `select board, team_id, points::float, rank from public.fantasy_leaderboard where season = $1 order by 1, 2`,
  [season4],
);
check(
  "Both boards' totals and ranks match team_points_season and team_points_week",
  lbAll.rows?.length === 4 && same(lbAll.rows, pointsViews.rows),
  lbAll.error || JSON.stringify(lbAll.rows),
);
const lbWeek = lb.rows?.filter((r) => r.board === "week");
check("No change on the weekly board before two updates this week", lbWeek?.every((r) => r.previous_rank === null), JSON.stringify(lbWeek));
// In 2026-27 only Bob United is left (Alice's account was deleted above), and it's hidden
const lbOld = await as("authenticated", bob, `select name from public.fantasy_leaderboard where season = '20262027'`);
check("Hidden teams are left out, even for their owner", lbOld.rows?.length === 0, lbOld.error || JSON.stringify(lbOld.rows));

// The last two updates, at given moments
await db.exec(`
  insert into public.rank_snapshots (team_id, board, taken_at, rank, points) values
    ('${daveTeam.id}', 'season', '2029-10-17T10:00:00Z', 1, 0),
    ('${daveTeam.id}', 'season', '2029-10-19T10:00:00Z', 1, 2),
    ('${daveTeam.id}', 'week', '2029-10-17T10:00:00Z', 1, 0),
    ('${daveTeam.id}', 'week', '2029-10-21T10:00:00Z', 1, 2),
    ('${daveTeam.id}', 'week', '2029-10-23T10:00:00Z', 1, 2);
`);
const updates = async (b, at) => {
  const r = (await db.query(`select latest, previous from public.fantasy_board_updates($1, $2)`, [b, at])).rows[0];
  return [r.latest?.toISOString() ?? null, r.previous?.toISOString() ?? null];
};
check(
  "Season board: the latest update and the one before it",
  same(await updates("season", "2029-10-20T00:00:00Z"), ["2029-10-19T10:00:00.000Z", "2029-10-17T10:00:00.000Z"]),
);
check(
  "Weekly board: the week's latest update and the one before it",
  same(await updates("week", "2029-10-21T12:00:00Z"), ["2029-10-21T10:00:00.000Z", "2029-10-17T10:00:00.000Z"]),
);
check(
  "Weekly board: last week's updates don't count after Monday 08:00",
  same(await updates("week", "2029-10-23T12:00:00Z"), ["2029-10-23T10:00:00.000Z", null]),
);
check("A board without updates", same(await updates("week", "2029-10-08T12:00:00Z"), [null, null]));

const games61 = await as(
  "anon",
  null,
  `select game_id::text, goals, points::float from public.fantasy_pick_games where team_id = $1 and player_id = 61 order by game_start`,
  [daveTeam.id],
);
check(
  "A team's games: only the games each pick scored from, with the stats behind them",
  same(games61.rows, [{ game_id: "2029020002", goals: 1, points: 2 }]),
  games61.error || JSON.stringify(games61.rows),
);
const daveGames = await as("anon", null, `select coalesce(sum(points), 0)::float p from public.fantasy_pick_games where team_id = $1`, [daveTeam.id]);
check("…adding up to the team's season points", Math.abs(daveGames.rows?.[0].p - 3.4) < 1e-9, daveGames.error || JSON.stringify(daveGames.rows));
await db.exec(`
  insert into public.picks (team_id, player_id, slot, bought_for, added_at) values ('bbbbbbbb-0000-0000-0000-000000000002', 1, 'F', 140, '2026-12-01T00:00:00Z');
`);
const bobGames = await as("anon", null, `select count(*)::int n from public.fantasy_pick_games where team_id = 'bbbbbbbb-0000-0000-0000-000000000002'`);
const bobOwnGames = await as("authenticated", bob, `select count(*)::int n from public.fantasy_pick_games where team_id = 'bbbbbbbb-0000-0000-0000-000000000002'`);
check(
  "Hidden teams' games are left out, except for their owner",
  bobGames.rows?.[0].n === 0 && bobOwnGames.rows?.[0].n === 2,
  bobGames.error || bobOwnGames.error || JSON.stringify([bobGames.rows, bobOwnGames.rows]),
);

// ---------- deleting your own account (delete_my_account) ----------
const carol = "44444444-4444-4444-4444-444444444444";
await db.exec(`
  insert into auth.users values ('${carol}');
  insert into public.teams (id, owner, season, name, coins) values ('cccccccc-0000-0000-0000-000000000003', '${carol}', '20262027', 'Carol City', 0);
  insert into public.picks (team_id, player_id, slot, bought_for, added_at) values ('cccccccc-0000-0000-0000-000000000003', 1, 'F', 140, '2026-12-01T00:00:00Z');
`);
const anonDelete = await as("anon", null, `select public.delete_my_account()`);
check("Anon can't delete accounts", Boolean(anonDelete.error), anonDelete.error || "ran");
const carolDelete = await as("authenticated", carol, `select public.delete_my_account()`);
const afterDelete = (
  await db.query(
    `select (select count(*) from auth.users where id = $1)::int users, (select count(*) from public.teams where owner = $1)::int teams,
            (select count(*) from public.picks where team_id = 'cccccccc-0000-0000-0000-000000000003')::int picks,
            (select count(*) from auth.users where id = $2)::int bob`,
    [carol, bob],
  )
).rows[0];
check(
  "A user deletes their own account, team and picks, and nobody else's",
  !carolDelete.error && afterDelete.users === 0 && afterDelete.teams === 0 && afterDelete.picks === 0 && afterDelete.bob === 1,
  carolDelete.error || JSON.stringify(afterDelete),
);

console.log(failures ? `\n${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
