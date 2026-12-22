import MaterialIcon from '@/components/ui/material-icon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { PoolPlayer } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';

/**
 * An injury icon for a player who is out, or a small "scratched" label for a healthy scratch.
 * Hovering or tapping it explains what that means for the team. Nothing for a player who plays.
 */
const StatusMark = ({ player }: { player: Pick<PoolPlayer, 'status' | 'outSince' | 'name'> }) => {
  const { t, locale } = useI18n();
  if (player.status === 'playing') return null;

  const since = player.outSince
    ? new Date(player.outSince).toLocaleDateString(locale, { day: 'numeric', month: 'long', timeZone: 'Europe/Stockholm' })
    : '';
  const out = player.status === 'out';
  const label = t(out ? 'fantasy.status.out' : 'fantasy.status.scratched');

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={
            out
              ? 'inline-flex shrink-0 items-center rounded text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              : 'inline-flex shrink-0 items-center rounded border px-1.5 text-[11px] font-medium uppercase leading-5 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
          }
          aria-label={`${label}: ${player.name}`}
          title={label}
        >
          {out ? <MaterialIcon name="personal_injury" size="sm" /> : label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 text-sm" collisionPadding={16}>
        <p className="font-medium">{label}</p>
        <p className="mt-1 text-muted-foreground">{t('fantasy.status.explain', { name: player.name, date: since })}</p>
      </PopoverContent>
    </Popover>
  );
};

export default StatusMark;
