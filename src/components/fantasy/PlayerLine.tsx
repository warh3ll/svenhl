import type { ReactNode } from 'react';
import PlayerHeadshot from '@/components/PlayerHeadshot';
import StatusMark from '@/components/fantasy/StatusMark';
import type { PoolPlayer } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';

interface PlayerLineProps {
  player: PoolPlayer;
  /** Shown under the name, after the position and team */
  detail?: ReactNode;
  /** Shown on the right, such as a price or a button */
  children?: ReactNode;
}

/** A player's headshot, name, position and team, with room for numbers and actions on the right */
const PlayerLine = ({ player, detail, children }: PlayerLineProps) => {
  const { position } = useI18n();
  return (
    <div className="flex items-center gap-3 py-2">
      <PlayerHeadshot playerId={String(player.id)} playerName={player.name} teamAbbr={player.team} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium text-foreground">{player.name}</span>
          <StatusMark player={player} />
        </div>
        <div className="text-xs text-muted-foreground">
          {position(player.position)} · {player.team}
          {detail && <> · {detail}</>}
        </div>
      </div>
      {children}
    </div>
  );
};

export default PlayerLine;
