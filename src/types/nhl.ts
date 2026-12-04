export interface SwedishPlayer {
  id: string;
  name: string;
  team: string;
  teamAbbr: string;
  position: string;
  jerseyNumber: number;
  // Where the player was born (from the NHL); region is a state/province, mostly for North America
  birthCity?: string;
  birthRegion?: string;
  birthCountry?: string;
  games: number;
  goals: number;
  assists: number;
  points: number;
  penaltyMinutes: number;
  plusMinus: number;
  timeOnIce: string;
  powerPlayGoals: number;
  powerPlayPoints: number;
  gameWinningGoals: number;
  shots: number;
  shootingPct: number;
  // Games in a row with a point, up to the latest game (current season only)
  pointStreak?: number;
  hits?: number;
  blockedShots?: number;
  // Season bests from the player's game log (Season Records page); goalStreak is current, like pointStreak
  longestPointStreak?: number;
  goalStreak?: number;
  longestGoalStreak?: number;
  threePointGames?: number;
  hatTricks?: number;
  season?: string;
}

export interface SwedishGoalie {
  id: string;
  name: string;
  team: string;
  teamAbbr: string;
  jerseyNumber: number;
  // Where the player was born (from the NHL); region is a state/province, mostly for North America
  birthCity?: string;
  birthRegion?: string;
  birthCountry?: string;
  games: number;
  gamesStarted: number;
  wins: number;
  losses: number;
  overtimeLosses: number;
  savePercentage: number;
  goalsAgainstAverage: number;
  shutouts: number;
  // Goals and assists this season; almost always 0 for a goalie
  goals?: number;
  assists?: number;
  saves: number;
  shotsAgainst: number;
  timeOnIce: string;
  // Wins in a row in games with a decision: the current run and the season's longest
  winStreak?: number;
  longestWinStreak?: number;
  season?: string;
}

export interface GamePoint {
  playerId: string;
  playerName: string;
  playerTeamAbbr?: string;
  type: 'goal' | 'assist';
  period: number;
  time: string;
  description: string;
  // The scorer's first ever NHL goal (set by the sync)
  firstNhlGoal?: boolean;
}

export interface GoaliePerformance {
  goalieId: string;
  goalieName: string;
  team: string;
  teamAbbr: string;
  saves: number;
  shotsAgainst: number;
  savePercentage: number;
  result: 'W' | 'L' | 'OT';
  // From the box score; missing on games synced before the game page existed
  decision?: 'W' | 'L' | 'O' | null;
  goalsAgainst?: number;
  timeOnIce?: string;
  starter?: boolean;
  sweaterNumber?: number;
}

// A Swedish skater's box score line in one game (game page)
export interface SkaterGameStats {
  playerId: string;
  playerName: string;
  // The team he played for in this game
  teamAbbr: string;
  sweaterNumber: number;
  position: string;
  goals: number;
  assists: number;
  points: number;
  plusMinus: number;
  penaltyMinutes: number;
  shots: number;
  powerPlayGoals: number;
  hits: number;
  blockedShots: number;
  giveaways: number;
  takeaways: number;
  // 0-1; also 0 when he took no faceoffs
  faceoffPct: number;
  timeOnIce: string;
  shifts: number;
}

// A Swede on one of the teams who wasn't in the game's lineup
export interface AbsentPlayer {
  playerId: string;
  playerName: string;
  teamAbbr: string;
  position: string;
  sweaterNumber: number;
  // scratched: listed as a scratch by the NHL; out: not in the lineup for another reason (injury etc.)
  reason: 'scratched' | 'out';
}

export interface Game {
  id: string;
  date: string;
  homeTeam: string;
  homeTeamAbbr: string;
  awayTeam: string;
  awayTeamAbbr: string;
  homeScore: number;
  awayScore: number;
  status: 'final' | 'live' | 'scheduled';
  swedishPoints: GamePoint[];
  swedishGoalies: GoaliePerformance[];
  // Goals and assists by Swedes vs. all points in the game (shootouts excluded); missing on older games
  impact?: { goals: number; assists: number; total: number };
  // Game page details; missing (undefined) on games synced before they were tracked
  swedishSkaters?: SkaterGameStats[];
  swedishAbsent?: AbsentPlayer[];
  homeShots?: number;
  awayShots?: number;
  highlightVideoId?: string;
  period?: string;
  timeRemaining?: string;
  overtimeType?: 'OT' | 'SO';
}

// One game of the season from schedule-{season}.json, for the season series on the game page
export interface ScheduleGame {
  id: string;
  date: string;
  away: string;
  home: string;
  awayScore: number | null;
  homeScore: number | null;
  status: 'final' | 'live' | 'scheduled';
  // Set when the game is postponed, cancelled, etc. (NHL gameScheduleState other than OK)
  scheduleState?: string;
  ot?: 'OT' | 'SO';
}

export interface PlayerGameLogEntry {
  gameId: string;
  gameDate: string;
  homeTeamAbbr: string;
  awayTeamAbbr: string;
  type: 'goal' | 'assist';
  period: number;
  time: string;
  description: string;
}

export interface CareerSeasonStats {
  season: string;
  team: string;
  teamAbbr: string;
  games: number;
  goals?: number;
  assists?: number;
  points?: number;
  plusMinus?: number;
  penaltyMinutes?: number;
  wins?: number;
  losses?: number;
  savePercentage?: number;
  goalsAgainstAverage?: number;
  shutouts?: number;
  shutoutGames?: ShutoutGame[];
}

export interface ShutoutGame {
  gameId: string;
  date: string;
  opponent: string;
  home: boolean;
  saves: number;
}

export type SortField = 'name' | 'team' | 'games' | 'goals' | 'assists' | 'points' | 'penaltyMinutes' | 'plusMinus';
export type GoalieSortField = 'name' | 'team' | 'games' | 'wins' | 'losses' | 'savePercentage' | 'goalsAgainstAverage' | 'shutouts';
export type SortDirection = 'asc' | 'desc';

// One of the season's games with the highest Swedish share of the points (Season Records page)
export interface ImpactRecord {
  id: string;
  date: string;
  homeTeamAbbr: string;
  awayTeamAbbr: string;
  homeScore: number;
  awayScore: number;
  overtimeType?: 'OT' | 'SO';
  goals: number;
  assists: number;
  total: number;
}
