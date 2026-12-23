import { useState } from 'react';
import { useFantasyPoints } from '@/components/fantasy/format';
import { Button } from '@/components/ui/button';
import MaterialIcon from '@/components/ui/material-icon';
import type { LeaderboardRow } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

const PAGE = 50;

/** A team's move since the update before the latest one; nothing for a team that wasn't on the board then */
const RankChange = ({ row }: { row: LeaderboardRow }) => {
  const { t } = useI18n();
  if (row.previousRank === null) return null;
  const moved = row.previousRank - row.rank;
  if (moved === 0) {
    return (
      <span className="text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t('fantasy.board.same')}</span>
      </span>
    );
  }
  const up = moved > 0;
  return (
    <span className={cn('flex h-5 items-center leading-none tabular-nums', up ? 'text-[hsl(var(--positive))] dark:text-green-400' : 'text-destructive')}>
      <MaterialIcon name={up ? 'arrow_drop_up' : 'arrow_drop_down'} size="md" className="-mx-1 leading-none" />
      <span aria-hidden="true">{Math.abs(moved)}</span>
      <span className="sr-only">{t(up ? 'fantasy.board.up' : 'fantasy.board.down', { count: Math.abs(moved) })}</span>
    </span>
  );
};

interface LeaderboardTableProps {
  rows: LeaderboardRow[];
  /** The signed-in user's team, highlighted and always shown */
  myTeamId?: string;
  onOpen: (row: LeaderboardRow) => void;
}

/** One leaderboard tab: rank, change, team and points, 50 teams at a time */
const LeaderboardTable = ({ rows, myTeamId, onOpen }: LeaderboardTableProps) => {
  const { t } = useI18n();
  const points = useFantasyPoints();
  const [shown, setShown] = useState(PAGE);

  const mine = rows.findIndex((r) => r.teamId === myTeamId);
  const visible = rows.slice(0, shown);
  // Your own team stays in view, below the others shown
  const extra = mine >= shown ? rows[mine] : null;

  const line = (row: LeaderboardRow) => {
    const own = row.teamId === myTeamId;
    return (
      <tr key={row.teamId} className={cn('border-b last:border-0', own && 'bg-primary/10')}>
        <td className="py-2 pl-3 pr-1 text-right tabular-nums text-muted-foreground">{row.rank}</td>
        <td className="w-10 px-1 py-2 text-sm">
          <RankChange row={row} />
        </td>
        <td className="min-w-0 px-1 py-2">
          <button
            type="button"
            onClick={() => onOpen(row)}
            className={cn('text-left underline-offset-4 hover:underline focus-visible:underline', own && 'font-semibold')}
          >
            {row.name}
          </button>
          {own && <span className="ml-2 whitespace-nowrap text-xs text-muted-foreground">{t('fantasy.board.yours')}</span>}
        </td>
        <td className="py-2 pl-1 pr-3 text-right font-medium tabular-nums">{points(row.points)}</td>
      </tr>
    );
  };

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-12 py-2 pl-3 pr-1 text-right font-medium">
                {t('fantasy.board.col.rank')}
              </th>
              <th scope="col" className="px-1 py-2 text-left font-medium">
                <span className="sr-only">{t('fantasy.board.col.change')}</span>
              </th>
              <th scope="col" className="px-1 py-2 text-left font-medium">
                {t('fantasy.board.col.team')}
              </th>
              <th scope="col" className="py-2 pl-1 pr-3 text-right font-medium">
                {t('fantasy.board.col.points')}
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map(line)}
            {extra && (
              <>
                <tr aria-hidden="true" className="border-b">
                  <td colSpan={4} className="py-1 text-center text-muted-foreground">
                    …
                  </td>
                </tr>
                {line(extra)}
              </>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > shown && (
        <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
          {t('fantasy.board.showMore')}
        </Button>
      )}
    </div>
  );
};

export default LeaderboardTable;
