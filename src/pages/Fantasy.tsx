import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SEO from '@/components/SEO';
import AccountCard from '@/components/fantasy/AccountCard';
import { useFantasyPoints } from '@/components/fantasy/format';
import SignInCard from '@/components/fantasy/SignInCard';
import TeamBuilder from '@/components/fantasy/TeamBuilder';
import TeamView from '@/components/fantasy/TeamView';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import MaterialIcon from '@/components/ui/material-icon';
import { Skeleton } from '@/components/ui/skeleton';
import { useFantasyNow, useFantasyPool, useMyTeam } from '@/hooks/useFantasy';
import { useSession } from '@/hooks/useSession';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

// The scoring table in the database (supabase/migrations/*_fantasy_points_x20.sql)
const SCORING: [string, number][] = [
  ['goal', 40],
  ['assist', 20],
  ['blockedShot', 4],
  ['penaltyMinute', -5],
  ['win', 40],
  ['shutout', 60],
  ['save', 1],
];

/** The rules in short, for everyone */
const HowItWorks = () => {
  const { t } = useI18n();
  const format = useFantasyPoints();
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="text-lg">{t('fantasy.rules.title')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>{t('fantasy.rules.team')}</li>
          <li>{t('fantasy.rules.budget')}</li>
          <li>{t('fantasy.rules.swaps')}</li>
          <li>{t('fantasy.rules.prices')}</li>
          <li>{t('fantasy.rules.free')}</li>
        </ul>
        <table className="w-full text-sm">
          <caption className="mb-1 text-left font-medium">{t('fantasy.rules.scoring')}</caption>
          <tbody>
            {SCORING.map(([event, points]) => (
              <tr key={event} className="border-b last:border-0">
                <th scope="row" className="py-1 text-left font-normal text-muted-foreground">
                  {t(`fantasy.rules.event.${event}`)}
                </th>
                <td className="py-1 text-right tabular-nums">
                  {points < 0 ? '−' : '+'}
                  {format(Math.abs(points))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
};

/** The signed-in user's team, or the builder until they have one */
const Game = ({ session }: { session: Session }) => {
  const { t } = useI18n();
  const now = useFantasyNow();
  const pool = useFantasyPool(now.data?.season);
  const team = useMyTeam(session.user.id, now.data);

  if (now.error || pool.error || team.error) {
    return (
      <p role="alert" className="text-destructive">
        {t('fantasy.loadFailed')}
      </p>
    );
  }
  if (now.isLoading || pool.isLoading || team.isLoading || !pool.data) {
    return <Skeleton className="h-96 max-w-2xl" />;
  }
  if (!now.data) return <p className="text-muted-foreground">{t('fantasy.noSeason')}</p>;
  if (team.data) return <TeamView now={now.data} team={team.data} pool={pool.data} />;
  if (!pool.data.some((p) => p.price !== null)) return <p className="text-muted-foreground">{t('fantasy.noPrices')}</p>;
  return <TeamBuilder now={now.data} pool={pool.data} />;
};

// SVENHL Fantasy (docs/fantasy-plan.md): sign-in, the team and swaps. The leaderboard has its own page.
const Fantasy = () => {
  const { t, path } = useI18n();
  const { session, loading } = useSession();
  const [deleted, setDeleted] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      <SEO title={t('seo.fantasy.title')} description={t('seo.fantasy.description')} path="/fantasy" />
      <Header />

      <main id="main" tabIndex={-1} className="outline-none container py-8">
        <div className="mb-8">
          <h1 className="mb-2 text-4xl font-bold tracking-tight text-foreground">{t('fantasy.heading')}</h1>
          <p className="text-lg text-muted-foreground">{t('fantasy.intro')}</p>
          {supabase && (
            <Button asChild variant="outline" size="sm" className="mt-4">
              <Link to={path('/fantasy/leaderboard')}>
                <MaterialIcon name="leaderboard" size="sm" />
                {t('fantasy.board.heading')}
              </Link>
            </Button>
          )}
        </div>

        {!supabase ? (
          <p className="text-muted-foreground">{t('fantasy.unavailable')}</p>
        ) : loading ? (
          <Skeleton className="h-48 max-w-md" />
        ) : (
          <div className="space-y-6">
            {deleted && !session && (
              <p role="status" className="text-sm text-muted-foreground">
                {t('fantasy.account.deleted')}
              </p>
            )}
            {session ? (
              <>
                <Game session={session} />
                <HowItWorks />
                <AccountCard session={session} onDeleted={() => setDeleted(true)} />
              </>
            ) : (
              <>
                <SignInCard />
                <HowItWorks />
              </>
            )}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Fantasy;
