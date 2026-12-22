import { Link, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import type { Game } from '@/types/nhl';
import { useGame } from '@/hooks/useNHLData';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SEO from '@/components/SEO';
import TeamLogo from '@/components/TeamLogo';
import LazyYouTubeEmbed from '@/components/LazyYouTubeEmbed';
import { AbsentTable, GoalieTable, SkaterTable } from '@/components/GameStatsTables';
import SeasonSeries from '@/components/SeasonSeries';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import MaterialIcon from '@/components/ui/material-icon';
import { useSpoiler } from '@/contexts/SpoilerContext';
import { getTeamBackgroundColor } from '@/lib/teamColors';
import { useI18n } from '@/i18n';

// Game IDs start with the season's first year (2026020039 -> 20262027); headshots are filed by season
const seasonOf = (gameId: string) => {
  const year = Number(gameId.slice(0, 4));
  return Number.isFinite(year) ? `${year}${year + 1}` : undefined;
};

const GameDetail = () => {
  const { gameId = '' } = useParams<{ gameId: string }>();
  const { data: game, isLoading } = useGame(gameId);
  const { t, path } = useI18n();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Helmet><title>{t('gamePage.loadingTitle')}</title></Helmet>
        <Header />
        <main id="main" tabIndex={-1} className="outline-none container py-8 space-y-6">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="mx-auto aspect-video w-full max-w-4xl" />
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-32 w-full" />
        </main>
      </div>
    );
  }

  if (!game) {
    return (
      <div className="min-h-screen bg-background">
        <Helmet>
          <title>{t('gamePage.notFoundTitle')}</title>
          <meta name="robots" content="noindex" />
        </Helmet>
        <Header />
        <main id="main" tabIndex={-1} className="outline-none container py-8">
          <div className="text-center py-12">
            <h1 className="text-2xl font-bold text-foreground mb-2">{t('gamePage.notFound')}</h1>
            <p className="text-muted-foreground mb-4">{t('gamePage.notFoundText')}</p>
            <Link to={path('/')} className="text-primary hover:underline">
              {t('gamePage.back')}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return <GameView game={game} />;
};

const GameView = ({ game }: { game: Game }) => {
  const { spoilerMode, isGameRevealed, revealGame } = useSpoiler();
  const { t, path, locale } = useI18n();

  const showDetails = isGameRevealed(game.id) || !spoilerMode;
  const started = game.status !== 'scheduled';
  const gameDate = new Date(game.date);
  const matchup = t('gamePage.matchup', { away: game.awayTeam, home: game.homeTeam });
  // NHL game dates are Eastern time; scripts/prerender-routes.mjs writes the same title
  const seoDate = gameDate.toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'America/New_York' });
  const hiddenScore = !showDetails ? 'blur-md select-none' : '';

  return (
    <div className="min-h-screen bg-background">
      <SEO
        title={t('seo.game.title', { away: game.awayTeam, home: game.homeTeam, date: seoDate })}
        description={t('seo.game.description', { away: game.awayTeam, home: game.homeTeam, date: seoDate })}
        path={`/game/${game.id}`}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'SportsEvent',
          name: matchup,
          startDate: game.date,
          sport: 'Ice hockey',
          awayTeam: { '@type': 'SportsTeam', name: game.awayTeam },
          homeTeam: { '@type': 'SportsTeam', name: game.homeTeam },
        }}
      />
      <Header />
      <main id="main" tabIndex={-1} className="outline-none">
        {/* Scoreboard on a band that fades from the away team's color to the home team's */}
        <section
          className="border-b"
          style={{
            backgroundImage: `linear-gradient(90deg, ${getTeamBackgroundColor(game.awayTeamAbbr, 0.14)}, ${getTeamBackgroundColor(game.awayTeamAbbr, 0.03)} 45%, ${getTeamBackgroundColor(game.homeTeamAbbr, 0.03)} 55%, ${getTeamBackgroundColor(game.homeTeamAbbr, 0.14)})`,
          }}
        >
          <div className="container pt-6 pb-8">
            <Link
              to={path('/')}
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <MaterialIcon name="arrow_back" size="sm" />
              {t('gamePage.back')}
            </Link>
            <h1 className="sr-only">{matchup}</h1>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Badge variant={game.status === 'final' ? 'secondary' : 'default'} className="uppercase text-xs">
                {t(`game.status.${game.status}`)}
              </Badge>
              <span className="text-sm text-muted-foreground">
                {gameDate.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' })}
              </span>
            </div>

            <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-8">
              <ScoreboardTeam abbr={game.awayTeamAbbr} name={game.awayTeam} label={t('gamePage.away')} />
              <div className="flex flex-col items-center">
                {started ? (
                  <>
                    {!showDetails && <span className="sr-only">{t('game.scoreHidden')}</span>}
                    <div aria-hidden={!showDetails || undefined} className="flex items-center gap-3 sm:gap-5">
                      <span className={`text-5xl font-bold tabular-nums text-foreground sm:text-7xl ${hiddenScore}`}>{game.awayScore}</span>
                      <span className="text-3xl text-muted-foreground sm:text-4xl">-</span>
                      <span className={`text-5xl font-bold tabular-nums text-foreground sm:text-7xl ${hiddenScore}`}>{game.homeScore}</span>
                    </div>
                    {game.overtimeType && (
                      <span aria-hidden={!showDetails || undefined} className={`mt-1 text-sm font-medium text-muted-foreground ${hiddenScore}`}>
                        {t(`game.overtime.${game.overtimeType}`)}
                      </span>
                    )}
                    {game.awayShots != null && game.homeShots != null && (
                      <span aria-hidden={!showDetails || undefined} className={`mt-2 text-xs text-muted-foreground sm:text-sm ${hiddenScore}`}>
                        {t('gamePage.shots', { away: game.awayShots, home: game.homeShots })}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-3xl font-semibold text-muted-foreground">-</span>
                )}
              </div>
              <ScoreboardTeam abbr={game.homeTeamAbbr} name={game.homeTeam} label={t('gamePage.home')} />
            </div>

            {started && !showDetails && (
              <div className="mt-6 flex justify-center">
                <Button
                  size="sm"
                  onClick={() => revealGame(game.id)}
                  aria-label={t('game.revealLabel', { away: game.awayTeamAbbr, home: game.homeTeamAbbr })}
                >
                  <MaterialIcon name="visibility" size="sm" />
                  {t('game.reveal')}
                </Button>
              </div>
            )}
          </div>
        </section>

        <div className="container space-y-10 py-8 sm:py-10">
          {/* The video is always shown, spoiler mode or not, like on the game card */}
          {game.highlightVideoId && (
            <div className="mx-auto aspect-video w-full max-w-4xl overflow-hidden rounded-lg bg-muted">
              <LazyYouTubeEmbed
                videoId={game.highlightVideoId}
                title={t('game.highlights', { away: game.awayTeamAbbr, home: game.homeTeamAbbr })}
              />
            </div>
          )}

          <GameStats game={game} showDetails={showDetails} />
          <SeasonSeries gameId={game.id} season={seasonOf(game.id)} awayAbbr={game.awayTeamAbbr} homeAbbr={game.homeTeamAbbr} />
        </div>
      </main>
      <Footer />
    </div>
  );
};

const ScoreboardTeam = ({ abbr, name, label }: { abbr: string; name: string; label: string }) => (
  <div className="flex min-w-0 flex-col items-center gap-2 text-center">
    <TeamLogo teamAbbr={abbr} size="md" className="sm:h-24 sm:w-24" />
    <div className="min-w-0">
      <p className="text-lg font-bold leading-tight text-foreground sm:hidden">{abbr}</p>
      <p className="hidden text-xl font-bold leading-tight text-foreground sm:block">{name}</p>
      <p className="mt-0.5 text-xs uppercase tracking-[0.15em] text-muted-foreground">{label}</p>
    </div>
  </div>
);

const SubHeading = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <h2 id={id} className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
    {children}
  </h2>
);

// Every Swede in the game in tables like the ones on Statistics: skaters, goalies, and who sat out
const GameStats = ({ game, showDetails }: { game: Game; showDetails: boolean }) => {
  const { t } = useI18n();
  const season = seasonOf(game.id);
  const teamOrder = [game.awayTeamAbbr, game.homeTeamAbbr];

  const skaters = game.swedishSkaters ?? [];
  const goalies = game.swedishGoalies;
  const absent = game.swedishAbsent ?? [];
  const hasBoxScore = game.swedishSkaters !== undefined;
  const nobody = skaters.length === 0 && goalies.length === 0 && absent.length === 0;

  if (game.status === 'scheduled') {
    return <p className="text-center text-sm text-muted-foreground">{t('gamePage.notStarted')}</p>;
  }

  return (
    <div className="space-y-8">
      {!hasBoxScore && <p className="text-sm text-muted-foreground">{t('gamePage.noDetails')}</p>}
      {!showDetails && (skaters.length > 0 || goalies.length > 0) && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <MaterialIcon name="visibility_off" size="sm" />
          {t('gamePage.statsHidden')}
        </p>
      )}

      {skaters.length > 0 && (
        <section aria-labelledby="game-skaters" className="space-y-3">
          <SubHeading id="game-skaters">{t('gamePage.skaters')}</SubHeading>
          <SkaterTable skaters={skaters} points={game.swedishPoints} showDetails={showDetails} season={season} teamOrder={teamOrder} />
        </section>
      )}

      {goalies.length > 0 && (
        <section aria-labelledby="game-goalies" className="space-y-3">
          <SubHeading id="game-goalies">{t('gamePage.goalies')}</SubHeading>
          <GoalieTable goalies={goalies} points={game.swedishPoints} showDetails={showDetails} season={season} teamOrder={teamOrder} />
        </section>
      )}

      {absent.length > 0 && (
        <section aria-labelledby="game-absent" className="space-y-3">
          <SubHeading id="game-absent">{t('gamePage.absent')}</SubHeading>
          <AbsentTable players={absent} season={season} teamOrder={teamOrder} />
          {absent.some((p) => p.reason === 'out') && <p className="text-xs text-muted-foreground">{t('gamePage.absentNote')}</p>}
        </section>
      )}

      {hasBoxScore && nobody && <p className="text-sm text-muted-foreground">{t('gamePage.noSwedesInGame')}</p>}
    </div>
  );
};

export default GameDetail;
