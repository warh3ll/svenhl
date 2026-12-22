import { useMemo, useState } from 'react';
import { useFantasyPoints } from '@/components/fantasy/format';
import PlayerLine from '@/components/fantasy/PlayerLine';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { PoolPlayer, Slot } from '@/hooks/useFantasy';
import { useI18n } from '@/i18n';

interface PlayerPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slot: Slot;
  players: PoolPlayer[];
  /** Players already on the team, who can't be picked again */
  excluded: Set<number>;
  /** The most the team can spend on this player */
  coins: number;
  title: string;
  onPick: (player: PoolPlayer) => void;
}

type Sort = 'price' | 'points';

/** A list of the players for one position, to search and sort, with the ones the team can afford */
const PlayerPicker = ({ open, onOpenChange, slot, players, excluded, coins, title, onPick }: PlayerPickerProps) => {
  const { t } = useI18n();
  const points = useFantasyPoints();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('price');

  const list = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return players
      .filter((p) => p.slot === slot && !excluded.has(p.id) && p.price !== null)
      .filter((p) => words.every((w) => p.name.toLowerCase().includes(w) || p.team.toLowerCase() === w))
      .sort((a, b) => (sort === 'price' ? b.price! - a.price! : b.points - a.points) || a.name.localeCompare(b.name));
  }, [players, slot, excluded, search, sort]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col gap-3">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('fantasy.picker.coins', { coins })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('fantasy.picker.search')}
            aria-label={t('fantasy.picker.search')}
            className="min-w-0 flex-1"
          />
          <ToggleGroup
            type="single"
            value={sort}
            onValueChange={(value) => value && setSort(value as Sort)}
            aria-label={t('fantasy.picker.sort')}
            size="sm"
            variant="outline"
          >
            <ToggleGroupItem value="price">{t('fantasy.picker.byPrice')}</ToggleGroupItem>
            <ToggleGroupItem value="points">{t('fantasy.picker.byPoints')}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <ul className="-mx-2 min-h-0 flex-1 divide-y overflow-y-auto px-2">
          {list.map((p) => {
            const affordable = p.price! <= coins;
            return (
              <li key={p.id}>
                <PlayerLine
                  player={p}
                  detail={t('fantasy.picker.stats', { points: points(p.points), count: p.games })}
                >
                  <Button
                    size="sm"
                    variant={affordable ? 'default' : 'outline'}
                    disabled={!affordable}
                    onClick={() => onPick(p)}
                    aria-label={t(affordable ? 'fantasy.picker.pick' : 'fantasy.picker.tooExpensive', { name: p.name, price: p.price! })}
                    className="min-w-[5.5rem] shrink-0 tabular-nums"
                  >
                    {t('fantasy.coins', { coins: p.price! })}
                  </Button>
                </PlayerLine>
              </li>
            );
          })}
          {list.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">{t('fantasy.picker.none')}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
};

export default PlayerPicker;
