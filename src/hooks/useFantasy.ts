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

export const fantasyKeys = {
  all: ['fantasy'] as const,
  now: ['fantasy', 'now'] as const,
  pool: (season: string) => ['fantasy', 'pool', season] as const,
  team: (userId: string, season: string) => ['fantasy', 'team', userId, season] as const,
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

/** The code a team change was refused with (see the step 5 migration), or null for other errors */
export const fantasyErrorCode = (error: { message?: string } | null | undefined) =>
  error?.message && /^[a-z_]+$/.test(error.message) ? error.message : null;
