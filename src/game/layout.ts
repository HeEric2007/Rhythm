import { DEFAULT_SHAPE } from '../store/layout.ts';
import type { StageShape } from '../types.ts';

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
  /** Middle of the combo, and the size of its digits; 0 = not shown. */
  combo: number;
  comboText: number;
  /** Where the eyes rest: the countdown, and the words for each hit below it. */
  middle: number;
  /** Score sits in a strip above the highway instead of beside it. */
  narrow: boolean;
  hudRight: number;
  hudTop: number;
  /** Score where the stage is busy; it needs something dark behind it. */
  hudBacked: boolean;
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
  shape: StageShape = DEFAULT_SHAPE,
): StageLayout {
  if (view === 'stage') return layoutDeep(width, height, scale, safe, shape);
  const px = (css: number): number => Math.round(css * scale);
  const vw = width / scale;
  const vh = height / scale;
  const phone = vw < 600;
  const widest = Math.floor(((vw - safe.left - safe.right) * scale) / 4);
  const lane = laneWidth(phone ? widest : px(clamp(Math.min(vw * 0.08, vh * 0.125), 64, 112)), widest, shape);
  const left = phone && lane === widest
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
  const size = noteWidth(lane, px(clamp(laneCss * 0.06, 4, 7)), scale, shape);
  return arrange({
    scale, width, height, left, top, bottom, lane,
    noteW: size,
    noteH: size,
    receptor, dir, travel,
    combo,
    comboText: bigText,
    middle: combo,
    narrow,
    hudRight: narrow ? width - px(safe.right + 16) : left + lane * 4 + px(24 + scoreCss * 6.9),
    hudTop: narrow ? px(safe.top + 8) : px(safe.top + 24),
    hudBacked: false,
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
  }, safe, shape);
}

function laneWidth(lane: number, widest: number, { laneWidth: share }: StageShape): number {
  return share === 1 ? lane : Math.min(widest, Math.round(lane * share));
}

/** `margin` is what a note of the normal size leaves free on each side. At least a pixel always stays. */
function noteWidth(lane: number, margin: number, scale: number, { noteSize: share }: StageShape): number {
  if (share === 1) return lane - 2 * margin;
  return lane - 2 * Math.max(Math.ceil(scale), Math.round((lane - (lane - 2 * margin) * share) / 2));
}

/** Room around the widest combo and the score, in CSS px, and widths as shares of their text size. */
const ROOM = 20;
const FOUR_DIGITS = 2.75;
const SCORE_BLOCK = 7.6;
/** Below the pause button, the title and the mods at the top left. */
const TITLE = 112;

/** Moves combo and score to where the player wants them, as long as there is room beside the highway. */
function arrange(l: StageLayout, safe: Insets, { combo, score }: StageShape): StageLayout {
  const px = (css: number): number => Math.round(css * l.scale);
  const deep = l.focal > 0;
  /** From the middle of the highway to its edge, at a height on screen. */
  const reach = (y: number): number => 2 * l.lane * (deep ? Math.max(0, y - l.horizon) / l.focal : 1);
  const scoreOnLeft = placeScore(l, safe, score, reach);
  if (combo === 'off') l.comboText = 0;
  if (combo === 'side') {
    // Opposite the score, so that the two never meet.
    const edge = scoreOnLeft ? l.width - px(safe.right) - l.cx : l.cx - px(safe.left);
    const room = edge - reach(l.combo + l.comboText) - px(2 * ROOM);
    const text = Math.min(l.comboText, Math.floor(room / FOUR_DIGITS));
    if (text >= px(26)) {
      l.comboText = text;
      l.comboX = Math.round(l.cx + (scoreOnLeft ? 1 : -1) * (reach(l.combo + text) + px(ROOM) + (text * FOUR_DIGITS) / 2));
    } else combo = 'above';
  }
  if (combo === 'above') {
    if (deep) l.combo = Math.round((l.hudBacked ? px(safe.top + 24) : l.hudTop) + l.scoreText * 1.24 + l.accuracyText * 1.24 + px(l.narrow ? 14 : 0) + l.comboText * 0.62);
    else l.combo = Math.round(l.receptor - l.dir * (l.travel - l.comboText * 0.62 - (l.dir === 1 && l.top === 0 ? px(safe.top + 12) : px(12))));
  }
  return l;
}

/** Returns whether the score is on the left now. */
function placeScore(l: StageLayout, safe: Insets, place: StageShape['score'], reach: (y: number) => number): boolean {
  const px = (css: number): number => Math.round(css * l.scale);
  const block = Math.round(l.scoreText * SCORE_BLOCK) + px(14);
  // Score, rank, accuracy, and the distance to the best run, which has a line of its own where there is room.
  const tall = Math.round(l.scoreText * 1.24 + l.accuracyText * (l.narrow ? 1.24 : 2.5)) + px(l.narrow ? 14 : 30);
  const left = place === 'topLeft' || place === 'bottomLeft';
  if (place === 'bottomLeft' || place === 'bottomRight') {
    const edge = left ? l.cx - px(safe.left) : l.width - px(safe.right) - l.cx;
    if (edge - reach(l.height) >= block + px(2 * ROOM)) {
      l.hudTop = l.height - px(safe.bottom + 32) - tall;
      l.hudRight = left ? px(safe.left + ROOM) + block : l.width - px(safe.right + ROOM);
      l.hudBacked = true;
      return left;
    }
  }
  if (!left) return false;
  const phone = l.width / l.scale < 600;
  if (phone || (l.narrow && l.focal === 0)) {
    l.hudRight = px(safe.left + (phone ? 56 : 72 + (0.24 * l.width) / l.scale)) + block;
    return true;
  }
  const top = px(safe.top + TITLE);
  const right = Math.min(px(safe.left + ROOM) + block, Math.floor(l.cx - reach(top + tall)) - px(12));
  // Wide lanes can leave too little, then it stays on the right.
  if (right < block - px(14)) return false;
  l.hudTop = top;
  l.hudRight = right;
  l.hudBacked = true;
  return true;
}

/**
 * How large things are where notes appear, compared with the receptor. A steep camera (0.15) looks
 * dramatic, but notes crawl and then shoot past; from about 0.4 on their arrival can be judged by eye.
 */
const FAR_SCALE = DEFAULT_SHAPE.camera;

/** The highway leans back towards the video wall. */
function layoutDeep(width: number, height: number, scale: number, safe: Insets, shape: StageShape): StageLayout {
  const px = (css: number): number => Math.round(css * scale);
  const free = width / scale - safe.left - safe.right;
  const vh = height / scale;
  const tall = free < vh * 0.9;
  const total = tall ? Math.min(free * 0.97, vh * 0.8) : Math.min(free * 0.6, vh * 0.74);
  const fit = Math.floor((total * scale) / 4);
  const lane = laneWidth(fit, Math.floor((free * 0.97 * scale) / 4), shape);
  const laneCss = lane / scale;
  const cx = Math.round(px(safe.left) + (free * scale) / 2);
  const narrow = free < 760;
  const size = noteWidth(lane, px(clamp(laneCss * 0.06, 4, 9)), scale, shape);
  const receptor = height - px(safe.bottom + Math.max(vh * (tall ? 0.17 : 0.15), size / scale / 2 + 30));
  // The far end of the highway on screen; the horizon lies where the lanes would meet, above the picture.
  // Notes that start out larger than usual need more room there, or they would stick out of the picture.
  const { camera } = shape;
  const usual = (fit - 2 * px(clamp((fit / scale) * 0.06, 4, 9))) * FAR_SCALE;
  const far = px(safe.top + (tall ? 76 : vh * 0.05)) + Math.max(0, Math.round((size * camera - usual) / 2));
  const horizon = Math.round((far - camera * receptor) / (1 - camera));
  const focal = receptor - horizon;
  const travel = Math.round(focal * (1 / camera - 1));
  // Where the plane leaves the bottom of the picture.
  const below = focal * (1 - focal / (height - horizon));
  const scoreCss = narrow ? 24 : 34;
  const combo = Math.round(height * (tall ? 0.4 : 0.42));
  const bigText = px(clamp(vh * 0.095, 44, 92));
  return arrange({
    scale, width, height,
    left: cx - lane * 2,
    top: receptor - travel,
    bottom: Math.round(receptor + below),
    lane,
    noteW: size,
    noteH: size,
    receptor, dir: 1, travel,
    combo,
    comboText: bigText,
    middle: combo,
    narrow,
    hudRight: width - px(safe.right + (narrow ? 16 : 32)),
    hudTop: px(safe.top + (narrow ? 12 : 24)),
    hudBacked: false,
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
  }, safe, shape);
}

function wallRect(cx: number, free: number, height: number, top: number, tall: boolean): [number, number, number, number] {
  const h = Math.min(height * (tall ? 0.3 : 0.43), (free * (tall ? 1 : 0.9) * 9) / 16);
  const w = (h * 16) / 9;
  return [cx - w / 2, top + height * (tall ? 0.09 : 0.035), w, h];
}
