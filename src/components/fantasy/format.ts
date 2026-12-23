import type { PoolPlayer, Slot } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';

/** Fantasy points: every scoring value is a whole number, so these are too */
export const useFantasyPoints = () => {
  const { locale } = useI18n();
  return (points: number) => points.toLocaleString(locale, { maximumFractionDigits: 0 });
};

/** A stand-in for a player who has left the pool, from what a pick knows */
export const stubPlayer = (id: number, slot: Slot): PoolPlayer => ({
  id,
  slot,
  team: '',
  status: 'playing',
  outSince: null,
  price: null,
  games: 0,
  points: 0,
  name: `#${id}`,
  position: slot,
});

/** A team name tidied as the database does it: trimmed, with single spaces */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, ' ');
