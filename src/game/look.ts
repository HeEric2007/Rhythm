import { ownPicture } from '../store/pictures.ts';
import { unlocked, type Look } from '../store/looks.ts';
import type { StageRenderer } from './renderer.ts';

/** Dresses the stage as the player likes it. Their own pictures follow as soon as they are read; then `redraw` is called. */
export function applyLook(renderer: StageRenderer, settings: Look, redraw: () => void): void {
  const look = unlocked(settings);
  renderer.setColors(look.colors);
  renderer.setLight(look.stageLight);
  renderer.setSkin(look.skin, look.skinTint);
  if (look.skin === 'image') {
    void ownPicture('skin').then((picture) => {
      renderer.setPicture(picture);
      redraw();
    });
  }
}
