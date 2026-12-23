import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSwedishGoalies, useSwedishPlayers } from '@/hooks/useNHLData';
import { supabase } from '@/lib/supabase';

// Data for the SVENHL Fantasy pages (docs/fantasy-plan.md), read from Supabase. Player names and
// positions come from the site's own player files, looked up by player id.

export type Slot = 'G' | 'D' | 'F';
export type PlayerStatus = 'playing' | 'scratched' | 'out';

/** The six places on a team, in the order they're shown */
export const ROSTER: Slot[] = ['G', 'D', 'D', 'F', 'F', 'F'];

export interface FantasyNow {
  season: string;
  /** The Monday of this fantasy week, e.g. "2026-12-21" */
  week: string;
  /** When this fantasy week started: Monday 08:00 Swedish time */
  weekStart: string;
  budget: number;
  weeklySwaps: number;
}

export interface PoolPlayer {
  id: number;
  slot: Slot;
  /** Team abbreviation */
  team: string;
  status: PlayerStatus;
  outSince: string | null;
  /** This week's price; null until the player has one */
  price: number | null;
  /** This season: games played and fantasy points */
  games: number;
  points: number;
  name: string;
  /** C, L, R, D or G */
  position: string;
}

export interface TeamPick {
  pickId: number;
  playerId: number;
  slot: Slot;
  boughtFor: number;
  addedAt: string;
  /** Games and points while on this team */
  games: number;
  points: number;
}

export interface MyTeam {
  id: string;
  name: string;
  coins: number;
  hidden: boolean;
  /** The six players on the team now */
  picks: TeamPick[];
  seasonPoints: number;
  weekPoints: number;
  swapsUsed: number;
}

/** The leaderboard's two tabs */
export type Board = 'season' | 'week';

export interface LeaderboardRow {
  teamId: string;
  name: string;
  points: number;
  rank: number;
  /** The rank at the update before the latest one; null if the team wasn't on the board then */
  previousRank: number | null;
}

export interface Leaderboard {
  rows: LeaderboardRow[];
  /** When the sync last saved this board's ranks, after new games */
  updatedAt: string | null;
}

/** One game a player scored from for a team */
export interface TeamGame {
  gameId: string;
  gameStart: string;
  /** The player's team in that game */
  team: string;
  /** False for a goalie who dressed as the backup */
  played: boolean;
  points: number;
  goals: number;
  assists: number;
  blockedShots: number;
  penaltyMinutes: number;
  win: boolean;
  shutout: boolean;
  saves: number;
}

export interface TeamDetailPick {
  pickId: number;
  playerId: number;
  slot: Slot;
  addedAt: string;
  /** When the player was swapped out; null while he's on the team */
  removedAt: string | null;
  games: number;
  points: number;
  /** Newest first */
  gameLog: TeamGame[];
}

/** Any team on the leaderboard: every player it has had and their games for it */
export interface TeamDetail {
  id: string;
  name: string;
  picks: TeamDetailPick[];
}

export const fantasyKeys = {
  all: ['fantasy'] as const,
  now: ['fantasy', 'now'] as const,
  pool: (season: string) => ['fantasy', 'pool', season] as const,
  team: (userId: string, season: string) => ['fantasy', 'team', userId, season] as const,
  board: (season: string, board: Board) => ['fantasy', 'board', season, board] as const,
  teamGames: (teamId: string) => ['fantasy', 'teamGames', teamId] as const,
};

const client = () => {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
};

// Supabase returns errors as objects; throw them so react-query sees a failure
const rows = <T>({ data, error }: { data: T | null; error: unknown }): T => {
  if (error) throw error;
  return data as T;
};

export function useFantasyNow() {
  return useQuery({
    queryKey: fantasyKeys.now,
    enabled: Boolean(supabase),
    queryFn: async (): Promise<FantasyNow | null> => {
      const row = rows(await client().from('fantasy_now').select('season, week, week_start, budget, weekly_swaps').maybeSingle());
      return row
        ? { season: row.season, week: row.week, weekStart: row.week_start, budget: row.budget, weeklySwaps: row.weekly_swaps }
        : null;
    },
    staleTime: 1000 * 60 * 5,
  });
}

/** Every player who can be picked this season, with his price, season totals, name and position */
export function useFantasyPool(season: string | undefined) {
  const skaters = useSwedishPlayers(season);
  const goalies = useSwedishGoalies(season);

  const pool = useQuery({
    queryKey: fantasyKeys.pool(season ?? ''),
    enabled: Boolean(supabase && season),
    queryFn: async () => {
      const db = client();
      const [players, prices, totals] = await Promise.all([
        db.from('fantasy_players').select('player_id, slot, team, status, out_since').eq('season', season!),
        db.from('fantasy_current_prices').select('player_id, price').eq('season', season!),
        db.from('fantasy_player_totals').select('player_id, games, points').eq('season', season!),
      ]);
      const priceOf = new Map(rows(prices).map((r) => [r.player_id, r.price]));
      const totalsOf = new Map(rows(totals).map((r) => [r.player_id, r]));
      return rows(players).map((p) => ({
        id: p.player_id,
        slot: p.slot as Slot,
        team: p.team,
        status: p.status as PlayerStatus,
        outSince: p.out_since,
        price: priceOf.get(p.player_id) ?? null,
        games: Number(totalsOf.get(p.player_id)?.games ?? 0),
        points: Number(totalsOf.get(p.player_id)?.points ?? 0),
      }));
    },
    staleTime: 1000 * 60 * 5,
  });

  const data = useMemo(() => {
    if (!pool.data) return undefined;
    const names = new Map<string, { name: string; position: string }>();
    for (const s of skaters.data ?? []) names.set(s.id, { name: s.name, position: s.position });
    for (const g of goalies.data ?? []) names.set(g.id, { name: g.name, position: 'G' });
    return pool.data.map(
      (p): PoolPlayer => ({
        ...p,
        name: names.get(String(p.id))?.name ?? `#${p.id}`,
        position: names.get(String(p.id))?.position ?? p.slot,
      }),
    );
  }, [pool.data, skaters.data, goalies.data]);

  return {
    data,
    isLoading: pool.isLoading || skaters.isLoading || goalies.isLoading,
    error: pool.error,
  };
}

/** The signed-in user's team this season, or null before they've built one */
export function useMyTeam(userId: string, now: FantasyNow | null | undefined) {
  return useQuery({
    queryKey: fantasyKeys.team(userId, now?.season ?? ''),
    enabled: Boolean(supabase && now),
    queryFn: async (): Promise<MyTeam | null> => {
      const db = client();
      const team = rows(
        await db.from('teams').select('id, name, coins, hidden').eq('owner', userId).eq('season', now!.season).maybeSingle(),
      );
      if (!team) return null;

      const [picks, week, swaps] = await Promise.all([
        db.from('fantasy_pick_totals').select('pick_id, player_id, slot, bought_for, added_at, removed_at, games, points').eq('team_id', team.id),
        db.from('pick_points').select('points').eq('team_id', team.id).gte('game_start', now!.weekStart),
        db.from('swaps').select('id', { count: 'exact', head: true }).eq('team_id', team.id).eq('week', now!.week),
      ]);
      if (swaps.error) throw swaps.error;
      const allPicks = rows(picks);
      return {
        id: team.id,
        name: team.name,
        coins: team.coins,
        hidden: team.hidden,
        picks: allPicks
          .filter((k) => !k.removed_at)
          .map((k) => ({
            pickId: k.pick_id,
            playerId: k.player_id,
            slot: k.slot as Slot,
            boughtFor: k.bought_for,
            addedAt: k.added_at,
            games: Number(k.games),
            points: Number(k.points),
          })),
        // Players swapped out keep what they earned for the team
        seasonPoints: allPicks.reduce((sum, k) => sum + Number(k.points), 0),
        weekPoints: rows(week).reduce((sum, r) => sum + Number(r.points), 0),
        swapsUsed: swaps.count ?? 0,
      };
    },
  });
}

/** A leaderboard tab: every team that isn't hidden, best first */
export function useLeaderboard(season: string | undefined, board: Board) {
  return useQuery({
    queryKey: fantasyKeys.board(season ?? '', board),
    enabled: Boolean(supabase && season),
    queryFn: async (): Promise<Leaderboard> => {
      const data = rows(
        await client()
          .from('fantasy_leaderboard')
          .select('team_id, name, points, rank, previous_rank, updated_at')
          .eq('season', season!)
          .eq('board', board)
          .order('rank')
          .order('name')
          .range(0, 999),
      );
      return {
        rows: data.map((r) => ({
          teamId: r.team_id,
          name: r.name,
          points: Number(r.points),
          rank: r.rank,
          previousRank: r.previous_rank,
        })),
        updatedAt: data[0]?.updated_at ?? null,
      };
    },
    staleTime: 1000 * 60 * 5,
  });
}

/** A team's players and their points game by game, or null if the team is hidden or gone */
export function useTeamDetail(teamId: string | null) {
  return useQuery({
    queryKey: fantasyKeys.teamGames(teamId ?? ''),
    enabled: Boolean(supabase && teamId),
    queryFn: async (): Promise<TeamDetail | null> => {
      const db = client();
      const [team, picks, games] = await Promise.all([
        db.from('teams').select('id, name, hidden').eq('id', teamId!).maybeSingle(),
        db.from('fantasy_pick_totals').select('pick_id, player_id, slot, added_at, removed_at, games, points').eq('team_id', teamId!),
        db
          .from('fantasy_pick_games')
          .select('pick_id, game_id, game_start, team, played, points, goals, assists, blocked_shots, penalty_minutes, win, shutout, saves')
          .eq('team_id', teamId!)
          .order('game_start', { ascending: false }),
      ]);
      const row = rows(team);
      if (!row || row.hidden) return null;
      const log = new Map<number, TeamGame[]>();
      for (const g of rows(games)) {
        log.set(g.pick_id, [
          ...(log.get(g.pick_id) ?? []),
          {
            gameId: String(g.game_id),
            gameStart: g.game_start,
            team: g.team,
            played: g.played,
            points: Number(g.points),
            goals: g.goals,
            assists: g.assists,
            blockedShots: g.blocked_shots,
            penaltyMinutes: g.penalty_minutes,
            win: g.win,
            shutout: g.shutout,
            saves: g.saves,
          },
        ]);
      }
      return {
        id: row.id,
        name: row.name,
        picks: rows(picks).map((k) => ({
          pickId: k.pick_id,
          playerId: k.player_id,
          slot: k.slot as Slot,
          addedAt: k.added_at,
          removedAt: k.removed_at,
          games: Number(k.games),
          points: Number(k.points),
          gameLog: log.get(k.pick_id) ?? [],
        })),
      };
    },
    staleTime: 1000 * 60 * 5,
  });
}

/** The code a team change was refused with (see the step 5 migration), or null for other errors */
export const fantasyErrorCode = (error: { message?: string } | null | undefined) =>
  error?.message && /^[a-z_]+$/.test(error.message) ? error.message : null;
