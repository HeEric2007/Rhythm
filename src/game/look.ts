import { ownPicture } from '../store/pictures.ts';
import { unlocked, type Look } from '../store/looks.ts';
import type { StageShape } from '../types.ts';
import type { StageRenderer } from './renderer.ts';

/** In practice the left side belongs to the panel with the passes and the speed. */
const besidePanel = (shape: StageShape): StageShape => ({
  ...shape,
  combo: shape.combo === 'side' ? 'above' : shape.combo,
  score: shape.score === 'topLeft' ? 'topRight' : shape.score === 'bottomLeft' ? 'bottomRight' : shape.score,
});

/** Dresses the stage as the player likes it. Their own pictures follow as soon as they are read; then `redraw` is called. */
export function applyLook(renderer: StageRenderer, settings: Look, redraw: () => void, practice = false): void {
  const look = unlocked(settings);
  renderer.setColors(look.colors);
  renderer.setLight(look.stageLight);
  renderer.setShape(practice ? besidePanel(look.layout) : look.layout);
  renderer.setSkin(look.skin, look.skinTint);
  renderer.setEffect(look.effect);
  renderer.setBackground(look.background, look.backgroundDim);
  if (look.background === 'image') {
    void ownPicture('background').then((picture) => {
      renderer.setBackdrop(picture);
      redraw();
    });
  }
  if (look.skin === 'image') {
    void ownPicture('skin').then((picture) => {
      renderer.setPicture(picture);
      redraw();
    });
  }
}
