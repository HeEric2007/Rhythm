import { levelAt } from '../game/xp.ts';
import { ACHIEVEMENTS, isEarned, type AchievementId } from './achievements.ts';
import { getProgress, type Progress } from './progress.ts';

/** Looks that are earned by playing. Everything not in UNLOCKS is free, for ever. */
export type UnlockKind = 'theme' | 'skin' | 'effect';

export interface Unlock {
  kind: UnlockKind;
  id: string;
  name: string;
  needs: { level: number } | { achievement: AchievementId };
}

/** The first one comes within about three songs, the last one after some weeks. */
export const UNLOCKS: readonly Unlock[] = [
  { kind: 'theme', id: 'Neon', name: 'Neon', needs: { level: 3 } },
  { kind: 'effect', id: 'petals', name: 'Petals', needs: { level: 6 } },
  { kind: 'skin', id: 'star', name: 'Stars', needs: { achievement: 'combo500' } },
  { kind: 'effect', id: 'lightning', name: 'Lightning', needs: { level: 12 } },
  { kind: 'skin', id: 'hex', name: 'Hexagons', needs: { achievement: 'daily7' } },
  { kind: 'theme', id: 'Gold', name: 'Gold', needs: { achievement: 's10' } },
  { kind: 'theme', id: 'Midnight', name: 'Midnight', needs: { level: 30 } },
];

export const KIND_NAME: Record<UnlockKind, string> = { theme: 'Theme', skin: 'Note shape', effect: 'Hit effect' };

/** What the player has to do to get it, or null once they have. */
export function needOf({ needs }: Unlock, p: Progress): string | null {
  if ('level' in needs) return levelAt(p.xp).level >= needs.level ? null : `Reach level ${needs.level}`;
  const achievement = ACHIEVEMENTS.find((a) => a.id === needs.achievement)!;
  return isEarned(achievement, p) ? null : achievement.goal;
}

/** What the player has to do to get it, or null when it can be used. */
export function lockReason(kind: UnlockKind, id: string): string | null {
  const unlock = UNLOCKS.find((u) => u.kind === kind && u.id === id);
  return unlock ? needOf(unlock, getProgress()) : null;
}

export const unlockedBetween = (before: Progress, after: Progress): Unlock[] => UNLOCKS.filter((u) => needOf(u, before) && !needOf(u, after));
