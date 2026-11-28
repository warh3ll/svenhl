import { Link, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import type { AbsentPlayer, Game, GamePoint, GoaliePerformance, SkaterGameStats } from '@/types/nhl';
import { useGame } from '@/hooks/useNHLData';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SEO from '@/components/SEO';
import TeamLogo from '@/components/TeamLogo';
import PlayerHeadshot from '@/components/PlayerHeadshot';
import LazyYouTubeEmbed from '@/components/LazyYouTubeEmbed';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import MaterialIcon from '@/components/ui/material-icon';
import { useSpoiler } from '@/contexts/SpoilerContext';
import { getTeamBackgroundColor, getTeamColor } from '@/lib/teamColors';
import { useI18n } from '@/i18n';

// "17:18" -> seconds, for sorting by ice time
const toSeconds = (toi: string) => {
  const [minutes, seconds] = toi.split(':').map(Number);
  return (minutes || 0) * 60 + (seconds || 0);
};

// Game IDs start with the season's first year (2026020039 -> 20262027); headshots are filed by season
const seasonOf = (gameId: string) => {
  const year = Number(gameId.slice(0, 4));
  return Number.isFinite(year) ? `${year}${year + 1}` : undefined;
};

// Most points first, then goals, then ice time
const bySkaterImpact = (a: SkaterGameStats, b: SkaterGameStats) =>
  b.points - a.points || b.goals - a.goals || toSeconds(b.timeOnIce) - toSeconds(a.timeOnIce);

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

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
          <div className="grid gap-8 md:grid-cols-2">
            <Skeleton className="h-64 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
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

          {/* Away team on the left, home team on the right, like the scoreboard */}
          <div className="grid gap-10 md:grid-cols-2 md:gap-8">
            <TeamColumn game={game} abbr={game.awayTeamAbbr} name={game.awayTeam} showDetails={showDetails} />
            <TeamColumn game={game} abbr={game.homeTeamAbbr} name={game.homeTeam} showDetails={showDetails} />
          </div>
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

const SubHeading = ({ children }: { children: React.ReactNode }) => (
  <h3 className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">{children}</h3>
);

const TeamColumn = ({ game, abbr, name, showDetails }: { game: Game; abbr: string; name: string; showDetails: boolean }) => {
  const { t } = useI18n();
  const season = seasonOf(game.id);
  const headingId = `team-${abbr}`;

  const skaters = (game.swedishSkaters ?? []).filter((s) => s.teamAbbr === abbr).sort(bySkaterImpact);
  // `team` is the side the goalie played for in this game (teamAbbr is his current team)
  const goalies = game.swedishGoalies.filter((g) => g.team === abbr);
  const absent = (game.swedishAbsent ?? []).filter((p) => p.teamAbbr === abbr);
  const hasBoxScore = game.swedishSkaters !== undefined;
  const nobody = skaters.length === 0 && goalies.length === 0 && absent.length === 0;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-6">
      <div className="flex items-center gap-3 border-b-4 pb-3" style={{ borderColor: getTeamColor(abbr).main }}>
        <TeamLogo teamAbbr={abbr} size="sm" />
        <h2 id={headingId} className="min-w-0 text-xl font-bold leading-tight text-foreground">
          <span className="sr-only">{t('gamePage.teamSwedes', { team: name })}</span>
          <span aria-hidden="true">{name}</span>
        </h2>
      </div>

      {game.status === 'scheduled' ? (
        <p className="text-sm text-muted-foreground">{t('gamePage.notStarted')}</p>
      ) : (
        <>
          {!hasBoxScore && <p className="text-sm text-muted-foreground">{t('gamePage.noDetails')}</p>}
          {!showDetails && (skaters.length > 0 || goalies.length > 0) && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <MaterialIcon name="visibility_off" size="sm" />
              {t('gamePage.statsHidden')}
            </p>
          )}

          {skaters.length > 0 && (
            <div className="space-y-3">
              <SubHeading>{t('gamePage.skaters')}</SubHeading>
              {skaters.map((skater) => (
                <SkaterCard
                  key={skater.playerId}
                  skater={skater}
                  points={game.swedishPoints.filter((p) => p.playerId === skater.playerId)}
                  showDetails={showDetails}
                  season={season}
                />
              ))}
            </div>
          )}

          {goalies.length > 0 && (
            <div className="space-y-3">
              <SubHeading>{t('gamePage.goalies')}</SubHeading>
              {goalies.map((goalie) => (
                <GoalieCard key={goalie.goalieId} goalie={goalie} teamAbbr={abbr} showDetails={showDetails} season={season} />
              ))}
            </div>
          )}

          {absent.length > 0 && <AbsentList players={absent} teamAbbr={abbr} season={season} />}

          {hasBoxScore && nobody && <p className="text-sm text-muted-foreground">{t('gamePage.noSwedes')}</p>}
        </>
      )}
    </section>
  );
};

// Team-tinted row with the color stripe on the left, like the player rows on the game card
const TeamTinted = ({ teamAbbr, children }: { teamAbbr: string; children: React.ReactNode }) => {
  const color = getTeamColor(teamAbbr);
  return (
    <article className="relative overflow-hidden rounded-lg py-3 pl-5 pr-4" style={{ backgroundColor: color.tint }}>
      <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: color.main }} />
      {children}
    </article>
  );
};

const PlayerLine = ({
  playerId,
  name,
  teamAbbr,
  number,
  position,
  season,
  children,
}: {
  playerId: string;
  name: string;
  teamAbbr: string;
  number: number;
  position: string;
  season?: string;
  children?: React.ReactNode;
}) => {
  const { t, path } = useI18n();
  return (
    <div className="flex items-center gap-3">
      <PlayerHeadshot playerId={playerId} playerName={name} teamAbbr={teamAbbr} season={season} size="md" className="bg-background/60" />
      <div className="min-w-0 flex-1">
        <h4 className="font-semibold leading-tight">
          <Link to={path(`/player/${playerId}`)} className="text-foreground hover:text-primary transition-colors">
            {name}
          </Link>
        </h4>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {number ? `#${number} · ` : ''}
          {t(`position.${position}`)}
        </p>
      </div>
      {children}
    </div>
  );
};

type Stat = { label: string; value: string | number; accent?: string };

const StatGrid = ({ stats }: { stats: Stat[] }) => (
  <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-3 border-t border-foreground/10 pt-3 min-[420px]:grid-cols-4">
    {stats.map((stat) => (
      // justify-end keeps the numbers on one line when a label wraps (the column is reversed)
      <div key={stat.label} className="flex min-w-0 flex-col-reverse justify-end">
        <dt className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {stat.accent && <span aria-hidden="true" className={`h-1 w-3 shrink-0 rounded-full ${stat.accent}`} />}
          {stat.label}
        </dt>
        <dd className="text-lg font-semibold leading-tight tabular-nums text-foreground">{stat.value}</dd>
      </div>
    ))}
  </dl>
);

const SkaterCard = ({
  skater,
  points,
  showDetails,
  season,
}: {
  skater: SkaterGameStats;
  points: GamePoint[];
  showDetails: boolean;
  season?: string;
}) => {
  const { t, percent } = useI18n();
  const stats: Stat[] = [
    { label: t('gamePage.stat.goals'), value: skater.goals, accent: 'bg-[hsl(var(--goal))]' },
    { label: t('gamePage.stat.assists'), value: skater.assists, accent: 'bg-[hsl(var(--assist))]' },
    { label: t('gamePage.stat.points'), value: skater.points },
    { label: t('gamePage.stat.plusMinus'), value: signed(skater.plusMinus) },
    { label: t('gamePage.stat.toi'), value: skater.timeOnIce },
    { label: t('gamePage.stat.shots'), value: skater.shots },
    { label: t('gamePage.stat.hits'), value: skater.hits },
    { label: t('gamePage.stat.blocks'), value: skater.blockedShots },
    { label: t('gamePage.stat.pim'), value: skater.penaltyMinutes },
    { label: t('gamePage.stat.ppGoals'), value: skater.powerPlayGoals },
    { label: t('gamePage.stat.giveaways'), value: skater.giveaways },
    { label: t('gamePage.stat.takeaways'), value: skater.takeaways },
    // The box score has no faceoff counts, so 0% can also mean none taken; only centers get the stat
    ...(skater.position === 'C' ? [{ label: t('gamePage.stat.faceoffs'), value: percent(skater.faceoffPct) }] : []),
    { label: t('gamePage.stat.shifts'), value: skater.shifts },
  ];

  return (
    <TeamTinted teamAbbr={skater.teamAbbr}>
      <PlayerLine
        playerId={skater.playerId}
        name={skater.playerName}
        teamAbbr={skater.teamAbbr}
        number={skater.sweaterNumber}
        position={skater.position}
        season={season}
      />
      {showDetails && (
        <>
          {points.length > 0 && <ScoringPlays points={points} />}
          <StatGrid stats={stats} />
        </>
      )}
    </TeamTinted>
  );
};

// The player's goals and assists in the game, in order, e.g. "G P2 14:30"
const ScoringPlays = ({ points }: { points: GamePoint[] }) => {
  const { t } = useI18n();
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5">
      {points.map((point, index) => {
        const isGoal = point.type === 'goal';
        const period = point.period >= 4 ? t('period.overtimeShort') : t('period.short', { period: point.period });
        return (
          <li key={index} className="flex items-center gap-1.5 rounded-full bg-background/70 py-0.5 pl-0.5 pr-2.5 text-xs text-foreground">
            <span
              aria-hidden="true"
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[0.65rem] font-bold leading-none ${isGoal ? 'bg-[hsl(var(--goal))] text-[hsl(var(--goal-foreground))]' : 'bg-[hsl(var(--assist))] text-[hsl(var(--assist-foreground))]'}`}
            >
              {isGoal ? t('game.goalLetter') : t('game.assistLetter')}
            </span>
            <span className="sr-only">{isGoal ? t('player.goal') : t('player.assist')}, </span>
            <span className="tabular-nums">
              {period} · {point.time}
            </span>
          </li>
        );
      })}
    </ul>
  );
};

const GoalieCard = ({
  goalie,
  teamAbbr,
  showDetails,
  season,
}: {
  goalie: GoaliePerformance;
  teamAbbr: string;
  showDetails: boolean;
  season?: string;
}) => {
  const { t, percent } = useI18n();
  // A backup who dressed but never went in (no shots faced and no ice time)
  const didNotPlay = goalie.shotsAgainst === 0 && (goalie.timeOnIce ? toSeconds(goalie.timeOnIce) === 0 : goalie.saves === 0);
  // Older rows have no decision field; their result says W/L, or OT for everything else
  const decision = goalie.decision !== undefined ? goalie.decision : goalie.result === 'OT' ? null : goalie.result;

  const stats: Stat[] = [
    { label: t('gamePage.stat.saves'), value: goalie.saves },
    { label: t('gamePage.stat.shotsAgainst'), value: goalie.shotsAgainst },
    { label: t('gamePage.stat.savePct'), value: percent(goalie.savePercentage) },
    ...(goalie.goalsAgainst !== undefined ? [{ label: t('gamePage.stat.goalsAgainst'), value: goalie.goalsAgainst }] : []),
    ...(goalie.timeOnIce ? [{ label: t('gamePage.stat.toi'), value: goalie.timeOnIce }] : []),
  ];

  return (
    <TeamTinted teamAbbr={teamAbbr}>
      <PlayerLine
        playerId={goalie.goalieId}
        name={goalie.goalieName}
        teamAbbr={teamAbbr}
        number={goalie.sweaterNumber ?? 0}
        position="G"
        season={season}
      >
        {showDetails && !didNotPlay && decision && (
          <Badge variant={decision === 'W' ? 'default' : 'secondary'} className="shrink-0">
            {t(`gamePage.decision.${decision}`)}
          </Badge>
        )}
      </PlayerLine>
      {didNotPlay ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('gamePage.backup')}</p>
      ) : (
        showDetails && <StatGrid stats={stats} />
      )}
    </TeamTinted>
  );
};

// Swedes on the team who weren't in the lineup. Who sat out isn't a spoiler, so this always shows.
const AbsentList = ({ players, teamAbbr, season }: { players: AbsentPlayer[]; teamAbbr: string; season?: string }) => {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <SubHeading>{t('gamePage.absent')}</SubHeading>
      <ul className="divide-y rounded-lg border">
        {players.map((player) => (
          <li key={player.playerId} className="px-4 py-2.5">
            <PlayerLine
              playerId={player.playerId}
              name={player.playerName}
              teamAbbr={teamAbbr}
              number={player.sweaterNumber}
              position={player.position}
              season={season}
            >
              <Badge variant="outline" className="shrink-0 font-medium">
                {t(player.reason === 'scratched' ? 'gamePage.scratched' : 'gamePage.out')}
              </Badge>
            </PlayerLine>
          </li>
        ))}
      </ul>
      {players.some((p) => p.reason === 'out') && <p className="text-xs text-muted-foreground">{t('gamePage.absentNote')}</p>}
    </div>
  );
};

export default GameDetail;
