export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Everything in device pixels. */
export interface StageLayout {
  scale: number;
  width: number;
  height: number;
  /** Highway edges. */
  left: number;
  top: number;
  bottom: number;
  lane: number;
  noteW: number;
  noteH: number;
  /** Centre of a note that is exactly on time. */
  receptor: number;
  /** Direction notes travel on screen: 1 down, -1 up. */
  dir: 1 | -1;
  /** Distance from the edge where notes enter to the receptor. */
  travel: number;
  combo: number;
  /** Score sits in a strip above the highway instead of beside it. */
  narrow: boolean;
  hudRight: number;
  hudTop: number;
  progress: number;
  errorBar: number;
  bigText: number;
  scoreText: number;
  accuracyText: number;
  wordText: number;
  smallText: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** `width` and `height` are device pixels, `scale` device pixels per CSS pixel. */
export function layoutStage(
  width: number, height: number, scale: number, scroll: 'down' | 'up', safe: Insets,
): StageLayout {
  const px = (css: number): number => Math.round(css * scale);
  const vw = width / scale;
  const vh = height / scale;
  const phone = vw < 600;
  const lane = phone
    ? Math.floor(((vw - safe.left - safe.right) * scale) / 4)
    : px(clamp(Math.min(vw * 0.08, vh * 0.125), 64, 112));
  const left = phone
    ? px(safe.left)
    : Math.round(px(safe.left) + (width - px(safe.left + safe.right) - lane * 4) / 2);
  const side = (width - left - lane * 4) / scale - safe.right;
  const narrow = side < 176;
  const scoreCss = narrow ? 24 : clamp(side * 0.13, 24, 34);
  const top = narrow ? px(safe.top + 58) : 0;
  const bottom = height;
  const gap = phone ? clamp(vh * 0.19, 64, 168) : clamp(vh * 0.15, 64, 140);
  const dir = scroll === 'down' ? 1 : -1;
  const receptor = dir === 1
    ? height - px(safe.bottom + gap)
    : top + px((narrow ? 0 : safe.top) + clamp(vh * 0.13, 56, 116));
  const travel = dir === 1 ? receptor - top : bottom - receptor;
  const laneCss = lane / scale;
  return {
    scale, width, height, left, top, bottom, lane,
    noteW: lane - 2 * px(4),
    noteH: px(26),
    receptor, dir, travel,
    combo: Math.round(receptor - dir * travel * 0.62),
    narrow,
    hudRight: narrow ? width - px(safe.right + 16) : left + lane * 4 + px(24 + scoreCss * 5.3),
    hudTop: narrow ? px(safe.top + 8) : px(safe.top + 24),
    progress: px(safe.top),
    errorBar: receptor + dir * px(gap < 90 ? 34 : 48),
    bigText: px(clamp(laneCss * 0.78, 48, 84)),
    scoreText: px(scoreCss),
    accuracyText: px(narrow ? 15 : 20),
    wordText: px(clamp(laneCss * 0.29, 20, 30)),
    smallText: px(14),
  };
}
