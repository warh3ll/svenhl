import { useI18n } from '@/i18n';

/** Fantasy points with up to two decimals: saves are worth 0.05 */
export const useFantasyPoints = () => {
  const { locale } = useI18n();
  return (points: number) => points.toLocaleString(locale, { maximumFractionDigits: 2 });
};

/** A team name tidied as the database does it: trimmed, with single spaces */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, ' ');
