import { floorColor, glowColor } from '../game/palette.ts';
import type { StageColors } from '../types.ts';

/** Makes the chosen colours available to the style sheets. */
export function paintColors(colors: StageColors): void {
  const { style } = document.documentElement;
  colors.lanes.forEach((lane, i) => {
    style.setProperty(`--lane-${i}`, lane);
    style.setProperty(`--hold-${i}`, colors.holds ?? lane);
  });
  colors.judgements.forEach((judgement, i) => style.setProperty(`--judge-${i}`, judgement));
  style.setProperty('--rim', colors.rims);
  style.setProperty('--edge', colors.edges);
  style.setProperty('--edge-glow', glowColor(colors.edges));
  style.setProperty('--floor', floorColor(colors.floor));
}
