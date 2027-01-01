import type { BackgroundId, HitSoundId, Settings, SkinId } from '../types.ts';
import { lockReason } from './unlocks.ts';

export const SKIN_NAME: Readonly<Record<SkinId, string>> = {
  circle: 'Circles', bar: 'Bars', diamond: 'Diamonds', arrow: 'Arrows', image: 'Your picture', star: 'Stars', hex: 'Hexagons',
};

export const HIT_SOUND_NAME: Readonly<Record<HitSoundId, string>> = {
  tick: 'Tick', clap: 'Clap', drum: 'Drum', bell: 'Bell', soft: 'Soft', own: 'Your own', off: 'Off',
};

export const BACKGROUND_NAME: Readonly<Record<BackgroundId, string>> = {
  concert: 'Concert', space: 'Space', city: 'Neon city', plain: 'Plain', image: 'Your picture',
};

/** What decides how the stage looks. */
export type Look = Pick<Settings, 'colors' | 'stageLight' | 'skin' | 'skinTint' | 'layout' | 'background' | 'backgroundDim'>;

export const lookOf = ({ colors, stageLight, skin, skinTint, layout, background, backgroundDim }: Settings): Look => ({
  colors, stageLight, skin, skinTint, layout, background, backgroundDim,
});

/** The look with everything that is still locked replaced by the default. */
export function unlocked<T extends Look>(look: T): T {
  return lockReason('skin', look.skin) === null ? look : { ...look, skin: 'circle' };
}
