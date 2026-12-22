import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import PlayerLine from '@/components/fantasy/PlayerLine';
import PlayerPicker from '@/components/fantasy/PlayerPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import MaterialIcon from '@/components/ui/material-icon';
import { fantasyErrorCode, fantasyKeys, ROSTER, type FantasyNow, type PoolPlayer } from '@/hooks/useFantasy';
import { tidyName } from '@/components/fantasy/format';
import { useFantasyError } from '@/components/fantasy/useFantasyError';
import { useI18n } from '@/i18n';
import { supabase } from '@/lib/supabase';

interface TeamBuilderProps {
  now: FantasyNow;
  pool: PoolPlayer[];
}

/** The first build: a name and six players within the budget. Building is free. */
const TeamBuilder = ({ now, pool }: TeamBuilderProps) => {
  const { t } = useI18n();
  const errorText = useFantasyError();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<(PoolPlayer | null)[]>(() => ROSTER.map(() => null));
  const [picking, setPicking] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const spent = chosen.reduce((sum, p) => sum + (p?.price ?? 0), 0);
  const left = now.budget - spent;
  const excluded = useMemo(() => new Set(chosen.filter(Boolean).map((p) => p!.id)), [chosen]);
  const cleanName = tidyName(name);
  const nameOk = cleanName.length >= 3 && cleanName.length <= 30;
  const ready = nameOk && chosen.every(Boolean) && left >= 0;

  const setPlace = (index: number, player: PoolPlayer | null) =>
    setChosen((current) => current.map((p, i) => (i === index ? player : p)));

  const save = async () => {
    if (!supabase || !ready) return;
    setSaving(true);
    setError(null);
    const { error } = await supabase.rpc('create_team', { team_name: cleanName, players: chosen.map((p) => p!.id) });
    if (error) {
      setSaving(false);
      setError(errorText(fantasyErrorCode(error)));
      // Prices may have changed since the page loaded
      if (fantasyErrorCode(error) === 'over_budget') queryClient.invalidateQueries({ queryKey: fantasyKeys.all });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: fantasyKeys.all });
    setSaving(false);
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle>{t('fantasy.build.title')}</CardTitle>
        <CardDescription>{t('fantasy.build.text', { budget: now.budget })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 px-4 sm:px-6">
        <div className="space-y-2">
          <Label htmlFor="team-name">{t('fantasy.team.name')}</Label>
          <Input
            id="team-name"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            aria-describedby="team-name-help"
            autoComplete="off"
          />
          <p id="team-name-help" className="text-xs text-muted-foreground">
            {t('fantasy.team.nameHelp')}
          </p>
        </div>

        <ul className="divide-y rounded-md border px-2 sm:px-3">
          {ROSTER.map((slot, index) => {
            const player = chosen[index];
            return (
              <li key={index}>
                {player ? (
                  <PlayerLine player={player}>
                    <span className="shrink-0 text-right text-sm tabular-nums">{t('fantasy.coins', { coins: player.price! })}</span>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setPlace(index, null)}
                      aria-label={t('fantasy.build.remove', { name: player.name })}
                    >
                      <MaterialIcon name="close" size="md" />
                    </Button>
                  </PlayerLine>
                ) : (
                  <div className="flex items-center gap-3 py-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                      {t(`fantasy.slot.short.${slot}`)}
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setPicking(index)}>
                      {t(`fantasy.build.pick.${slot}`)}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <p className={left < 0 ? 'font-medium text-destructive' : 'font-medium'} aria-live="polite">
          {left < 0 ? t('fantasy.build.over', { coins: -left }) : t('fantasy.build.left', { coins: left })}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
      <CardFooter className="px-4 sm:px-6">
        <Button onClick={save} disabled={!ready || saving}>
          {saving ? t('fantasy.build.saving') : t('fantasy.build.save')}
        </Button>
      </CardFooter>

      {picking !== null && (
        <PlayerPicker
          open
          onOpenChange={(open) => !open && setPicking(null)}
          slot={ROSTER[picking]}
          players={pool}
          excluded={excluded}
          coins={left + (chosen[picking]?.price ?? 0)}
          title={t(`fantasy.build.pick.${ROSTER[picking]}`)}
          onPick={(player) => {
            setPlace(picking, player);
            setPicking(null);
          }}
        />
      )}
    </Card>
  );
};

export default TeamBuilder;
