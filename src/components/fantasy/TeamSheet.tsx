import { useMemo } from 'react';
import { stubPlayer, useFantasyPoints } from '@/components/fantasy/format';
import PlayerLine from '@/components/fantasy/PlayerLine';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import MaterialIcon from '@/components/ui/material-icon';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ROSTER,
  useFantasyPool,
  useTeamDetail,
  type LeaderboardRow,
  type PoolPlayer,
  type TeamDetailPick,
  type TeamGame,
} from '@/hooks/useFantasy';
import { useSeasonSchedule } from '@/hooks/useNHLData';
import { useI18n } from '@/i18n';
import type { ScheduleGame } from '@/types/nhl';

// Game dates as on the game pages: the date in Eastern time
const TIME_ZONE = 'America/New_York';

/** One game: date, opponent, the stats behind the points, and the points */
const GameLine = ({ game, goalie, schedule }: { game: TeamGame; goalie: boolean; schedule?: Map<string, ScheduleGame> }) => {
  const { t, locale } = useI18n();
  const points = useFantasyPoints();
  const match = schedule?.get(game.gameId);
  const opponent = match
    ? game.team === match.home
      ? t('fantasy.games.home', { team: match.away })
      : t('fantasy.games.away', { team: match.home })
    : null;

  const stats: string[] = [];
  if (goalie && !game.played) stats.push(t('fantasy.games.backup'));
  if (game.win) stats.push(t('stat.w'));
  if (game.shutout) stats.push(t('stat.so'));
  if (game.saves) stats.push(`${game.saves} ${t('stat.sv')}`);
  if (game.goals) stats.push(`${game.goals} ${t('stat.g')}`);
  if (game.assists) stats.push(`${game.assists} ${t('stat.a')}`);
  if (game.blockedShots) stats.push(`${game.blockedShots} ${t('gamePage.col.blocks')}`);
  if (game.penaltyMinutes) stats.push(`${game.penaltyMinutes} ${t('stat.pim')}`);

  return (
    <li className="flex items-baseline gap-3 py-1.5">
      <span className="w-14 shrink-0 tabular-nums text-muted-foreground">
        {new Date(game.gameStart).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: TIME_ZONE })}
      </span>
      <span className="min-w-0 flex-1">
        {opponent && <span className="mr-2">{opponent}</span>}
        <span className="text-muted-foreground">{stats.join(' · ') || '–'}</span>
      </span>
      <span className="shrink-0 font-medium tabular-nums">{points(game.points)}</span>
    </li>
  );
};

/** A player the team has had: his points for it, and his games when opened */
const PickBlock = ({ pick, player, schedule }: { pick: TeamDetailPick; player: PoolPlayer; schedule?: Map<string, ScheduleGame> }) => {
  const { t, locale } = useI18n();
  const points = useFantasyPoints();
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const detail = pick.removedAt
    ? t('fantasy.teamSheet.gamesBetween', { count: pick.games, from: date(pick.addedAt), to: date(pick.removedAt) })
    : t('fantasy.teamSheet.gamesSince', { count: pick.games, date: date(pick.addedAt) });

  return (
    <Collapsible>
      <PlayerLine player={player} detail={detail}>
        <span className="shrink-0 font-medium tabular-nums">{points(pick.points)}</span>
        <CollapsibleTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0 [&[data-state=open]>span]:rotate-180"
            disabled={pick.gameLog.length === 0}
            aria-label={t('fantasy.teamSheet.games', { name: player.name })}
          >
            <MaterialIcon name="expand_more" size="md" className="transition-transform" />
          </Button>
        </CollapsibleTrigger>
      </PlayerLine>
      <CollapsibleContent>
        <ol className="mb-2 ml-4 divide-y border-l pl-3 text-sm">
          {pick.gameLog.map((game) => (
            <GameLine key={game.gameId} game={game} goalie={pick.slot === 'G'} schedule={schedule} />
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
};

/** What the panel shows once a team has been opened */
const TeamSheetBody = ({ season, teamId }: { season: string; teamId: string }) => {
  const { t } = useI18n();
  const detail = useTeamDetail(teamId);
  const pool = useFantasyPool(season);
  const schedule = useSeasonSchedule(season);
  const byId = useMemo(() => new Map((pool.data ?? []).map((p) => [p.id, p])), [pool.data]);

  if (detail.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('fantasy.loadFailed')}
      </p>
    );
  }
  if (detail.isLoading || pool.isLoading) return <Skeleton className="h-80" />;
  if (!detail.data) return <p className="text-sm text-muted-foreground">{t('fantasy.teamSheet.gone')}</p>;

  const current = detail.data.picks
    .filter((k) => !k.removedAt)
    .sort((a, b) => ROSTER.indexOf(a.slot) - ROSTER.indexOf(b.slot) || b.points - a.points);
  const earlier = detail.data.picks.filter((k) => k.removedAt).sort((a, b) => b.removedAt!.localeCompare(a.removedAt!));
  const block = (pick: TeamDetailPick) => (
    <li key={pick.pickId}>
      <PickBlock pick={pick} player={byId.get(pick.playerId) ?? stubPlayer(pick.playerId, pick.slot)} schedule={schedule.data} />
    </li>
  );

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-1 text-sm font-medium">{t('fantasy.teamSheet.players')}</h3>
        <ul className="divide-y">{current.map(block)}</ul>
      </section>
      {earlier.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('fantasy.teamSheet.earlier')}</h3>
          <ul className="divide-y">{earlier.map(block)}</ul>
        </section>
      )}
      <p className="text-xs text-muted-foreground">{t('fantasy.teamSheet.note')}</p>
    </div>
  );
};

interface TeamSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  season: string;
  /** The team last opened; kept while the panel closes */
  teamId: string | null;
  /** The team's rows on the two boards */
  seasonRow?: LeaderboardRow;
  weekRow?: LeaderboardRow;
}

/** A side panel with a team's players and their points game by game */
const TeamSheet = ({ open, onOpenChange, season, teamId, seasonRow, weekRow }: TeamSheetProps) => {
  const { t } = useI18n();
  const points = useFantasyPoints();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto px-4 sm:max-w-md sm:px-6">
        <SheetHeader className="mb-4 pr-6 text-left">
          <SheetTitle className="break-words">{seasonRow?.name ?? ''}</SheetTitle>
          {seasonRow && (
            <SheetDescription>
              {t('fantasy.teamSheet.standing', {
                rank: seasonRow.rank,
                points: points(seasonRow.points),
                week: points(weekRow?.points ?? 0),
              })}
            </SheetDescription>
          )}
        </SheetHeader>
        {teamId && <TeamSheetBody season={season} teamId={teamId} />}
      </SheetContent>
    </Sheet>
  );
};

export default TeamSheet;
