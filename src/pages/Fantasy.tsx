import { useState } from 'react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SEO from '@/components/SEO';
import AccountCard from '@/components/fantasy/AccountCard';
import SignInCard from '@/components/fantasy/SignInCard';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/hooks/useSession';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

// SVENHL Fantasy (docs/fantasy-plan.md). Step 4: sign-in and the account. The team comes in step 5.
const Fantasy = () => {
  const { t } = useI18n();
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
            <p className="text-muted-foreground">{t('fantasy.comingSoon')}</p>
            {session ? <AccountCard session={session} onDeleted={() => setDeleted(true)} /> : <SignInCard />}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Fantasy;
