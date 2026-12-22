import { useI18n } from '@/i18n';

// The codes the team functions refuse a change with (supabase/migrations/*_fantasy_teams.sql).
// Each has a text under fantasy.errors.
const CODES = new Set([
  'name_invalid',
  'name_length',
  'name_blocked',
  'name_taken',
  'team_exists',
  'roster_size',
  'roster_mix',
  'unknown_player',
  'no_price',
  'over_budget',
  'no_team',
  'not_on_team',
  'wrong_slot',
  'already_on_team',
  'no_swaps_left',
]);

/** The text to show for a refused team change, from its code */
export const useFantasyError = () => {
  const { t } = useI18n();
  return (code: string | null) => t(code && CODES.has(code) ? `fantasy.errors.${code}` : 'fantasy.errors.unknown');
};
