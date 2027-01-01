import type { Settings, SkinId } from '../types.ts';
import { lockReason } from './unlocks.ts';

export const SKIN_NAME: Readonly<Record<SkinId, string>> = {
  circle: 'Circles', bar: 'Bars', diamond: 'Diamonds', arrow: 'Arrows', image: 'Your picture', star: 'Stars', hex: 'Hexagons',
};

/** What decides how the stage looks. */
export type Look = Pick<Settings, 'colors' | 'stageLight' | 'skin' | 'skinTint'>;

export const lookOf = ({ colors, stageLight, skin, skinTint }: Settings): Look => ({ colors, stageLight, skin, skinTint });

/** The look with everything that is still locked replaced by the default. */
export function unlocked<T extends Look>(look: T): T {
  return lockReason('skin', look.skin) === null ? look : { ...look, skin: 'circle' };
}
