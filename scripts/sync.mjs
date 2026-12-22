// Fetches Swedish NHL player stats, recent games and highlight videos, and writes them
// as static JSON files to public/data/ for the site to read.
//
// Usage:
//   node scripts/sync.mjs                    # sync the current season, recent games and videos
//   node scripts/sync.mjs --season 20252026  # (re)sync stats and Impact records for one specific season only
//
// Environment:
//   YOUTUBE_API_KEY  optional; without it highlight search and the NHL Sverige carousel are skipped
//   SUPABASE_URL, SUPABASE_SECRET_KEY
//                    optional; without them fantasy stats aren't written (scripts/fantasy.mjs)
//
// Game state (cached highlight video IDs) is carried over from the existing public/data/games.json,
// and the Impact records from impact-<season>.json, so the workflow downloads the live copies first.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { fantasyLines, supabaseStore, syncFantasy } from "./fantasy.mjs";

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "data");
const youtubeApiKey = process.env.YOUTUBE_API_KEY;

// Only regular season games (gameTypeId 2) count towards season stats, not playoffs
const REGULAR_SEASON = 2;
const PLAYOFFS = 3;

// How many days of games to keep in games.json (home feed, weekly top players, player game logs)
const GAME_HISTORY_DAYS = 14;

// YouTube Data API quota is 10,000 units/day and a search costs 100. Highlights are found in
// the NHL uploads list (a few units per sync); search is only a fallback for games still missing
// a video 6 hours after puck drop. With syncs every 30 minutes, 1 search per run stays under the quota.
const MAX_YOUTUBE_SEARCHES_PER_SYNC = 1;
// Pages of 50 latest NHL uploads to scan for highlight videos each sync (1 quota unit each)
const UPLOAD_PAGES_PER_SYNC = 4;
const MIN_HIGHLIGHT_DURATION_SECONDS = 300;
const EXCLUDE_TITLE_PATTERNS = /\b(#shorts?|short|goal of the|save of the|hit of the|fight|shootout only)\b/i;
const PREFER_TITLE_PATTERNS = /\b(full highlights?|game recap|extended highlights?|nhl highlights?)\b/i;
const NHL_CHANNEL_ID = "UCqFMzb-4AUf6WAIbl132QKA";
const NHL_SVERIGE_PLAYLIST_ID = "PLfsAEO-f92nqOtemyyAvcxpKU6JjiAGqM";

const TEAM_NAMES = {
  ANA: "Anaheim Ducks",
  ARI: "Arizona Coyotes",
  BOS: "Boston Bruins",
  BUF: "Buffalo Sabres",
  CGY: "Calgary Flames",
  CAR: "Carolina Hurricanes",
  CHI: "Chicago Blackhawks",
  COL: "Colorado Avalanche",
  CBJ: "Columbus Blue Jackets",
  DAL: "Dallas Stars",
  DET: "Detroit Red Wings",
  EDM: "Edmonton Oilers",
  FLA: "Florida Panthers",
  LAK: "Los Angeles Kings",
  MIN: "Minnesota Wild",
  MTL: "Montréal Canadiens",
  NSH: "Nashville Predators",
  NJD: "New Jersey Devils",
  NYI: "New York Islanders",
  NYR: "New York Rangers",
  OTT: "Ottawa Senators",
  PHI: "Philadelphia Flyers",
  PIT: "Pittsburgh Penguins",
  SJS: "San Jose Sharks",
  SEA: "Seattle Kraken",
  STL: "St. Louis Blues",
  TBL: "Tampa Bay Lightning",
  TOR: "Toronto Maple Leafs",
  UTA: "Utah Mammoth",
  VAN: "Vancouver Canucks",
  VGK: "Vegas Golden Knights",
  WSH: "Washington Capitals",
  WPG: "Winnipeg Jets",
};

// ---------- helpers ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// fetch JSON with a few retries; the NHL API rate limits bursts with HTTP 429
async function fetchJson(url, { retries = 5 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url);
    if (response.ok) return response.json();
    if (attempt < retries && (response.status === 429 || response.status >= 500)) {
      const retryAfter = Number(response.headers.get("retry-after"));
      await sleep(retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${response.status} ${response.statusText} for ${url.split("?")[0]}`);
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(path.join(DATA_DIR, file), "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJson(file, data) {
  await writeFile(path.join(DATA_DIR, file), JSON.stringify(data) + "\n");
}

// Season ID derived from the date: the NHL season rolls over in September (e.g. Oct 2026 -> "20262027")
function seasonFromDate(date) {
  const year = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 8 ? year : year - 1;
  return `${startYear}${startYear + 1}`;
}

// Ask the NHL API for the current season (last entry in its season list), falling back to the date
async function getCurrentSeason() {
  try {
    const seasons = await fetchJson("https://api-web.nhle.com/v1/season");
    if (seasons.length > 0) return String(seasons[seasons.length - 1]);
  } catch (e) {
    console.error("Failed to fetch current season from NHL API:", e.message);
  }
  return seasonFromDate(new Date());
}

// Traded players get a comma-separated team list in chronological order ("MIN,VAN"); the last one is the latest team
const lastTeam = (teamAbbrevs) => teamAbbrevs?.split(",").pop()?.trim() || "UNK";

const formatToi = (seconds) =>
  seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "0:00";

// The stats API (since Dec 2026) only answers queries shaped like NHL.com's own: filters in a fixed order with the
// season as a range, a playerId tiebreak in the sort, and at most 100 rows per page.
const STATS_PAGE_SIZE = 100;
const statsUrl = (kind, season, sortProperty, start, report = "summary") =>
  `https://api.nhle.com/stats/rest/en/${kind}/${report}?isAggregate=false&isGame=false` +
  `&sort=${encodeURIComponent(JSON.stringify([{ property: sortProperty, direction: "DESC" }, { property: "playerId", direction: "ASC" }]))}` +
  `&start=${start}&limit=${STATS_PAGE_SIZE}` +
  `&cayenneExp=${encodeURIComponent(`gameTypeId=${REGULAR_SEASON} and nationalityCode="SWE" and seasonId<=${season} and seasonId>=${season}`)}`;

// Every row of a stats report, a page at a time
async function fetchStats(kind, season, sortProperty, report) {
  const rows = [];
  for (let start = 0; ; start += STATS_PAGE_SIZE) {
    const { data = [], total = 0 } = await fetchJson(statsUrl(kind, season, sortProperty, start, report));
    rows.push(...data);
    if (data.length < STATS_PAGE_SIZE || rows.length >= total) return rows;
  }
}

// Where a player was born, from the landing endpoint. Region (state/province) is mostly given for North America only.
const birthplace = (player) => ({
  birth_city: player.birthCity?.default || null,
  birth_region: player.birthStateProvince?.default || null,
  birth_country: player.birthCountry || null,
});

// Jersey number, current team and birthplace from the player landing endpoint (the stats API has none of them)
async function fetchPlayerDetails(playerIds) {
  const details = new Map();
  for (const id of playerIds) {
    try {
      const player = await fetchJson(`https://api-web.nhle.com/v1/player/${id}/landing`);
      details.set(String(id), {
        sweaterNumber: player.sweaterNumber || 0,
        currentTeam: player.currentTeamAbbrev,
        last5Games: player.last5Games || [],
        birthplace: birthplace(player),
      });
    } catch (e) {
      console.error(`Failed to fetch details for player ${id}:`, e.message);
    }
    await sleep(100); // stay under the NHL API rate limit
  }
  return details;
}

// Streaks and big games from a player's regular season game log (newest game first). Streaks count
// games the player played in, so games he missed don't break them. Returns null if the log can't be fetched.
async function fetchGameLogRecords(id, season, isGoalie) {
  let log;
  try {
    log = (await fetchJson(`https://api-web.nhle.com/v1/player/${id}/game-log/${season}/${REGULAR_SEASON}`)).gameLog || [];
  } catch (e) {
    console.error(`Failed to fetch game log for player ${id}:`, e.message);
    return null;
  } finally {
    await sleep(100); // stay under the NHL API rate limit
  }

  // Current streak (counting back from the latest game) and longest streak of games that pass the test
  const streaks = (games, test) => {
    let current = 0;
    while (current < games.length && test(games[current])) current++;
    let longest = 0;
    let run = 0;
    for (const game of games) {
      run = test(game) ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    return { current, longest };
  };

  if (isGoalie) {
    // Win streaks count decisions only: a relief appearance without a decision doesn't end one
    const wins = streaks(log.filter((game) => game.decision), (game) => game.decision === "W");
    return { win_streak: wins.current, longest_win_streak: wins.longest, shutout_games: shutoutGames(log) };
  }
  const points = streaks(log, (game) => game.points > 0);
  const goals = streaks(log, (game) => game.goals > 0);
  return {
    point_streak: points.current,
    longest_point_streak: points.longest,
    goal_streak: goals.current,
    longest_goal_streak: goals.longest,
    three_point_games: log.filter((game) => game.points >= 3).length,
    hat_tricks: log.filter((game) => game.goals >= 3).length,
  };
}

// The goalie's shutouts from their game log (newest first), for the list on the player page
const shutoutGames = (log) =>
  log
    .filter((game) => game.shutouts > 0)
    .map((game) => ({
      game_id: String(game.gameId),
      date: game.gameDate,
      opponent: game.opponentAbbrev,
      home: game.homeRoadFlag === "H",
      saves: game.shotsAgainst || 0,
    }));

// Points in a row from the landing endpoint's last 5 games, for when the game log can't be fetched
const lastGamesPointStreak = (last5Games, season) => {
  let streak = 0;
  for (const game of last5Games) {
    const thisSeason = game.gameTypeId === REGULAR_SEASON && String(game.gameId).startsWith(season.slice(0, 4));
    if (!thisSeason || !(game.points > 0)) break;
    streak++;
  }
  return streak;
};

// ---------- season stats ----------

async function syncSeasonStats(season, isCurrentSeason) {
  console.log(`Fetching Swedish skater and goalie stats for ${season}...`);
  const skaters = await fetchStats("skater", season, "points");
  const goalies = await fetchStats("goalie", season, "wins");
  // Hits and blocked shots are in the "realtime" report instead of the summary
  const realtime = new Map(
    (await fetchStats("skater", season, "hits", "realtime")).map((p) => [String(p.playerId), p]),
  );
  console.log(`Found ${skaters.length} skaters and ${goalies.length} goalies`);

  const details = await fetchPlayerDetails([...skaters, ...goalies].map((p) => p.playerId));
  // Only the current season should take players' team from their present roster
  const teamFor = (p) => (isCurrentSeason && details.get(String(p.playerId))?.currentTeam) || lastTeam(p.teamAbbrevs);
  const jerseyFor = (p) => details.get(String(p.playerId))?.sweaterNumber || 0;
  const birthplaceFor = (p) => details.get(String(p.playerId))?.birthplace || {};
  const updatedAt = new Date().toISOString();

  // Streaks and big games for the Season Records page, from every player's game log
  console.log("Fetching game logs...");
  const records = new Map();
  for (const p of skaters) records.set(String(p.playerId), await fetchGameLogRecords(p.playerId, season, false));
  for (const g of goalies) records.set(String(g.playerId), await fetchGameLogRecords(g.playerId, season, true));
  const recordsFor = (p) => records.get(String(p.playerId)) || {};
  // Current streaks only make sense for the season being played
  const currentStreak = (p, key, fallback = 0) => (isCurrentSeason ? recordsFor(p)[key] ?? fallback : 0);

  const players = skaters.map((p) => {
    const team = teamFor(p);
    return {
      id: String(p.playerId),
      name: p.skaterFullName,
      team: TEAM_NAMES[team] || team,
      team_abbr: team,
      position: p.positionCode || "F",
      jersey_number: jerseyFor(p),
      ...birthplaceFor(p),
      games: p.gamesPlayed || 0,
      goals: p.goals || 0,
      assists: p.assists || 0,
      points: p.points || 0,
      penalty_minutes: p.penaltyMinutes || 0,
      plus_minus: p.plusMinus || 0,
      time_on_ice: formatToi(p.timeOnIcePerGame),
      power_play_goals: p.ppGoals || 0,
      power_play_points: p.ppPoints || 0,
      game_winning_goals: p.gameWinningGoals || 0,
      shots: p.shots || 0,
      shooting_pct: p.shootingPct ? Number((p.shootingPct * 100).toFixed(1)) : 0,
      hits: realtime.get(String(p.playerId))?.hits || 0,
      blocked_shots: realtime.get(String(p.playerId))?.blockedShots || 0,
      point_streak: currentStreak(p, "point_streak", lastGamesPointStreak(details.get(String(p.playerId))?.last5Games || [], season)),
      longest_point_streak: recordsFor(p).longest_point_streak || 0,
      goal_streak: currentStreak(p, "goal_streak"),
      longest_goal_streak: recordsFor(p).longest_goal_streak || 0,
      three_point_games: recordsFor(p).three_point_games || 0,
      hat_tricks: recordsFor(p).hat_tricks || 0,
      season,
      updated_at: updatedAt,
    };
  });

  const goalieRows = goalies.map((g) => {
    const team = teamFor(g);
    return {
      id: String(g.playerId),
      name: g.goalieFullName,
      team: TEAM_NAMES[team] || team,
      team_abbr: team,
      jersey_number: jerseyFor(g),
      ...birthplaceFor(g),
      games: g.gamesPlayed || 0,
      games_started: g.gamesStarted || 0,
      wins: g.wins || 0,
      losses: g.losses || 0,
      overtime_losses: g.otLosses || 0,
      save_percentage: g.savePct || 0,
      goals_against_average: g.goalsAgainstAverage || 0,
      shutouts: g.shutouts || 0,
      saves: g.saves || 0,
      shots_against: g.shotsAgainst || 0,
      time_on_ice: g.timeOnIce ? `${Math.floor(g.timeOnIce / 60)}:00` : "0:00",
      win_streak: currentStreak(g, "win_streak"),
      longest_win_streak: recordsFor(g).longest_win_streak || 0,
      shutout_games: recordsFor(g).shutout_games || [],
      season,
      updated_at: updatedAt,
    };
  });

  players.sort((a, b) => b.points - a.points);
  goalieRows.sort((a, b) => b.wins - a.wins);
  await writeJson(`players-${season}.json`, players);
  await writeJson(`goalies-${season}.json`, goalieRows);
  return { players, goalies: goalieRows };
}

// ---------- YouTube ----------

function parseDuration(isoDuration) {
  const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

// NHL videos are titled like "Rangers vs Penguins | NHL Highlights | January 20, 2026"
function extractDateFromTitle(title) {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const match = title.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{1,2}),?\s+(\d{4})\b/i,
  );
  if (!match) return null;
  const month = months.indexOf(match[1].slice(0, 3).toLowerCase());
  const day = Number(match[2]);
  const year = Number(match[3]);
  return month >= 0 && day >= 1 && day <= 31 && year >= 2020 ? new Date(year, month, day) : null;
}

// Quota exhausted or key rejected (both HTTP 403): stop calling YouTube for the rest of the run
class YouTubeUnavailableError extends Error {}

async function youtubeGet(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    const message = `YouTube API ${response.status} ${reason || ""}: ${data.error?.message || "unknown error"}`;
    if (reason === "quotaExceeded" || response.status === 403) throw new YouTubeUnavailableError(message);
    throw new Error(message);
  }
  return data;
}

async function fetchDurations(videoIds) {
  const durations = new Map();
  for (let i = 0; i < videoIds.length; i += 50) {
    try {
      const videos = await youtubeGet(
        `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${videoIds.slice(i, i + 50).join(",")}&key=${youtubeApiKey}`,
      );
      for (const video of videos.items || []) durations.set(video.id, parseDuration(video.contentDetails?.duration || ""));
    } catch (e) {
      if (e instanceof YouTubeUnavailableError) throw e;
      console.log("Duration lookup failed, continuing without duration filtering");
    }
  }
  return durations;
}

// STRICT MATCHING: NHL channel only, both teams in title, date in title must match the game.
// videos: [{ videoId, title, channelId }]. Returns null when nothing matches (no video beats a wrong video).
function pickHighlightVideo(videos, durations, homeAbbr, awayAbbr, gameDate) {
  const shortName = (abbr) => (TEAM_NAMES[abbr] || abbr).split(" ").pop().toLowerCase();
  const homeShort = shortName(homeAbbr);
  const awayShort = shortName(awayAbbr);
  const gameTime = new Date(gameDate).getTime();

  const candidates = [];
  for (const video of videos) {
    const lowerTitle = video.title.toLowerCase();
    const duration = durations.get(video.videoId) || 0;
    const videoDate = extractDateFromTitle(video.title);

    if (video.channelId !== NHL_CHANNEL_ID) continue;
    if (!lowerTitle.includes(homeShort) || !lowerTitle.includes(awayShort)) continue;
    if (!videoDate || Math.abs(videoDate.getTime() - gameTime) > 36 * 60 * 60 * 1000) continue;
    if (duration > 0 && duration < MIN_HIGHLIGHT_DURATION_SECONDS) continue;
    if (EXCLUDE_TITLE_PATTERNS.test(lowerTitle)) continue;

    let score = 100;
    if (PREFER_TITLE_PATTERNS.test(lowerTitle)) score += 50;
    if (duration > 0) score += Math.min(30, Math.floor(duration / 20));
    candidates.push({ videoId: video.videoId, score, title: video.title });
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length > 0) console.log(`  Selected video ${candidates[0].videoId}: "${candidates[0].title}"`);
  return candidates[0]?.videoId ?? null;
}

// The NHL channel's latest uploads, read from its uploads playlist. Costs 1 quota unit per page
// (a search costs 100), so every sync can check all recent games at once.
async function fetchRecentNHLUploads() {
  const uploadsPlaylistId = `UU${NHL_CHANNEL_ID.slice(2)}`;
  const videos = [];
  let pageToken = "";
  for (let page = 0; page < UPLOAD_PAGES_PER_SYNC; page++) {
    const data = await youtubeGet(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${uploadsPlaylistId}` +
        `&maxResults=50&key=${youtubeApiKey}${pageToken ? `&pageToken=${pageToken}` : ""}`,
    );
    for (const item of data.items || []) {
      const videoId = item.snippet?.resourceId?.videoId;
      if (!videoId) continue;
      videos.push({
        videoId,
        title: item.snippet.title || "",
        channelId: item.snippet.videoOwnerChannelId || item.snippet.channelId,
      });
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  // Only highlight-looking titles need a duration check
  const durations = await fetchDurations(videos.filter((v) => extractDateFromTitle(v.title)).map((v) => v.videoId));
  console.log(`Loaded ${videos.length} recent NHL uploads`);
  return { videos, durations };
}

// Fallback when a game's video is not among the latest uploads
async function searchHighlightVideo(homeAbbr, awayAbbr, gameDate) {
  const shortName = (abbr) => (TEAM_NAMES[abbr] || abbr).split(" ").pop();
  const query = `${shortName(awayAbbr)} vs ${shortName(homeAbbr)} NHL Highlights`;
  const search = await youtubeGet(
    `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}` +
      `&type=video&channelId=${NHL_CHANNEL_ID}&maxResults=15&order=date&key=${youtubeApiKey}`,
  );
  const videos = (search.items || [])
    .filter((item) => item.id?.videoId)
    .map((item) => ({ videoId: item.id.videoId, title: item.snippet?.title || "", channelId: item.snippet?.channelId }));
  if (videos.length === 0) return null;
  const durations = await fetchDurations(videos.map((v) => v.videoId));
  return pickHighlightVideo(videos, durations, homeAbbr, awayAbbr, gameDate);
}

async function syncNHLSverigeVideos() {
  const data = await youtubeGet(
    `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${NHL_SVERIGE_PLAYLIST_ID}&maxResults=10&key=${youtubeApiKey}`,
  );
  const videos = (data.items || []).map((item) => ({
    id: item.snippet.resourceId.videoId,
    title: item.snippet.title,
    thumbnail:
      item.snippet.thumbnails?.high?.url || item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || "",
    publishedAt: item.snippet.publishedAt,
  }));
  await writeJson("videos.json", videos);
  console.log(`Saved ${videos.length} NHL Sverige videos`);
}

// ---------- games ----------

// A player's NHL goals per season and game type, from the landing endpoint's season list, cached for the run
const nhlGoalsBySeason = new Map();
async function fetchNhlGoalsBySeason(playerId) {
  if (!nhlGoalsBySeason.has(playerId)) {
    const player = await fetchJson(`https://api-web.nhle.com/v1/player/${playerId}/landing`);
    await sleep(100); // stay under the NHL API rate limit
    nhlGoalsBySeason.set(
      playerId,
      (player.seasonTotals || [])
        .filter((s) => s.leagueAbbrev === "NHL")
        .map((s) => ({ season: String(s.season), gameType: s.gameTypeId, goals: s.goals || 0 })),
    );
  }
  return nhlGoalsBySeason.get(playerId);
}

// Is this goal the player's first in the NHL? goalsToDate counts his goals this season (regular season or
// playoffs, matching the game), so it's his first if that is 1 and he has no NHL goals from anything before.
// Preseason goals don't count. Returns false if the player's history can't be fetched.
async function isFirstNhlGoal(goal, season, gameType) {
  if (goal.goalsToDate !== 1 || (gameType !== 2 && gameType !== 3)) return false;
  try {
    const seasons = await fetchNhlGoalsBySeason(String(goal.playerId));
    const earlier = seasons.filter((s) => !(s.season === season && s.gameType === gameType));
    // Playoff goals in earlier seasons count, but this season's playoffs come after its regular season
    return earlier.every((s) => s.goals === 0 || (gameType === 2 && s.season === season && s.gameType === 3));
  } catch (e) {
    console.error(`Failed to check first NHL goal for player ${goal.playerId}:`, e.message);
    return false;
  }
}

// Scoring plays and goalie performances by Swedes in a finished game
async function fetchSwedishGameStats(game, swedishPlayers, swedishGoalies) {
  const points = [];
  const goalies = [];
  // Goals + assists by everyone vs. by Swedes, for the impact meter.
  // Shootout goals count on the scoreboard but are not points, so they are left out.
  const impact = { goals: 0, assists: 0, total: 0 };

  const landing = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${game.id}/landing`);
  for (const period of landing.summary?.scoring || []) {
    const periodNumber = period.periodDescriptor?.number || 0;
    const isShootout = period.periodDescriptor?.periodType === "SO";
    for (const goal of period.goals || []) {
      if (!isShootout) {
        impact.total += 1 + (goal.assists || []).length;
        if (swedishPlayers.has(String(goal.playerId))) impact.goals++;
        impact.assists += (goal.assists || []).filter((a) => swedishPlayers.has(String(a.playerId))).length;
      }
      const scorer = swedishPlayers.get(String(goal.playerId));
      if (scorer) {
        const firstNhlGoal = !isShootout && (await isFirstNhlGoal(goal, String(landing.season), landing.gameType));
        points.push({
          playerId: String(goal.playerId),
          playerName: scorer.name,
          playerTeamAbbr: scorer.teamAbbr,
          type: "goal",
          period: periodNumber,
          time: goal.timeInPeriod || "",
          description: `${scorer.name} - Goal`,
          // Marks the scorer's first ever NHL goal, for the celebration card on the home page
          ...(firstNhlGoal && { firstNhlGoal: true }),
        });
      }
      for (const assist of goal.assists || []) {
        const assister = swedishPlayers.get(String(assist.playerId));
        if (assister) {
          points.push({
            playerId: String(assist.playerId),
            playerName: assister.name,
            playerTeamAbbr: assister.teamAbbr,
            type: "assist",
            period: periodNumber,
            time: goal.timeInPeriod || "",
            description: `${assister.name} - Assist`,
          });
        }
      }
    }
  }

  // The boxscore has per-player stats for everyone who dressed (the landing endpoint does not)
  const boxscore = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${game.id}/boxscore`);
  const skaters = [];
  // Everyone in the game's lineup, so the Swedes who weren't in it can be listed
  const dressed = new Set();
  for (const [side, teamAbbr] of [
    ["homeTeam", game.homeTeam?.abbrev],
    ["awayTeam", game.awayTeam?.abbrev],
  ]) {
    const stats = boxscore.playerByGameStats?.[side] || {};
    for (const skater of [...(stats.forwards || []), ...(stats.defense || [])]) {
      dressed.add(String(skater.playerId));
      const info = swedishPlayers.get(String(skater.playerId));
      if (!info) continue;
      skaters.push({
        playerId: String(skater.playerId),
        playerName: info.name,
        // The team he played for in this game (his current team may differ after a trade)
        teamAbbr,
        sweaterNumber: skater.sweaterNumber || 0,
        position: skater.position || "F",
        goals: skater.goals || 0,
        assists: skater.assists || 0,
        points: skater.points || 0,
        plusMinus: skater.plusMinus || 0,
        penaltyMinutes: skater.pim || 0,
        shots: skater.sog || 0,
        powerPlayGoals: skater.powerPlayGoals || 0,
        hits: skater.hits || 0,
        blockedShots: skater.blockedShots || 0,
        giveaways: skater.giveaways || 0,
        takeaways: skater.takeaways || 0,
        // 0 both when he took no faceoffs and when he lost them all; the page shows it for centers only
        faceoffPct: skater.faceoffWinningPctg || 0,
        timeOnIce: skater.toi || "0:00",
        shifts: skater.shifts || 0,
      });
    }
    for (const goalie of stats.goalies || []) {
      dressed.add(String(goalie.playerId));
      const info = swedishGoalies.get(String(goalie.playerId));
      if (!info) continue;
      const saves = goalie.saves || 0;
      const shotsAgainst = goalie.shotsAgainst || 0;
      goalies.push({
        goalieId: String(goalie.playerId),
        goalieName: info.name,
        team: teamAbbr,
        teamAbbr: info.teamAbbr,
        saves,
        shotsAgainst,
        savePercentage: shotsAgainst > 0 ? saves / shotsAgainst : 0,
        result: goalie.decision === "W" ? "W" : goalie.decision === "L" ? "L" : "OT",
        // W, L, O (overtime/shootout loss) or null for no decision; result above predates this
        decision: goalie.decision || null,
        goalsAgainst: goalie.goalsAgainst || 0,
        timeOnIce: goalie.toi || "0:00",
        starter: Boolean(goalie.starter),
        sweaterNumber: goalie.sweaterNumber || 0,
      });
    }
  }
  const shots = { home: boxscore.homeTeam?.sog ?? null, away: boxscore.awayTeam?.sog ?? null };

  // Stat lines for the fantasy game, from the same two responses
  const fantasy = {
    gameType: boxscore.gameType,
    season: String(boxscore.season),
    gameStart: boxscore.startTimeUTC,
    lines: fantasyLines(landing, boxscore, new Set([...swedishPlayers.keys(), ...swedishGoalies.keys()])),
  };

  return { points, goalies, impact, skaters, shots, dressed, fantasy };
}

// Team rosters from the NHL API, fetched once per run. They're the roster at sync time, which is
// why a game's missing Swedes are only worked out once, soon after it ends.
const rosterCache = new Map();
function fetchRoster(teamAbbr) {
  if (!rosterCache.has(teamAbbr)) {
    rosterCache.set(
      teamAbbr,
      fetchJson(`https://api-web.nhle.com/v1/roster/${teamAbbr}/current`)
        .then((roster) => [...(roster.forwards || []), ...(roster.defensemen || []), ...(roster.goalies || [])])
        .catch((e) => {
          console.error(`Failed to fetch roster for ${teamAbbr}:`, e.message);
          return null;
        }),
    );
  }
  return rosterCache.get(teamAbbr);
}

// Swedes on either team who weren't in the game's lineup. "scratched" when the NHL lists them as
// a scratch for the game, otherwise "out" (injured, ill, away from the team: the API has no reason).
// swedes: Map of player ID -> { name, position, sweaterNumber } for this season's Swedish players.
// Returns null if a roster couldn't be fetched, so the next sync tries again.
async function fetchSwedishAbsences(game, dressed, swedes) {
  const rightRail = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${game.id}/right-rail`);
  const absent = [];
  for (const [side, teamAbbr] of [
    ["homeTeam", game.homeTeam?.abbrev],
    ["awayTeam", game.awayTeam?.abbrev],
  ]) {
    const roster = await fetchRoster(teamAbbr);
    if (!roster) return null;
    const scratches = rightRail.gameInfo?.[side]?.scratches || [];
    const scratchedIds = new Set(scratches.map((p) => String(p.id)));
    const fullName = (p) => `${p.firstName?.default || ""} ${p.lastName?.default || ""}`.trim();
    const seen = new Set();
    const add = (id, details, reason) => {
      if (dressed.has(id) || seen.has(id)) return;
      seen.add(id);
      absent.push({ playerId: id, teamAbbr, reason, ...details });
    };

    // Swedish by the stats API's nationality, or born in Sweden for players without a game this season
    for (const p of roster) {
      const id = String(p.id);
      const known = swedes.get(id);
      if (!known && p.birthCountry !== "SWE") continue;
      add(
        id,
        {
          playerName: known?.name || fullName(p),
          position: p.positionCode || known?.position || "F",
          sweaterNumber: p.sweaterNumber || known?.sweaterNumber || 0,
        },
        scratchedIds.has(id) ? "scratched" : "out",
      );
    }
    // Scratched Swedes who have since left the roster
    for (const p of scratches) {
      const known = swedes.get(String(p.id));
      if (known) add(String(p.id), { playerName: known.name, position: known.position, sweaterNumber: known.sweaterNumber }, "scratched");
    }
  }
  return absent;
}

async function syncGames({ players, goalies }) {
  console.log("Fetching recent games...");
  const now = new Date();
  // The schedule endpoint returns 7 days from the given date, so start 6 days back to include today
  const startDate = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const schedule = await fetchJson(`https://api-web.nhle.com/v1/schedule/${startDate}`);
  const scheduledGames = (schedule.gameWeek || []).flatMap((day) => day.games || []);

  const swedishPlayers = new Map(players.map((p) => [p.id, { name: p.name, teamAbbr: p.team_abbr }]));
  const swedishGoalies = new Map(goalies.map((g) => [g.id, { name: g.name, teamAbbr: g.team_abbr }]));
  // Everyone, for the list of Swedes who weren't in a game's lineup
  const swedes = new Map([
    ...players.map((p) => [p.id, { name: p.name, position: p.position, sweaterNumber: p.jersey_number }]),
    ...goalies.map((g) => [g.id, { name: g.name, position: "G", sweaterNumber: g.jersey_number }]),
  ]);

  const existing = new Map((await readJson("games.json", [])).map((g) => [g.id, g]));
  console.log(`Loaded ${existing.size} existing games`);

  const fortyEightHoursAgo = now.getTime() - 48 * 60 * 60 * 1000;
  const fourHoursAgo = now.getTime() - 4 * 60 * 60 * 1000;
  const sixHoursAgo = now.getTime() - 6 * 60 * 60 * 1000;
  let youtubeSearches = 0;
  let youtubeUnavailable = !youtubeApiKey;
  // Fantasy stat lines of the regular season games read this run, for syncFantasy
  const fantasyGames = new Map();

  let recentUploads = { videos: [], durations: new Map() };
  if (!youtubeUnavailable) {
    try {
      recentUploads = await fetchRecentNHLUploads();
    } catch (e) {
      console.error("Failed to load recent NHL uploads:", e.message);
      if (e instanceof YouTubeUnavailableError) youtubeUnavailable = true;
    }
  }

  // Newest games first so the YouTube search budget goes to the most recent ones
  scheduledGames.sort((a, b) => new Date(b.startTimeUTC) - new Date(a.startTimeUTC));

  for (const game of scheduledGames) {
    const id = String(game.id);
    const previous = existing.get(id);
    const isFinal = game.gameState === "OFF" || game.gameState === "FINAL";

    let swedishPoints = previous?.swedish_points || [];
    let swedishGoaliePerformances = previous?.swedish_goalies || [];
    let swedishSkaters = previous?.swedish_skaters || null;
    let swedishAbsent = previous?.swedish_absent || null;
    let impact = previous?.impact || null;
    let shots = { home: previous?.home_sog ?? null, away: previous?.away_sog ?? null };
    if (isFinal) {
      try {
        const stats = await fetchSwedishGameStats(game, swedishPlayers, swedishGoalies);
        ({ points: swedishPoints, goalies: swedishGoaliePerformances, skaters: swedishSkaters, impact, shots } = stats);
        if (stats.fantasy.gameType === REGULAR_SEASON) fantasyGames.set(id, stats.fantasy);
        // Worked out once: rosters change after the game (trades, call-ups), the lineup doesn't
        if (!swedishAbsent) swedishAbsent = await fetchSwedishAbsences(game, stats.dressed, swedes);
      } catch (e) {
        console.error(`Failed to fetch stats for game ${id}:`, e.message);
      }
    }

    let highlightVideoId = previous?.highlight_video_id || null;
    let highlightCheckedAt = previous?.highlight_checked_at || null;
    const gameTime = new Date(game.startTimeUTC).getTime();
    const checkedRecently = highlightCheckedAt && new Date(highlightCheckedAt).getTime() > fourHoursAgo;
    if (isFinal && !highlightVideoId && gameTime > fortyEightHoursAgo) {
      highlightVideoId = pickHighlightVideo(
        recentUploads.videos,
        recentUploads.durations,
        game.homeTeam?.abbrev,
        game.awayTeam?.abbrev,
        game.startTimeUTC,
      );
    }
    if (
      isFinal &&
      !highlightVideoId &&
      gameTime > fortyEightHoursAgo &&
      gameTime < sixHoursAgo &&
      !checkedRecently &&
      !youtubeUnavailable &&
      youtubeSearches < MAX_YOUTUBE_SEARCHES_PER_SYNC
    ) {
      console.log(`Searching YouTube for game ${id} (${youtubeSearches + 1}/${MAX_YOUTUBE_SEARCHES_PER_SYNC})`);
      youtubeSearches++;
      try {
        highlightVideoId = await searchHighlightVideo(game.homeTeam?.abbrev, game.awayTeam?.abbrev, game.startTimeUTC);
        highlightCheckedAt = now.toISOString();
      } catch (e) {
        if (e instanceof YouTubeUnavailableError) {
          console.error(`${e.message} (skipping remaining searches)`);
          youtubeUnavailable = true;
        } else {
          console.error(`YouTube search failed for game ${id}:`, e.message);
        }
      }
    }

    const teamName = (team) =>
      team?.placeName?.default && team?.commonName?.default ? `${team.placeName.default} ${team.commonName.default}` : "Unknown";

    existing.set(id, {
      id,
      game_date: game.startTimeUTC,
      home_team: teamName(game.homeTeam),
      home_team_abbr: game.homeTeam?.abbrev || "UNK",
      away_team: teamName(game.awayTeam),
      away_team_abbr: game.awayTeam?.abbrev || "UNK",
      home_score: game.homeTeam?.score || 0,
      away_score: game.awayTeam?.score || 0,
      status: isFinal ? "final" : game.gameState === "LIVE" || game.gameState === "CRIT" ? "live" : "scheduled",
      swedish_points: swedishPoints,
      swedish_goalies: swedishGoaliePerformances,
      // Box score lines of every Swede who played, and the Swedes who weren't in the lineup (game page)
      swedish_skaters: swedishSkaters,
      swedish_absent: swedishAbsent,
      home_sog: shots.home,
      away_sog: shots.away,
      impact,
      highlight_video_id: highlightVideoId && /^[a-zA-Z0-9_-]{11}$/.test(highlightVideoId) ? highlightVideoId : null,
      highlight_checked_at: highlightCheckedAt,
      period: game.periodDescriptor?.number ? `P${game.periodDescriptor.number}` : null,
      time_remaining: game.clock?.timeRemaining || null,
    });
  }

  const cutoff = now.getTime() - GAME_HISTORY_DAYS * 24 * 60 * 60 * 1000;

  // One-time backfill: finished games older than this week's schedule, saved before impact or the
  // game page's box score lines were tracked. Their missing Swedes come from today's rosters.
  for (const row of existing.values()) {
    const complete = row.impact && row.swedish_skaters && row.swedish_absent;
    if (row.status !== "final" || complete || new Date(row.game_date).getTime() < cutoff) continue;
    try {
      const game = { id: row.id, homeTeam: { abbrev: row.home_team_abbr }, awayTeam: { abbrev: row.away_team_abbr } };
      // Swedes saved on the game also count (e.g. preseason scorers not yet in this season's stats)
      const players = new Map(swedishPlayers);
      for (const point of row.swedish_points || []) players.set(point.playerId, { name: point.playerName });
      const stats = await fetchSwedishGameStats(game, players, swedishGoalies);
      row.impact = stats.impact;
      row.swedish_skaters = stats.skaters;
      row.swedish_goalies = stats.goalies;
      row.home_sog = stats.shots.home;
      row.away_sog = stats.shots.away;
      row.swedish_absent ||= await fetchSwedishAbsences(game, stats.dressed, swedes);
      if (stats.fantasy.gameType === REGULAR_SEASON) fantasyGames.set(row.id, stats.fantasy);
    } catch (e) {
      console.error(`Failed to backfill stats for game ${row.id}:`, e.message);
    }
    await sleep(100); // stay under the NHL API rate limit
  }

  const games = [...existing.values()]
    .filter((g) => new Date(g.game_date).getTime() >= cutoff)
    .sort((a, b) => new Date(b.game_date) - new Date(a.game_date));
  await writeJson("games.json", games);
  console.log(`Saved ${games.length} games (${scheduledGames.length} from this week's schedule)`);
  return fantasyGames;
}

// ---------- Impact records ----------

// Games with the highest Swedish share of the points, for the Season Records page. impact-<season>.json
// keeps the top games plus the ID of every finished game already looked at, so each sync only fetches
// games it hasn't seen (and fills any gaps, e.g. after a missed sync) instead of the whole season.
const IMPACT_GAMES_TO_KEEP = 25;
// Fewer Swedish points than this don't count, or 1-0 games where a Swede scored would top the list
const MIN_IMPACT_POINTS = 3;

// Highest share first; with the same share, more Swedish points first (3 of 3 beats 1 of 1)
const byImpact = (a, b) =>
  (b.goals + b.assists) / b.total - (a.goals + a.assists) / a.total || b.goals + b.assists - (a.goals + a.assists);

async function syncImpactRecords(season, swedishPlayers, { maxFetches = Infinity } = {}) {
  const file = `impact-${season}.json`;
  const saved = await readJson(file, { checked: [], games: [] });
  const checked = new Set(saved.checked);
  const games = new Map(saved.games.map((g) => [g.id, g]));

  // Finished regular-season games from our own season schedule (the stats API's game list stopped working in Dec 2026)
  let schedule = await readJson(`schedule-${season}.json`, null);
  if (!schedule) {
    await syncSeasonSchedule(season);
    schedule = await readJson(`schedule-${season}.json`, { games: [] });
  }
  const isRegularSeason = (id) => id.slice(4, 6) === String(REGULAR_SEASON).padStart(2, "0");
  const finished = schedule.games.filter((g) => g.status === "final" && isRegularSeason(g.id)).map((g) => g.id);
  const recent = new Map((await readJson("games.json", [])).map((g) => [g.id, g]));

  const add = (row) => {
    if (row.goals + row.assists >= MIN_IMPACT_POINTS) games.set(row.id, row);
  };

  let fetches = 0;
  for (const id of finished) {
    if (checked.has(id)) continue;
    // Recent games already have their impact in games.json
    const known = recent.get(id);
    if (known?.status === "final" && known.impact) {
      add({
        id,
        game_date: known.game_date,
        home_team_abbr: known.home_team_abbr,
        away_team_abbr: known.away_team_abbr,
        home_score: known.home_score,
        away_score: known.away_score,
        period: known.period,
        ...known.impact,
      });
      checked.add(id);
      continue;
    }
    if (fetches >= maxFetches) continue;
    fetches++;
    try {
      const landing = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${id}/landing`);
      const impact = { goals: 0, assists: 0, total: 0 };
      for (const period of landing.summary?.scoring || []) {
        if (period.periodDescriptor?.periodType === "SO") continue; // shootout goals aren't points
        for (const goal of period.goals || []) {
          impact.total += 1 + (goal.assists || []).length;
          if (swedishPlayers.has(String(goal.playerId))) impact.goals++;
          impact.assists += (goal.assists || []).filter((a) => swedishPlayers.has(String(a.playerId))).length;
        }
      }
      add({
        id,
        game_date: landing.startTimeUTC,
        home_team_abbr: landing.homeTeam?.abbrev || "UNK",
        away_team_abbr: landing.awayTeam?.abbrev || "UNK",
        home_score: landing.homeTeam?.score || 0,
        away_score: landing.awayTeam?.score || 0,
        period: landing.periodDescriptor?.number ? `P${landing.periodDescriptor.number}` : null,
        ...impact,
      });
      checked.add(id);
    } catch (e) {
      console.error(`Failed to fetch impact for game ${id}:`, e.message);
    }
    await sleep(100);
  }

  const top = [...games.values()].sort(byImpact).slice(0, IMPACT_GAMES_TO_KEEP);
  await writeJson(file, { checked: [...checked].sort(), games: top });
  const missing = finished.filter((id) => !checked.has(id)).length;
  console.log(`Impact records: ${fetches} games fetched, ${missing} finished games still to check`);
}

// ---------- season schedule ----------

// Every regular season and playoff game of the season, for the season series list on the game page.
// One small file for the whole league: { updatedAt, games: [{ id, date, away, home, awayScore, homeScore, status, ot }] }.
// Each team's schedule is one API call, so all 32 are refreshed once a day; in between, only the
// teams with a game that has started but isn't marked final yet are fetched again.
const SCHEDULE_REFRESH_MS = 24 * 60 * 60 * 1000;

const scheduleStatus = (state) =>
  state === "OFF" || state === "FINAL" ? "final" : state === "LIVE" || state === "CRIT" ? "live" : "scheduled";

const compactScheduleGame = (game) => {
  const status = scheduleStatus(game.gameState);
  const lastPeriod = game.gameOutcome?.lastPeriodType || game.periodDescriptor?.periodType;
  return {
    id: String(game.id),
    date: game.startTimeUTC,
    away: game.awayTeam.abbrev,
    home: game.homeTeam.abbrev,
    awayScore: status === "scheduled" ? null : game.awayTeam.score ?? null,
    homeScore: status === "scheduled" ? null : game.homeTeam.score ?? null,
    status,
    // Postponed or cancelled games keep their slot but say so
    ...(game.gameScheduleState && game.gameScheduleState !== "OK" ? { scheduleState: game.gameScheduleState } : {}),
    ...(status === "final" && (lastPeriod === "OT" || lastPeriod === "SO") ? { ot: lastPeriod } : {}),
  };
};

async function syncSeasonSchedule(season) {
  const file = `schedule-${season}.json`;
  const stored = await readJson(file, null);
  const now = Date.now();
  const fullRefresh = !stored || now - new Date(stored.updatedAt).getTime() > SCHEDULE_REFRESH_MS;

  let teams;
  if (fullRefresh) {
    const standings = await fetchJson("https://api-web.nhle.com/v1/standings/now");
    teams = (standings.standings || []).map((row) => row.teamAbbrev?.default).filter(Boolean);
    // Before the season starts the standings can be empty; fall back to the teams already in the file
    if (teams.length === 0 && stored) teams = [...new Set(stored.games.flatMap((g) => [g.away, g.home]))];
  } else {
    const stale = stored.games.filter((g) => g.status !== "final" && new Date(g.date).getTime() < now);
    teams = [...new Set(stale.map((g) => g.away))];
  }
  if (teams.length === 0) {
    console.log("Season schedule is up to date");
    return;
  }

  const games = new Map((stored?.games || []).map((g) => [g.id, g]));
  for (const team of teams) {
    try {
      const schedule = await fetchJson(`https://api-web.nhle.com/v1/club-schedule-season/${team}/${season}`);
      for (const game of schedule.games || []) {
        if (game.gameType !== REGULAR_SEASON && game.gameType !== PLAYOFFS) continue;
        games.set(String(game.id), compactScheduleGame(game));
      }
    } catch (e) {
      console.error(`Failed to fetch the ${team} schedule:`, e.message);
    }
    await sleep(150);
  }

  const sorted = [...games.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  await writeJson(file, { updatedAt: fullRefresh ? new Date(now).toISOString() : stored.updatedAt, games: sorted });
  console.log(`Season schedule: ${sorted.length} games (${fullRefresh ? "all teams" : `${teams.length} teams`} refreshed)`);
}

// ---------- fantasy ----------

// Writes this season's fantasy stat lines, player pool and rank snapshots (scripts/fantasy.mjs)
async function syncFantasyStats(season, { players, goalies }, recentGames) {
  // Why each Swede missed a recent game: the NHL's scratches, from the game page's lineup lists
  const absences = new Map();
  for (const game of await readJson("games.json", [])) {
    for (const absent of game.swedish_absent || []) absences.set(`${game.id}:${absent.playerId}`, absent.reason);
  }
  await syncFantasy({
    store: supabaseStore(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY),
    season,
    players,
    goalies,
    recentGames,
    schedule: await readJson(`schedule-${season}.json`, { games: [] }),
    absences,
    fetchGame: async (id) => {
      const landing = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${id}/landing`);
      const boxscore = await fetchJson(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`);
      await sleep(100); // stay under the NHL API rate limit
      return { landing, boxscore };
    },
  });
}

// ---------- main ----------

async function updateManifest(currentSeason) {
  const manifest = await readJson("manifest.json", { seasons: [] });
  manifest.currentSeason = currentSeason;
  manifest.lastSyncedAt = new Date().toISOString();
  manifest.seasons = [...new Set([...manifest.seasons, currentSeason])].sort().reverse();
  await writeJson("manifest.json", manifest);
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  const seasonArg = process.argv.indexOf("--season");
  const currentSeason = await getCurrentSeason();

  // One-off: add shutout games to every season's goalie file without touching the other stats
  if (process.argv.includes("--shutouts")) {
    const { seasons } = await readJson("manifest.json", { seasons: [] });
    for (const season of seasons) {
      const file = `goalies-${season}.json`;
      const goalies = await readJson(file, []);
      for (const goalie of goalies) {
        if (goalie.shutouts === 0) {
          goalie.shutout_games = [];
          continue;
        }
        const records = await fetchGameLogRecords(goalie.id, season, true);
        if (records) goalie.shutout_games = records.shutout_games;
      }
      await writeJson(file, goalies);
      console.log(`Added shutout games to ${file}`);
    }
    return;
  }

  // One-off: add birthplaces to every season's player and goalie files without touching the other stats
  if (process.argv.includes("--birthplaces")) {
    const { seasons } = await readJson("manifest.json", { seasons: [] });
    const known = new Map();
    for (const season of seasons) {
      for (const file of [`players-${season}.json`, `goalies-${season}.json`]) {
        const rows = await readJson(file, []);
        for (const row of rows) {
          if (!known.has(row.id)) {
            try {
              known.set(row.id, birthplace(await fetchJson(`https://api-web.nhle.com/v1/player/${row.id}/landing`)));
            } catch (e) {
              console.error(`Failed to fetch birthplace for player ${row.id}:`, e.message);
            }
            await sleep(100); // stay under the NHL API rate limit
          }
          Object.assign(row, known.get(row.id) || {});
        }
        await writeJson(file, rows);
        console.log(`Added birthplaces to ${file}`);
      }
    }
    return;
  }

  // One-off resync of a specific season: stats only
  if (seasonArg !== -1) {
    const season = process.argv[seasonArg + 1];
    if (!/^\d{8}$/.test(season ?? "")) throw new Error("--season expects an ID like 20252026");
    const { players } = await syncSeasonStats(season, season === currentSeason);
    // Every finished game of the season, so a past season gets its full Impact list in one run
    await syncImpactRecords(season, new Map(players.map((p) => [p.id, p])));
    const manifest = await readJson("manifest.json", { seasons: [] });
    manifest.seasons = [...new Set([...manifest.seasons, season])].sort().reverse();
    await writeJson("manifest.json", manifest);
    return;
  }

  console.log(`Syncing current season ${currentSeason}`);
  const stats = await syncSeasonStats(currentSeason, true);
  const fantasyGames = await syncGames(stats);
  try {
    await syncSeasonSchedule(currentSeason);
  } catch (e) {
    console.error("Failed to sync the season schedule:", e.message);
  }

  // Fantasy stats go to Supabase; a failure there never stops the site's own data
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
    try {
      await syncFantasyStats(currentSeason, stats, fantasyGames);
    } catch (e) {
      console.error("Failed to sync fantasy stats:", e.message);
    }
  } else {
    console.log("SUPABASE_URL or SUPABASE_SECRET_KEY not set, skipping fantasy stats");
  }

  // Games from games.json are free; older gaps are filled a few at a time to keep each sync short
  try {
    await syncImpactRecords(currentSeason, new Map(stats.players.map((p) => [p.id, p])), { maxFetches: 40 });
  } catch (e) {
    console.error("Failed to sync impact records:", e.message);
  }

  if (youtubeApiKey) {
    try {
      await syncNHLSverigeVideos();
    } catch (e) {
      console.error("Failed to sync NHL Sverige videos:", e.message);
    }
  } else {
    console.log("YOUTUBE_API_KEY not set, skipping highlight search and NHL Sverige videos");
  }

  await updateManifest(currentSeason);
  console.log("Sync complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
