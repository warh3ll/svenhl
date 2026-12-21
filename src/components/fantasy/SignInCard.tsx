import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

// Supabase sends at most one sign-in email a minute to the same address
const RESEND_SECONDS = 60;

// A sign-in link that has expired or was already used comes back with an error in the address
const linkError = () => /(^#|&)error_code=/.test(window.location.hash);

/**
 * Sign-in without a password: the user gets an email with a link and a code. The link signs in
 * the browser it's opened in; the code can be typed here, which helps when the email is read on
 * another device or a mail scanner has already opened the link.
 */
const SignInCard = () => {
  const { t, path } = useI18n();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(() => (linkError() ? t('fantasy.signIn.linkExpired') : null));
  const [wait, setWait] = useState(0);

  // Clear the error from the address once Supabase has read it
  useEffect(() => {
    if (!supabase || !linkError()) return;
    supabase.auth.getSession().then(() => {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    });
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  if (!supabase) return null;
  const client = supabase;

  const send = async (address: string) => {
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.signInWithOtp({
      email: address,
      // Back to this page, in this language
      options: { emailRedirectTo: `${window.location.origin}${path('/fantasy')}` },
    });
    setBusy(false);
    if (error) {
      setMessage(error.status === 429 ? t('fantasy.signIn.tooMany') : t('fantasy.signIn.failed'));
      return;
    }
    setSentTo(address);
    setCode('');
    setWait(RESEND_SECONDS);
  };

  const onSend = (e: FormEvent) => {
    e.preventDefault();
    send(email.trim());
  };

  const onVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!sentTo) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.verifyOtp({ email: sentTo, token: code.replace(/\s/g, ''), type: 'email' });
    setBusy(false);
    // On success the page switches to the account card by itself
    if (error) setMessage(error.status === 429 ? t('fantasy.signIn.tooMany') : t('fantasy.signIn.badCode'));
  };

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>{sentTo ? t('fantasy.signIn.sentTitle') : t('fantasy.signIn.title')}</CardTitle>
        <CardDescription>{sentTo ? t('fantasy.signIn.sent', { email: sentTo }) : t('fantasy.signIn.text')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {sentTo ? (
          <>
            <form onSubmit={onVerify} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="fantasy-code">{t('fantasy.signIn.code')}</Label>
                <Input
                  id="fantasy-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\s*(\d\s*){6,10}"
                  maxLength={14}
                  required
                />
              </div>
              <Button type="submit" disabled={busy}>
                {busy ? t('fantasy.signIn.verifying') : t('fantasy.signIn.verify')}
              </Button>
            </form>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy || wait > 0} onClick={() => send(sentTo)}>
                {wait > 0 ? t('fantasy.signIn.resendIn', { seconds: wait }) : t('fantasy.signIn.resend')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setSentTo(null);
                  setMessage(null);
                }}
              >
                {t('fantasy.signIn.otherEmail')}
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={onSend} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="fantasy-email">{t('fantasy.signIn.email')}</Label>
              <Input
                id="fantasy-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>
            <Button type="submit" disabled={busy}>
              {busy ? t('fantasy.signIn.sending') : t('fantasy.signIn.send')}
            </Button>
          </form>
        )}
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default SignInCard;
