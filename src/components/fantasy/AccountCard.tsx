import { useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

interface AccountCardProps {
  session: Session;
  /** Called after the account has been deleted and the browser signed out */
  onDeleted: () => void;
}

/** The signed-in user's own account: their email (shown only to them), sign-out and deletion. */
const AccountCard = ({ session, onDeleted }: AccountCardProps) => {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!supabase) return null;
  const client = supabase;

  const signOut = async () => {
    setBusy(true);
    await client.auth.signOut();
    setBusy(false);
  };

  const deleteAccount = async () => {
    setBusy(true);
    setMessage(null);
    const { error } = await client.rpc('delete_my_account');
    if (error) {
      setBusy(false);
      setMessage(t('fantasy.account.deleteFailed'));
      return;
    }
    // The account is gone, so only this browser's copy of the session is left to clear
    await client.auth.signOut({ scope: 'local' });
    setBusy(false);
    onDeleted();
  };

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>{t('fantasy.account.title')}</CardTitle>
        <CardDescription>{t('fantasy.account.signedInAs', { email: session.user.email ?? '' })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('fantasy.account.privacy')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={signOut}>
            {t('fantasy.account.signOut')}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={busy}>
                {t('fantasy.account.delete')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('fantasy.account.deleteTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('fantasy.account.deleteText')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('fantasy.account.deleteCancel')}</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={deleteAccount}
                >
                  {t('fantasy.account.deleteConfirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default AccountCard;
