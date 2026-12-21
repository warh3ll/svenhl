// SVENHL Fantasy (docs/fantasy-plan.md): turns finished games into per-game stat lines and writes
// them, the player pool, how far the stats are complete and leaderboard snapshots to Supabase.
// Called from sync.mjs. The weekly prices are worked out in the database (pg_cron).
//
// Stats are stored, not fantasy points: the database works the points out from the scoring table.

import { createClient } from "@supabase/supabase-js";

const REGULAR_SEASON = 2;
// Older games read per run, two API calls each. The first runs of a season fill in the games so
// far, newest first; after that only a game missed by the past week's window is ever fetched here.
const MAX_GAME_FETCHES = 60;
const WRITE_BATCH = 500;
const READ_PAGE = 1000;

const seconds = (toi) => {
  const [minutes, secs] = String(toi || "0:00").split(":").map(Number);
  return (minutes || 0) * 60 + (secs || 0);
};

const slotFor = (position) => (position === "G" ? "G" : position === "D" ? "D" : "F");

// ---------- stat lines ----------

// One line per Swede who dressed in a regular season game, from its boxscore and its landing page
// (the scoring summary). swedes: Set of player IDs (strings), skaters and goalies.
export function fantasyLines(landing, boxscore, swedes) {
  if (boxscore.gameType !== REGULAR_SEASON) return [];
  const game = { season: String(boxscore.season), game_id: Number(boxscore.id), game_start: boxscore.startTimeUTC };

  // The boxscore has goals and assists for skaters only, so goalies' come from the scoring summary.
  // Shootout goals aren't goals in the stats, so they're left out.
  const goalieScoring = new Map();
  const add = (id, key) => {
    const row = goalieScoring.get(id) || { goals: 0, assists: 0 };
    row[key]++;
    goalieScoring.set(id, row);
  };
  for (const period of landing.summary?.scoring || []) {
    if (period.periodDescriptor?.periodType === "SO") continue;
    for (const goal of period.goals || []) {
      add(goal.playerId, "goals");
      for (const assist of goal.assists || []) add(assist.playerId, "assists");
    }
  }

  const lines = [];
  for (const side of ["homeTeam", "awayTeam"]) {
    const team = boxscore[side]?.abbrev || "UNK";
    const stats = boxscore.playerByGameStats?.[side] || {};
    for (const p of [...(stats.forwards || []), ...(stats.defense || [])]) {
      if (!swedes.has(String(p.playerId))) continue;
      lines.push({
        ...game,
        player_id: p.playerId,
        team,
        played: true,
        goals: p.goals || 0,
        assists: p.assists || 0,
        blocked_shots: p.blockedShots || 0,
        penalty_minutes: p.pim || 0,
        win: false,
        shutout: false,
        saves: 0,
      });
    }
    // Both dressed goalies are listed; the backup has no time on ice
    const goalies = stats.goalies || [];
    const goaliesInNet = goalies.filter((g) => seconds(g.toi) > 0).length;
    for (const g of goalies) {
      if (!swedes.has(String(g.playerId))) continue;
      const win = g.decision === "W";
      const scoring = goalieScoring.get(g.playerId) || { goals: 0, assists: 0 };
      lines.push({
        ...game,
        player_id: g.playerId,
        team,
        played: seconds(g.toi) > 0,
        goals: scoring.goals,
        assists: scoring.assists,
        blocked_shots: 0,
        penalty_minutes: g.pim || 0,
        win,
        // The NHL doesn't credit a shutout shared by two goalies
        shutout: win && (g.goalsAgainst || 0) === 0 && goaliesInNet === 1,
        saves: g.saves || 0,
      });
    }
  }
  return lines;
}

// ---------- who is out ----------

// A player is out once his team has finished a game he wasn't in (for a goalie: wasn't dressed
// for). out_since is that first missed game's start. He counts as scratched when the NHL listed
// him as a scratch for the latest game he missed, otherwise out (injured, ill or sent down).
//   pool: [{ season, player_id, slot, team }]
//   lastGames: Map player_id -> start of his latest game
//   teamGames: Map team -> [{ id, date }] of the team's games already read, oldest first
//   absences: Map "gameId:playerId" -> "scratched" | "out", from games.json
export function playerStatuses(pool, lastGames, teamGames, absences) {
  return pool.map((player) => {
    const last = lastGames.get(player.player_id);
    // No games stored yet (the first runs of a season): nothing to compare
    const missed = last ? (teamGames.get(player.team) || []).filter((g) => Date.parse(g.date) > Date.parse(last)) : [];
    if (missed.length === 0) return { ...player, status: "playing", out_since: null };
    const latest = missed.at(-1);
    const scratched = absences.get(`${latest.id}:${player.player_id}`) === "scratched";
    return { ...player, status: scratched ? "scratched" : "out", out_since: missed[0].date };
  });
}

// ---------- storage ----------

// Reads and writes through Supabase's API with the secret key (the service role), which bypasses the tables'
// access rules. Any object with the same three methods works (the tests use one on PGlite).
export function supabaseStore(url, secretKey) {
  const client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const ok = ({ error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };
  return {
    // Every row of a table or view for a season, a page at a time
    async selectAll(table, columns, season, orderBy) {
      const rows = [];
      for (let from = 0; ; from += READ_PAGE) {
        const result = await client
          .from(table)
          .select(columns)
          .eq("season", season)
          .order(orderBy)
          .range(from, from + READ_PAGE - 1);
        ok(result, `Reading ${table}`);
        rows.push(...result.data);
        if (result.data.length < READ_PAGE) return rows;
      }
    },
    // ignoreDuplicates: only add rows that aren't there yet, leaving existing ones as they are
    async upsert(table, rows, conflictColumns, { ignoreDuplicates = false } = {}) {
      for (let i = 0; i < rows.length; i += WRITE_BATCH) {
        ok(
          await client.from(table).upsert(rows.slice(i, i + WRITE_BATCH), { onConflict: conflictColumns, ignoreDuplicates }),
          `Writing ${table}`,
        );
      }
    },
    async insert(table, rows) {
      for (let i = 0; i < rows.length; i += WRITE_BATCH) {
        ok(await client.from(table).insert(rows.slice(i, i + WRITE_BATCH)), `Writing ${table}`);
      }
    },
  };
}

// ---------- the sync step ----------

// season: e.g. "20262027"
// players, goalies: this season's rows from players-/goalies-<season>.json
// recentGames: Map gameId -> { season, gameStart, lines } for the regular season games read this run
// schedule: the season schedule (schedule-<season>.json)
// absences: Map "gameId:playerId" -> reason, from games.json
// fetchGame(id): resolves to { landing, boxscore } for a game
// now: the time in ms (tests only)
export async function syncFantasy({
  store,
  season,
  players,
  goalies,
  recentGames,
  schedule,
  absences,
  fetchGame,
  maxGameFetches = MAX_GAME_FETCHES,
  now = Date.now(),
}) {
  const swedes = new Set([...players, ...goalies].map((p) => String(p.id)));
  const pool = [
    ...players.map((p) => ({ season, player_id: Number(p.id), slot: slotFor(p.position), team: p.team_abbr })),
    ...goalies.map((g) => ({ season, player_id: Number(g.id), slot: "G", team: g.team_abbr })),
  ];

  const finished = (schedule.games || [])
    .filter((g) => g.status === "final" && Number(g.id.slice(4, 6)) === REGULAR_SEASON && g.id.startsWith(season.slice(0, 4)))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const synced = new Set(
    (await store.selectAll("fantasy_synced_games", "game_id", season, "game_id")).map((r) => String(r.game_id)),
  );

  // The past week's games were read by syncGames already. Their lines are written again on every
  // run, which picks up the NHL's corrections to a game's stats in its first days.
  const games = new Map();
  for (const [id, game] of recentGames) if (game.season === season) games.set(id, game);

  // Older games not read yet, newest first
  const missing = finished.filter((g) => !synced.has(g.id) && !games.has(g.id)).reverse();
  let fetched = 0;
  for (const g of missing.slice(0, maxGameFetches)) {
    try {
      const { landing, boxscore } = await fetchGame(g.id);
      games.set(g.id, { season, gameStart: boxscore.startTimeUTC || g.date, lines: fantasyLines(landing, boxscore, swedes) });
      fetched++;
    } catch (e) {
      console.error(`Fantasy: failed to read game ${g.id}:`, e.message);
    }
  }

  // Stats first, then the games as read, so a failed write leaves them to be read again
  const lines = [...games.values()].flatMap((g) => g.lines);
  await store.upsert("player_game_stats", lines, "game_id,player_id");
  await store.upsert(
    "fantasy_synced_games",
    [...games].map(([id, g]) => ({ game_id: Number(id), season, game_start: g.gameStart, synced_at: new Date().toISOString() })),
    "game_id",
  );
  const newGames = [...games.keys()].filter((id) => !synced.has(id));
  for (const id of games.keys()) synced.add(id);

  // How far the stats are complete, for the weekly prices: up to the start of the earliest game
  // that has started but isn't stored (still on, or not read yet). Postponed games don't count.
  const seasonGames = (schedule.games || []).filter(
    (g) => Number(g.id.slice(4, 6)) === REGULAR_SEASON && g.id.startsWith(season.slice(0, 4)),
  );
  const notStored = seasonGames
    .filter((g) => !g.scheduleState && !synced.has(g.id) && Date.parse(g.date) < now)
    .map((g) => Date.parse(g.date));
  const readThrough = new Date(Math.min(now, ...notStored)).toISOString();
  // An empty schedule (a failed download) says nothing about how far the stats go
  if (seasonGames.length > 0) {
    await store.upsert(
      "fantasy_sync_status",
      [{ season, read_through: readThrough, updated_at: new Date(now).toISOString() }],
      "season",
    );
  }

  // The player pool and who is out
  const lastGames = new Map(
    (await store.selectAll("fantasy_last_games", "player_id,last_game", season, "player_id")).map((r) => [r.player_id, r.last_game]),
  );
  const teamGames = new Map();
  // Teams with a finished game not read yet: one of their players may have played in it, so
  // their statuses can't be worked out until it has been read
  const unreadTeams = new Set();
  for (const g of finished) {
    for (const team of [g.home, g.away]) {
      if (synced.has(g.id)) teamGames.set(team, [...(teamGames.get(team) || []), g]);
      else unreadTeams.add(team);
    }
  }
  const statuses = playerStatuses(pool, lastGames, teamGames, absences);
  await store.upsert(
    "fantasy_players",
    statuses.filter((s) => !unreadTeams.has(s.team)),
    "season,player_id",
  );
  // Players of those teams keep their status for now; a player new to the pool joins as playing
  await store.upsert(
    "fantasy_players",
    statuses.filter((s) => unreadTeams.has(s.team)).map((s) => ({ ...s, status: "playing", out_since: null })),
    "season,player_id",
    { ignoreDuplicates: true },
  );

  // Ranks after new games, for the leaderboard's change since the last update
  let snapshots = 0;
  if (newGames.length > 0) {
    const takenAt = new Date().toISOString();
    for (const board of ["season", "week"]) {
      const rows = await store.selectAll(`team_points_${board}`, "team_id,points,rank", season, "team_id");
      await store.insert(
        "rank_snapshots",
        rows.map((r) => ({ team_id: r.team_id, board, taken_at: takenAt, rank: r.rank, points: r.points })),
      );
      snapshots += rows.length;
    }
  }

  const out = statuses.filter((s) => s.status !== "playing" && !unreadTeams.has(s.team)).length;
  const left = missing.length - fetched;
  console.log(
    `Fantasy: ${lines.length} stat lines from ${games.size} games (${newGames.length} new, ${fetched} older games read` +
      `${left > 0 ? `, ${left} still to read` : ""}), ${pool.length} players (${out} out or scratched), ${snapshots} rank snapshots, ` +
      `stats complete up to ${readThrough}`,
  );
}
