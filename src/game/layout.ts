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
  labelText: number;
  /** Focal length in px; 0 = flat view. The camera looks along the highway at `horizon`. */
  focal: number;
  horizon: number;
  /** Middle of the highway. */
  cx: number;
  comboX: number;
  wordY: number;
  gauge: number;
  /** The video wall behind the stage: x, y, width, height. */
  wall: readonly [number, number, number, number];
}

/** The highway leaning back into the stage, or straight on. */
export type View = 'stage' | 'flat';

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** `width` and `height` are device pixels, `scale` device pixels per CSS pixel. */
export function layoutStage(
  width: number, height: number, scale: number, scroll: 'down' | 'up', safe: Insets, view: View = 'flat', hud = true,
): StageLayout {
  if (view === 'stage') return layoutDeep(width, height, scale, safe);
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
  const narrow = hud && side < 216;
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
  const combo = Math.round(receptor - dir * travel * 0.62);
  const bigText = px(clamp(laneCss * 0.78, 48, 84));
  const cx = left + lane * 2;
  const size = lane - 2 * px(clamp(laneCss * 0.06, 4, 7));
  return {
    scale, width, height, left, top, bottom, lane,
    noteW: size,
    noteH: size,
    receptor, dir, travel,
    combo,
    narrow,
    hudRight: narrow ? width - px(safe.right + 16) : left + lane * 4 + px(24 + scoreCss * 6.9),
    hudTop: narrow ? px(safe.top + 8) : px(safe.top + 24),
    progress: px(safe.top),
    errorBar: receptor + dir * (size / 2 + px(gap < 90 ? 12 : 24)),
    bigText,
    scoreText: px(scoreCss),
    accuracyText: px(narrow ? 15 : 20),
    wordText: px(clamp(laneCss * 0.29, 20, 30)),
    smallText: px(14),
    labelText: px(11),
    focal: 0,
    horizon: 0,
    cx,
    comboX: cx,
    wordY: Math.round(combo + bigText * 0.62),
    gauge: px(scoreCss * 5.1),
    wall: wallRect(cx, width, height, px(safe.top), vw < vh * 0.9),
  };
}

/**
 * How large things are where notes appear, compared with the receptor. A steep camera (0.15) looks
 * dramatic, but notes crawl and then shoot past; from about 0.4 on their arrival can be judged by eye.
 */
const FAR_SCALE = 0.42;

/** The highway leans back towards the video wall. */
function layoutDeep(width: number, height: number, scale: number, safe: Insets): StageLayout {
  const px = (css: number): number => Math.round(css * scale);
  const free = width / scale - safe.left - safe.right;
  const vh = height / scale;
  const tall = free < vh * 0.9;
  const total = tall ? Math.min(free * 0.97, vh * 0.8) : Math.min(free * 0.6, vh * 0.74);
  const lane = Math.floor((total * scale) / 4);
  const laneCss = lane / scale;
  const cx = Math.round(px(safe.left) + (free * scale) / 2);
  const narrow = free < 760;
  const size = lane - 2 * px(clamp(laneCss * 0.06, 4, 9));
  const receptor = height - px(safe.bottom + Math.max(vh * (tall ? 0.17 : 0.15), size / scale / 2 + 30));
  // The far end of the highway on screen; the horizon lies where the lanes would meet, above the picture.
  const far = px(safe.top + (tall ? 76 : vh * 0.05));
  const horizon = Math.round((far - FAR_SCALE * receptor) / (1 - FAR_SCALE));
  const focal = receptor - horizon;
  const travel = Math.round(focal * (1 / FAR_SCALE - 1));
  // Where the plane leaves the bottom of the picture.
  const below = focal * (1 - focal / (height - horizon));
  const scoreCss = narrow ? 24 : 34;
  const combo = Math.round(height * (tall ? 0.4 : 0.42));
  const bigText = px(clamp(vh * 0.095, 44, 92));
  return {
    scale, width, height,
    left: cx - lane * 2,
    top: receptor - travel,
    bottom: Math.round(receptor + below),
    lane,
    noteW: size,
    noteH: size,
    receptor, dir: 1, travel,
    combo,
    narrow,
    hudRight: width - px(safe.right + (narrow ? 16 : 32)),
    hudTop: px(safe.top + (narrow ? 12 : 24)),
    progress: px(safe.top),
    errorBar: receptor + size / 2 + px(vh < 500 ? 12 : 22),
    bigText,
    scoreText: px(scoreCss),
    accuracyText: px(narrow ? 15 : 20),
    wordText: px(clamp(laneCss * 0.24, 24, 40)),
    smallText: px(narrow ? 14 : 16),
    labelText: px(narrow ? 11 : 13),
    focal, horizon, cx,
    comboX: cx,
    wordY: Math.round(combo + bigText * 0.62),
    gauge: px(scoreCss * 5.1),
    wall: wallRect(cx, width - px(safe.left + safe.right), height, px(safe.top), tall),
  };
}

function wallRect(cx: number, free: number, height: number, top: number, tall: boolean): [number, number, number, number] {
  const h = Math.min(height * (tall ? 0.3 : 0.43), (free * (tall ? 1 : 0.9) * 9) / 16);
  const w = (h * 16) / 9;
  return [cx - w / 2, top + height * (tall ? 0.09 : 0.035), w, h];
}
