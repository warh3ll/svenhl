import { Link } from 'react-router-dom';
import type { ScheduleGame } from '@/types/nhl';
import { useNHLGames, useSeasonSeries, useUpcomingGames } from '@/hooks/useNHLData';
import TeamLogo from '@/components/TeamLogo';
import { useSpoiler } from '@/contexts/SpoilerContext';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

// Every game this season between the two teams, played and upcoming, with the current game marked.
// Rows link to their game page when the site has it (games from the last two weeks and the coming days).
const SeasonSeries = ({
  gameId,
  season,
  awayAbbr,
  homeAbbr,
}: {
  gameId: string;
  season?: string;
  awayAbbr: string;
  homeAbbr: string;
}) => {
  const { t } = useI18n();
  const { data: series } = useSeasonSeries(season, awayAbbr, homeAbbr);
  const { data: played } = useNHLGames();
  const { data: upcoming } = useUpcomingGames();

  if (!series || series.length === 0) return null;

  // Games played before this one aren't spoilers on this page, so only this game and later ones follow Hide Scores
  const currentDate = series.find((g) => g.id === gameId)?.date;

  const known = new Set([...(played ?? []), ...(upcoming ?? [])].map((g) => g.id));

  return (
    <section aria-labelledby="game-series" className="space-y-3">
      <h2 id="game-series" className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t('gamePage.series.heading')}
      </h2>
      <ol className="divide-y overflow-hidden rounded-lg border bg-card">
        {series.map((game) => (
          <li key={game.id}>
            <SeriesRow
              game={game}
              current={game.id === gameId}
              earlier={currentDate !== undefined && game.date < currentDate}
              linked={game.id !== gameId && known.has(game.id)}
            />
          </li>
        ))}
      </ol>
      {series.length === 1 && <p className="text-xs text-muted-foreground">{t('gamePage.series.onlyGame')}</p>}
    </section>
  );
};

const SeriesRow = ({
  game,
  current,
  earlier,
  linked,
}: {
  game: ScheduleGame;
  current: boolean;
  earlier: boolean;
  linked: boolean;
}) => {
  const { t, path, locale } = useI18n();
  const { spoilerMode, isGameRevealed } = useSpoiler();

  const date = new Date(game.date);
  const started = game.status !== 'scheduled';
  const showScore = started && (earlier || !spoilerMode || isGameRevealed(game.id));
  const off = game.scheduleState !== undefined;

  // Who won, so the winner's score can be bold; nothing for unplayed or hidden games
  const winner =
    game.status === 'final' && showScore && game.awayScore != null && game.homeScore != null
      ? game.awayScore > game.homeScore
        ? 'away'
        : 'home'
      : null;

  const status = off
    ? t('gamePage.series.postponed')
    : game.status === 'final'
      ? game.ot && showScore
        ? t(`game.overtime.${game.ot}`)
        : t('game.status.final')
      : game.status === 'live'
        ? t('game.status.live')
        : date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

  const content = (
    <div
      className={cn(
        'grid grid-cols-[3.5rem_1fr_auto_1fr_auto] items-center gap-1.5 px-3 py-3 text-sm sm:grid-cols-[8rem_1fr_auto_1fr_6rem] sm:gap-4 sm:px-4',
        current && 'bg-muted',
      )}
    >
      <span className="text-muted-foreground">
        <span className="sm:hidden">{date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</span>
        <span className="hidden sm:inline">{date.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
      </span>

      <span className="flex items-center justify-end gap-1 sm:gap-2">
        <span className={cn('font-medium', winner === 'away' && 'font-bold')}>{game.away}</span>
        <TeamLogo teamAbbr={game.away} size="sm" className="h-6 w-6 shrink-0 sm:h-8 sm:w-8" />
      </span>

      <span className="min-w-[3.25rem] text-center tabular-nums sm:min-w-[4.5rem]">
        {showScore ? (
          <span className="text-base">
            <span className={winner === 'away' ? 'font-bold' : undefined}>{game.awayScore}</span>
            <span className="mx-1 text-muted-foreground sm:mx-1.5">–</span>
            <span className={winner === 'home' ? 'font-bold' : undefined}>{game.homeScore}</span>
          </span>
        ) : started ? (
          <>
            <span className="sr-only">{t('game.scoreHidden')}</span>
            <span aria-hidden="true" className="select-none text-base blur-sm">
              0 – 0
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{t('gamePage.series.at')}</span>
        )}
      </span>

      <span className="flex items-center gap-1 sm:gap-2">
        <TeamLogo teamAbbr={game.home} size="sm" className="h-6 w-6 shrink-0 sm:h-8 sm:w-8" />
        <span className={cn('font-medium', winner === 'home' && 'font-bold')}>{game.home}</span>
      </span>

      <span className="text-right text-xs text-muted-foreground">
        {current ? (
          <span className="whitespace-nowrap rounded-full bg-[hsl(var(--goal))] px-2 py-0.5 font-medium text-[hsl(var(--goal-foreground))]">{t('gamePage.series.thisGame')}</span>
        ) : (
          status
        )}
      </span>
    </div>
  );

  if (!linked) return content;
  return (
    <Link
      to={path(`/game/${game.id}`)}
      className="block transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {content}
    </Link>
  );
};

export default SeasonSeries;
