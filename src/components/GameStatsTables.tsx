import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AbsentPlayer, GamePoint, GoaliePerformance, SkaterGameStats } from '@/types/nhl';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import MaterialIcon from '@/components/ui/material-icon';
import TeamLogo from '@/components/TeamLogo';
import PlayerHeadshot from '@/components/PlayerHeadshot';
import { getTeamColor } from '@/lib/teamColors';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

// "17:18" -> seconds, for sorting by ice time
const toSeconds = (toi: string) => {
  const [minutes, seconds] = toi.split(':').map(Number);
  return (minutes || 0) * 60 + (seconds || 0);
};

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

type SortDirection = 'asc' | 'desc';

type Column<Row> = {
  key: string;
  // Short header shown in the table, long name for the tooltip and screen readers
  short: string;
  long?: string;
  // Small goal blue / assist yellow bar in the header, like the G/A colors elsewhere
  accent?: string;
  sortValue?: (row: Row) => number | string;
  render: (row: Row) => React.ReactNode;
  className?: string;
};

// Sorting the way the Statistics tables do it: click a header, click again to flip the direction
function useSort<Row>(rows: Row[], columns: Column<Row>[], initialKey: string | null, fallback: (a: Row, b: Row) => number) {
  const [sortKey, setSortKey] = useState<string | null>(initialKey);
  const [direction, setDirection] = useState<SortDirection>('desc');

  const sorted = useMemo(() => {
    const column = columns.find((c) => c.key === sortKey);
    if (!column?.sortValue) return [...rows].sort(fallback);
    const value = column.sortValue;
    return [...rows].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      const diff = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : (av as number) - (bv as number);
      return (direction === 'asc' ? diff : -diff) || fallback(a, b);
    });
  }, [rows, columns, sortKey, direction, fallback]);

  const toggle = (key: string) => {
    if (key === sortKey) setDirection(direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortKey(key);
      setDirection(key === 'name' || key === 'team' ? 'asc' : 'desc');
    }
  };

  return { sorted, sortKey, direction, toggle };
}

// The player column stays put while the numbers scroll sideways on a phone
const stickyCell = 'sticky left-0 z-10 bg-card group-hover:bg-muted';

function StatsTable<Row>({
  label,
  rows,
  columns,
  rowKey,
  playerCell,
  sortable,
  initialSort,
  fallbackSort,
  fullRow,
}: {
  label: string;
  rows: Row[];
  columns: Column<Row>[];
  rowKey: (row: Row) => string;
  playerCell: (row: Row) => React.ReactNode;
  sortable: boolean;
  initialSort: string | null;
  fallbackSort: (a: Row, b: Row) => number;
  // Replaces the stat cells with one cell, e.g. "Backup, didn't play"
  fullRow?: (row: Row) => React.ReactNode | null;
}) {
  const { t } = useI18n();
  const { sorted, sortKey, direction, toggle } = useSort(rows, columns, sortable ? initialSort : null, fallbackSort);

  const header = (column: Column<Row>) => {
    const text = (
      <>
        {column.accent && <span aria-hidden="true" className={`h-1 w-2.5 shrink-0 rounded-full ${column.accent}`} />}
        {column.long ? (
          <abbr title={column.long} className="no-underline">
            <span aria-hidden="true">{column.short}</span>
            <span className="sr-only">{column.long}</span>
          </abbr>
        ) : (
          column.short
        )}
      </>
    );
    if (!sortable || !column.sortValue) {
      return (
        <TableHead key={column.key} className={cn('whitespace-nowrap px-2.5', column.className)}>
          <span className="flex items-center gap-1">{text}</span>
        </TableHead>
      );
    }
    const active = sortKey === column.key;
    return (
      <TableHead
        key={column.key}
        className={cn('p-0', column.className)}
        aria-sort={!active ? 'none' : direction === 'asc' ? 'ascending' : 'descending'}
      >
        <button
          type="button"
          onClick={() => toggle(column.key)}
          className="group/sort flex h-12 w-full select-none items-center gap-0.5 whitespace-nowrap px-2.5 font-medium transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {text}
          <MaterialIcon
            name={!active ? 'swap_vert' : direction === 'asc' ? 'arrow_upward' : 'arrow_downward'}
            size="sm"
            className={active ? undefined : 'opacity-0 group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50'}
          />
        </button>
      </TableHead>
    );
  };

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <Table aria-label={label}>
        <TableHeader>
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableHead className="sticky left-0 z-10 min-w-[140px] bg-card bg-[linear-gradient(hsl(var(--muted)/0.3),hsl(var(--muted)/0.3))] px-3 sm:px-4 sm:min-w-[220px]">
              {t('table.player')}
            </TableHead>
            {columns.map(header)}
          </TableRow>
        </TableHeader>
        <TableBody className="tabular-nums">
          {sorted.map((row) => {
            const replacement = fullRow?.(row);
            return (
              <TableRow key={rowKey(row)} className="group hover:bg-muted">
                <TableCell className={cn(stickyCell, 'px-3 py-3 sm:px-4')}>{playerCell(row)}</TableCell>
                {replacement ? (
                  <TableCell colSpan={columns.length} className="px-2.5 py-3 text-muted-foreground">
                    {replacement}
                  </TableCell>
                ) : (
                  columns.map((column) => (
                    <TableCell key={column.key} className={cn('whitespace-nowrap px-2.5 py-3', column.className)}>
                      {column.render(row)}
                    </TableCell>
                  ))
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

// Headshot with a team-color stripe, name linking to the player page, and "#20 · Left wing" under it
const PlayerName = ({
  playerId,
  name,
  teamAbbr,
  number,
  positionCode,
  season,
  children,
}: {
  playerId: string;
  name: string;
  teamAbbr: string;
  number?: number;
  positionCode: string;
  season?: string;
  children?: React.ReactNode;
}) => {
  const { t, path, position } = useI18n();
  return (
    <div className="flex items-center gap-2.5 sm:gap-3">
      <span aria-hidden="true" className="h-10 w-1 shrink-0 rounded-full" style={{ backgroundColor: getTeamColor(teamAbbr).main }} />
      {/* Phones skip the headshot so more numbers fit next to the name */}
      <PlayerHeadshot playerId={playerId} playerName={name} teamAbbr={teamAbbr} season={season} size="sm" className="hidden shrink-0 sm:flex" />
      <div className="min-w-0 max-w-[8.5rem] sm:max-w-none">
        <Link to={path(`/player/${playerId}`)} className="font-semibold text-foreground transition-colors hover:text-primary">
          {name}
        </Link>
        <p className="text-xs text-muted-foreground">
          {number ? `#${number} · ` : ''}
          <span className="sm:hidden">{position(positionCode)}</span>
          <span className="hidden sm:inline">{t(`position.${positionCode}`)}</span>
          {/* The Team column is hidden on phones, so the team goes here */}
          <span className="sm:hidden"> · {teamAbbr}</span>
        </p>
        {children}
      </div>
    </div>
  );
};

const TeamCell = ({ abbr }: { abbr: string }) => (
  <div className="flex min-w-max items-center gap-2">
    <TeamLogo teamAbbr={abbr} size="sm" className="shrink-0" />
    <span className="font-medium">{abbr}</span>
  </div>
);

// The player's goals and assists in the game, in order, e.g. "G P2 · 14:30"
const ScoringPlays = ({ points }: { points: GamePoint[] }) => {
  const { t } = useI18n();
  if (points.length === 0) return null;
  return (
    <ul className="mt-1.5 flex flex-wrap gap-1">
      {points.map((point, index) => {
        const isGoal = point.type === 'goal';
        const period = point.period >= 4 ? t('period.overtimeShort') : t('period.short', { period: point.period });
        return (
          <li key={index} className="flex items-center gap-1 whitespace-nowrap rounded-full bg-muted py-0.5 pl-0.5 pr-2 text-xs text-foreground">
            <span
              aria-hidden="true"
              className={`flex h-4 w-4 items-center justify-center rounded-full text-[0.6rem] font-bold leading-none ${isGoal ? 'bg-[hsl(var(--goal))] text-[hsl(var(--goal-foreground))]' : 'bg-[hsl(var(--assist))] text-[hsl(var(--assist-foreground))]'}`}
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

// Away team first, then home, like the scoreboard
const teamRank = (order: string[], abbr: string) => {
  const index = order.indexOf(abbr);
  return index === -1 ? order.length : index;
};

const byTeamThenName = <Row,>(order: string[], team: (r: Row) => string, name: (r: Row) => string) => (a: Row, b: Row) =>
  teamRank(order, team(a)) - teamRank(order, team(b)) || name(a).localeCompare(name(b));

// Most points first, then goals, then ice time
const bySkaterImpact = (a: SkaterGameStats, b: SkaterGameStats) =>
  b.points - a.points || b.goals - a.goals || toSeconds(b.timeOnIce) - toSeconds(a.timeOnIce);

export const SkaterTable = ({
  skaters,
  points,
  showDetails,
  season,
  teamOrder,
}: {
  skaters: SkaterGameStats[];
  points: GamePoint[];
  showDetails: boolean;
  season?: string;
  teamOrder: string[];
}) => {
  const { t, percent } = useI18n();

  const columns = useMemo<Column<SkaterGameStats>[]>(() => {
    const base: Column<SkaterGameStats>[] = [
      { key: 'team', short: t('table.team'), sortValue: (s) => s.teamAbbr, render: (s) => <TeamCell abbr={s.teamAbbr} />, className: 'hidden pr-5 sm:table-cell' },
    ];
    if (!showDetails) return base;
    return [
      ...base,
      { key: 'goals', short: t('stat.g'), long: t('gamePage.stat.goals'), accent: 'bg-[hsl(var(--goal))]', sortValue: (s) => s.goals, render: (s) => s.goals, className: 'font-semibold' },
      { key: 'assists', short: t('stat.a'), long: t('gamePage.stat.assists'), accent: 'bg-[hsl(var(--assist))]', sortValue: (s) => s.assists, render: (s) => s.assists, className: 'font-semibold' },
      { key: 'points', short: t('stat.p'), long: t('gamePage.stat.points'), sortValue: (s) => s.points, render: (s) => s.points, className: 'font-bold text-primary' },
      {
        key: 'plusMinus',
        short: t('stat.plusMinus'),
        sortValue: (s) => s.plusMinus,
        render: (s) => (
          <span className={s.plusMinus > 0 ? 'text-[hsl(var(--positive))]' : s.plusMinus < 0 ? 'text-destructive' : undefined}>{signed(s.plusMinus)}</span>
        ),
      },
      { key: 'toi', short: t('gamePage.col.toi'), long: t('gamePage.col.toiLong'), sortValue: (s) => toSeconds(s.timeOnIce), render: (s) => s.timeOnIce },
      { key: 'shots', short: t('stat.s'), long: t('gamePage.stat.shots'), sortValue: (s) => s.shots, render: (s) => s.shots },
      { key: 'hits', short: t('gamePage.col.hits'), long: t('gamePage.stat.hits'), sortValue: (s) => s.hits, render: (s) => s.hits },
      { key: 'blocks', short: t('gamePage.col.blocks'), long: t('gamePage.stat.blocks'), sortValue: (s) => s.blockedShots, render: (s) => s.blockedShots },
      { key: 'pim', short: t('stat.pim'), long: t('gamePage.col.pimLong'), sortValue: (s) => s.penaltyMinutes, render: (s) => s.penaltyMinutes },
      { key: 'ppg', short: t('stat.ppg'), long: t('gamePage.stat.ppGoals'), sortValue: (s) => s.powerPlayGoals, render: (s) => s.powerPlayGoals },
      { key: 'giveaways', short: t('gamePage.col.giveaways'), long: t('gamePage.stat.giveaways'), sortValue: (s) => s.giveaways, render: (s) => s.giveaways },
      { key: 'takeaways', short: t('gamePage.col.takeaways'), long: t('gamePage.stat.takeaways'), sortValue: (s) => s.takeaways, render: (s) => s.takeaways },
      // The box score has no faceoff counts, so 0% can also mean none taken; only centers get the stat
      {
        key: 'faceoffs',
        short: t('gamePage.col.faceoffs'),
        long: t('gamePage.stat.faceoffs'),
        sortValue: (s) => (s.position === 'C' ? s.faceoffPct : -1),
        render: (s) => (s.position === 'C' ? percent(s.faceoffPct) : <span className="text-muted-foreground">–</span>),
      },
      { key: 'shifts', short: t('gamePage.col.shifts'), long: t('gamePage.stat.shifts'), sortValue: (s) => s.shifts, render: (s) => s.shifts },
    ];
  }, [t, percent, showDetails]);

  // With scores hidden, a points order would give the result away, so it's by team and name
  const fallback = useMemo(
    () => (showDetails ? bySkaterImpact : byTeamThenName<SkaterGameStats>(teamOrder, (s) => s.teamAbbr, (s) => s.playerName)),
    [showDetails, teamOrder],
  );

  return (
    <StatsTable
      label={t('gamePage.skaters')}
      rows={skaters}
      columns={columns}
      rowKey={(s) => s.playerId}
      sortable={showDetails}
      initialSort={null}
      fallbackSort={fallback}
      playerCell={(s) => (
        <PlayerName playerId={s.playerId} name={s.playerName} teamAbbr={s.teamAbbr} number={s.sweaterNumber} positionCode={s.position} season={season}>
          {showDetails && <ScoringPlays points={points.filter((p) => p.playerId === s.playerId)} />}
        </PlayerName>
      )}
    />
  );
};

// A backup who dressed but never went in (no shots faced and no ice time)
const didNotPlay = (g: GoaliePerformance) => g.shotsAgainst === 0 && (g.timeOnIce ? toSeconds(g.timeOnIce) === 0 : g.saves === 0);
// Older rows have no decision field; their result says W/L, or OT for everything else
const decisionOf = (g: GoaliePerformance) => (g.decision !== undefined ? g.decision : g.result === 'OT' ? null : g.result);

export const GoalieTable = ({
  goalies,
  points = [],
  showDetails,
  season,
  teamOrder,
}: {
  goalies: GoaliePerformance[];
  // The game's Swedish scoring plays; on the rare night a goalie scores or assists, his show under his name
  points?: GamePoint[];
  showDetails: boolean;
  season?: string;
  teamOrder: string[];
}) => {
  const { t, percent } = useI18n();
  const hasGoalsAgainst = goalies.some((g) => g.goalsAgainst !== undefined);
  const hasToi = goalies.some((g) => g.timeOnIce);

  const columns = useMemo<Column<GoaliePerformance>[]>(() => {
    const base: Column<GoaliePerformance>[] = [
      { key: 'team', short: t('table.team'), sortValue: (g) => g.team, render: (g) => <TeamCell abbr={g.team} />, className: 'hidden pr-5 sm:table-cell' },
    ];
    if (!showDetails) return base;
    return [
      ...base,
      {
        key: 'decision',
        short: t('gamePage.col.decision'),
        render: (g) => {
          const decision = decisionOf(g);
          return decision ? (
            <Badge variant={decision === 'W' ? 'default' : 'secondary'}>{t(`gamePage.decision.${decision}`)}</Badge>
          ) : (
            <span className="text-muted-foreground">–</span>
          );
        },
      },
      { key: 'saves', short: t('stat.sv'), long: t('gamePage.stat.saves'), sortValue: (g) => g.saves, render: (g) => g.saves },
      { key: 'shotsAgainst', short: t('stat.sa'), long: t('gamePage.stat.shotsAgainst'), sortValue: (g) => g.shotsAgainst, render: (g) => g.shotsAgainst },
      { key: 'savePct', short: t('stat.svPct'), long: t('gamePage.stat.savePct'), sortValue: (g) => g.savePercentage, render: (g) => percent(g.savePercentage), className: 'font-bold text-primary' },
      ...(hasGoalsAgainst
        ? [{ key: 'ga', short: t('gamePage.col.goalsAgainst'), long: t('gamePage.stat.goalsAgainst'), sortValue: (g: GoaliePerformance) => g.goalsAgainst ?? 0, render: (g: GoaliePerformance) => g.goalsAgainst ?? '–' }]
        : []),
      ...(hasToi
        ? [{ key: 'toi', short: t('gamePage.col.toi'), long: t('gamePage.col.toiLong'), sortValue: (g: GoaliePerformance) => toSeconds(g.timeOnIce ?? '0:00'), render: (g: GoaliePerformance) => g.timeOnIce ?? '–' }]
        : []),
    ];
  }, [t, percent, showDetails, hasGoalsAgainst, hasToi]);

  // Goalies who played first, backups last
  const fallback = useMemo(
    () => (a: GoaliePerformance, b: GoaliePerformance) =>
      Number(didNotPlay(a)) - Number(didNotPlay(b)) ||
      teamRank(teamOrder, a.team) - teamRank(teamOrder, b.team) ||
      a.goalieName.localeCompare(b.goalieName),
    [teamOrder],
  );

  return (
    <StatsTable
      label={t('gamePage.goalies')}
      rows={goalies}
      columns={columns}
      rowKey={(g) => g.goalieId}
      sortable={showDetails}
      initialSort={null}
      fallbackSort={fallback}
      fullRow={(g) => (showDetails && didNotPlay(g) ? t('gamePage.backup') : null)}
      playerCell={(g) => (
        <PlayerName playerId={g.goalieId} name={g.goalieName} teamAbbr={g.team} number={g.sweaterNumber} positionCode="G" season={season}>
          {!showDetails && didNotPlay(g) && <p className="text-xs text-muted-foreground">{t('gamePage.backup')}</p>}
          {showDetails && <ScoringPlays points={points.filter((p) => p.playerId === g.goalieId)} />}
        </PlayerName>
      )}
    />
  );
};

// Swedes on either team who weren't in the lineup. Who sat out isn't a spoiler, so this always shows.
export const AbsentTable = ({ players, season, teamOrder }: { players: AbsentPlayer[]; season?: string; teamOrder: string[] }) => {
  const { t } = useI18n();
  const columns: Column<AbsentPlayer>[] = [
    { key: 'team', short: t('table.team'), render: (p) => <TeamCell abbr={p.teamAbbr} />, className: 'hidden sm:table-cell' },
    {
      key: 'reason',
      short: t('gamePage.col.reason'),
      render: (p) => (
        <Badge variant="outline" className="font-medium">
          {t(p.reason === 'scratched' ? 'gamePage.scratched' : 'gamePage.out')}
        </Badge>
      ),
    },
  ];
  return (
    <StatsTable
      label={t('gamePage.absent')}
      rows={players}
      columns={columns}
      rowKey={(p) => p.playerId}
      sortable={false}
      initialSort={null}
      fallbackSort={byTeamThenName<AbsentPlayer>(teamOrder, (p) => p.teamAbbr, (p) => p.playerName)}
      playerCell={(p) => (
        <PlayerName playerId={p.playerId} name={p.playerName} teamAbbr={p.teamAbbr} number={p.sweaterNumber} positionCode={p.position} season={season} />
      )}
    />
  );
};
