import { useState } from 'react';
import { Link } from 'react-router-dom';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SEO from '@/components/SEO';
import LeaderboardTable from '@/components/fantasy/LeaderboardTable';
import TeamSheet from '@/components/fantasy/TeamSheet';
import { Button } from '@/components/ui/button';
import MaterialIcon from '@/components/ui/material-icon';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useFantasyNow, useLeaderboard, useMyTeam, type Board, type FantasyNow, type Leaderboard } from '@/hooks/useFantasy';
import { useSession } from '@/hooks/useSession';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

/** Both tabs, the signed-in user's team highlighted, and a side panel for any team */
const Boards = ({ now }: { now: FantasyNow }) => {
  const { t, path, locale } = useI18n();
  const { session, loading } = useSession();
  const boards: Record<Board, ReturnType<typeof useLeaderboard>> = {
    season: useLeaderboard(now.season, 'season'),
    week: useLeaderboard(now.season, 'week'),
  };
  const myTeam = useMyTeam(session?.user.id ?? '', session ? now : undefined);
  const [tab, setTab] = useState<Board>('season');
  const [teamId, setTeamId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  if (boards.season.error || boards.week.error) {
    return (
      <p role="alert" className="text-destructive">
        {t('fantasy.loadFailed')}
      </p>
    );
  }
  if (!boards.season.data || !boards.week.data) return <Skeleton className="h-96 max-w-2xl" />;

  const time = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const weekStart = new Date(now.weekStart).toLocaleDateString(locale, { day: 'numeric', month: 'long', timeZone: 'Europe/Stockholm' });
  const rowOf = (board: Leaderboard | undefined) => board?.rows.find((r) => r.teamId === teamId);
  const hasTeam = Boolean(myTeam.data);

  const tabBody = (board: Board) => {
    const data = boards[board].data!;
    return (
      <div className="space-y-3">
        {board === 'week' && <p className="text-sm text-muted-foreground">{t('fantasy.board.weekNote', { date: weekStart })}</p>}
        {data.rows.length === 0 ? (
          <p className="text-muted-foreground">{t('fantasy.board.empty')}</p>
        ) : (
          <LeaderboardTable
            rows={data.rows}
            myTeamId={myTeam.data?.id}
            onOpen={(row) => {
              setTeamId(row.teamId);
              setOpen(true);
            }}
          />
        )}
        {data.updatedAt && <p className="text-xs text-muted-foreground">{t('fantasy.board.updated', { time: time(data.updatedAt) })}</p>}
      </div>
    );
  };

  return (
    <div className="max-w-2xl space-y-6">
      {!loading && !hasTeam && !myTeam.isLoading && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-4">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t('fantasy.board.joinText')}</p>
          <Button asChild size="sm">
            <Link to={path('/fantasy')}>{t('fantasy.board.join')}</Link>
          </Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={(value) => setTab(value as Board)}>
        <TabsList>
          <TabsTrigger value="season">{t('fantasy.board.season')}</TabsTrigger>
          <TabsTrigger value="week">{t('fantasy.board.week')}</TabsTrigger>
        </TabsList>
        <TabsContent value="season" className="mt-4">
          {tabBody('season')}
        </TabsContent>
        <TabsContent value="week" className="mt-4">
          {tabBody('week')}
        </TabsContent>
      </Tabs>

      <TeamSheet
        open={open}
        onOpenChange={setOpen}
        season={now.season}
        teamId={teamId}
        seasonRow={rowOf(boards.season.data)}
        weekRow={rowOf(boards.week.data)}
      />
    </div>
  );
};

// SVENHL Fantasy's leaderboard (docs/fantasy-plan.md, step 6)
const FantasyLeaderboard = () => {
  const { t, path } = useI18n();
  const now = useFantasyNow();

  return (
    <div className="min-h-screen bg-background">
      <SEO title={t('seo.fantasyLeaderboard.title')} description={t('seo.fantasyLeaderboard.description')} path="/fantasy/leaderboard" />
      <Header />

      <main id="main" tabIndex={-1} className="outline-none container py-8">
        <div className="mb-8">
          <Link
            to={path('/fantasy')}
            className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            <MaterialIcon name="arrow_back" size="sm" />
            {t('fantasy.board.back')}
          </Link>
          <h1 className="mb-2 text-4xl font-bold tracking-tight text-foreground">{t('fantasy.board.heading')}</h1>
          <p className="text-lg text-muted-foreground">{t('fantasy.board.intro')}</p>
        </div>

        {!supabase ? (
          <p className="text-muted-foreground">{t('fantasy.unavailable')}</p>
        ) : now.error ? (
          <p role="alert" className="text-destructive">
            {t('fantasy.loadFailed')}
          </p>
        ) : now.isLoading ? (
          <Skeleton className="h-96 max-w-2xl" />
        ) : !now.data ? (
          <p className="text-muted-foreground">{t('fantasy.noSeason')}</p>
        ) : (
          <Boards now={now.data} />
        )}
      </main>

      <Footer />
    </div>
  );
};

export default FantasyLeaderboard;
