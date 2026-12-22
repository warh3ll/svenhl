import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { stubPlayer, tidyName, useFantasyPoints } from '@/components/fantasy/format';
import PlayerLine from '@/components/fantasy/PlayerLine';
import PlayerPicker from '@/components/fantasy/PlayerPicker';
import { useFantasyError } from '@/components/fantasy/useFantasyError';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import MaterialIcon from '@/components/ui/material-icon';
import { fantasyErrorCode, fantasyKeys, ROSTER, useLeaderboard, type FantasyNow, type MyTeam, type PoolPlayer, type TeamPick } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

interface TeamViewProps {
  now: FantasyNow;
  team: MyTeam;
  pool: PoolPlayer[];
}

interface PendingSwap {
  out: PoolPlayer;
  into: PoolPlayer;
  sell: number;
}

const order = (slot: string) => ROSTER.indexOf(slot as never);

/** The user's team: points, coins and swaps left, the six players, swaps and renaming */
const TeamView = ({ now, team, pool }: TeamViewProps) => {
  const { t, path } = useI18n();
  const points = useFantasyPoints();
  const board = useLeaderboard(now.season, 'season');
  const standing = board.data?.rows.find((r) => r.teamId === team.id);
  const errorText = useFantasyError();
  const queryClient = useQueryClient();
  const [swapOut, setSwapOut] = useState<{ pick: TeamPick; player: PoolPlayer; sell: number } | null>(null);
  const [pending, setPending] = useState<PendingSwap | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(team.name);

  const byId = useMemo(() => new Map(pool.map((p) => [p.id, p])), [pool]);
  const onTeam = useMemo(() => new Set(team.picks.map((k) => k.playerId)), [team.picks]);
  const swapsLeft = Math.max(0, now.weeklySwaps - team.swapsUsed);
  const picks = [...team.picks].sort((a, b) => order(a.slot) - order(b.slot));

  // A player who has left the pool keeps a line on the team, from what the pick knows
  const playerFor = (pick: TeamPick): PoolPlayer => byId.get(pick.playerId) ?? stubPlayer(pick.playerId, pick.slot);

  const refresh = () => queryClient.invalidateQueries({ queryKey: fantasyKeys.all });

  const confirmSwap = async () => {
    if (!supabase || !pending) return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('swap_player', { player_out: pending.out.id, player_in: pending.into.id });
    await refresh();
    setBusy(false);
    setPending(null);
    setMessage(
      error
        ? { text: errorText(fantasyErrorCode(error)), error: true }
        : { text: t('fantasy.swap.done', { out: pending.out.name, into: pending.into.name }), error: false },
    );
  };

  const saveName = async () => {
    if (!supabase) return;
    const clean = tidyName(newName);
    if (clean === team.name) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('rename_team', { team_name: clean });
    if (!error) await refresh();
    setBusy(false);
    if (error) {
      setMessage({ text: errorText(fantasyErrorCode(error)), error: true });
      return;
    }
    setRenaming(false);
  };

  const cleanNew = tidyName(newName);

  return (
    <Card className="max-w-2xl">
      <CardHeader className="space-y-3 px-4 sm:px-6">
        {renaming ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveName();
            }}
          >
            <Input
              value={newName}
              maxLength={40}
              onChange={(e) => setNewName(e.target.value)}
              aria-label={t('fantasy.team.name')}
              className="min-w-0 flex-1"
              autoFocus
            />
            <Button type="submit" size="sm" disabled={busy || cleanNew.length < 3 || cleanNew.length > 30}>
              {t('fantasy.team.saveName')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setRenaming(false);
                setNewName(team.name);
              }}
            >
              {t('fantasy.team.cancel')}
            </Button>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <CardTitle className="min-w-0 truncate">{team.name}</CardTitle>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 shrink-0"
              onClick={() => {
                setNewName(team.name);
                setRenaming(true);
              }}
              aria-label={t('fantasy.team.rename')}
            >
              <MaterialIcon name="edit" size="sm" />
            </Button>
          </div>
        )}
        {team.hidden && <CardDescription>{t('fantasy.team.hidden')}</CardDescription>}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [t('fantasy.team.seasonPoints'), points(team.seasonPoints)],
            [t('fantasy.team.weekPoints'), points(team.weekPoints)],
            [t('fantasy.team.coins'), String(team.coins)],
            [t('fantasy.team.swapsLeft'), `${swapsLeft}/${now.weeklySwaps}`],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">{t('fantasy.team.resetNote')}</p>
        <p className="text-sm">
          {standing && <>{t('fantasy.team.standing', { rank: standing.rank, total: board.data!.rows.length })} · </>}
          <Link to={path('/fantasy/leaderboard')} className="font-medium underline underline-offset-4">
            {t('fantasy.board.link')}
          </Link>
        </p>
      </CardHeader>

      <CardContent className="space-y-4 px-4 sm:px-6">
        <ul className="divide-y rounded-md border px-2 sm:px-3">
          {picks.map((pick) => {
            const player = playerFor(pick);
            const sell = player.price ?? pick.boughtFor;
            return (
              <li key={pick.pickId}>
                <PlayerLine
                  player={player}
                  detail={t('fantasy.team.pickStats', { points: points(pick.points), count: pick.games })}
                >
                  <div className="shrink-0 text-right text-sm tabular-nums">
                    <div>{t('fantasy.coins', { coins: sell })}</div>
                    {sell !== pick.boughtFor && (
                      <div className="text-xs text-muted-foreground">{t('fantasy.team.boughtFor', { coins: pick.boughtFor })}</div>
                    )}
                  </div>
                  <Button
                    size="icon"
                    variant="outline"
                    className="h-9 w-9 shrink-0"
                    disabled={swapsLeft === 0 || busy}
                    onClick={() => setSwapOut({ pick, player, sell })}
                    aria-label={t('fantasy.swap.button', { name: player.name })}
                  >
                    <MaterialIcon name="swap_horiz" size="md" />
                  </Button>
                </PlayerLine>
              </li>
            );
          })}
        </ul>
        {swapsLeft === 0 && <p className="text-sm text-muted-foreground">{t('fantasy.swap.noneLeft')}</p>}
        {message && (
          <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-destructive' : 'text-sm'}>
            {message.text}
          </p>
        )}
        <p className="text-xs text-muted-foreground">{t('fantasy.team.pointsNote')}</p>
      </CardContent>

      {swapOut && (
        <PlayerPicker
          open
          onOpenChange={(open) => !open && setSwapOut(null)}
          slot={swapOut.pick.slot}
          players={pool}
          excluded={onTeam}
          coins={team.coins + swapOut.sell}
          title={t('fantasy.swap.title', { name: swapOut.player.name })}
          onPick={(into) => {
            setPending({ out: swapOut.player, into, sell: swapOut.sell });
            setSwapOut(null);
          }}
        />
      )}

      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
        <AlertDialogContent>
          {pending && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('fantasy.swap.confirmTitle', { out: pending.out.name, into: pending.into.name })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('fantasy.swap.confirmText', {
                    out: pending.out.name,
                    sell: pending.sell,
                    into: pending.into.name,
                    buy: pending.into.price!,
                    coins: team.coins + pending.sell - pending.into.price!,
                    count: swapsLeft - 1,
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('fantasy.team.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={busy}
                  onClick={(e) => {
                    e.preventDefault();
                    confirmSwap();
                  }}
                >
                  {busy ? t('fantasy.swap.swapping') : t('fantasy.swap.confirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default TeamView;
