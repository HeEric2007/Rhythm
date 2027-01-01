import type { Insets, StageLayout } from './layout.ts';

/** CSS px from the top left corner of the stage. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * `full` has name, combo and score in two lines per player, `slim` in one. Where not even three of those fit,
 * `place` and `tiny` only say how the player is doing.
 */
export type RankingKind = 'full' | 'slim' | 'place' | 'tiny';
export interface RankingBox extends Box {
  kind: RankingKind;
  rows: number;
}

export const RANKING_ROW = { full: 38, slim: 26 } as const;
const SIZE: Record<RankingKind, number> = { full: 216, slim: 172, place: 92, tiny: 46 };
/** Fits into the strip above the highway on a phone. */
const STRIP_HEIGHT = 38;
/** Fewer rows than this say little about a larger party. */
const MIN_ROWS = 3;
const EDGE = 12;
/** Between the ranking and everything else; the small ones get along with less. */
const ROOM = 8;
const STRIP_ROOM = 4;
const STEP = 4;
/** Further down, hands and effects are in the way. */
const LOWEST = 0.86;

const apart = (a: Box, b: Box, room: number): boolean => a.x + a.w + room <= b.x || b.x + b.w + room <= a.x || a.y + a.h + room <= b.y || b.y + b.h + room <= a.y;

/** What the stage itself shows outside of the lanes, in CSS px. */
function shown(l: StageLayout): Box[] {
  const { scale: s } = l;
  const score = l.scoreText * 7.6 + 14 * s;
  const boxes = [
    { x: l.hudRight - score, y: l.hudTop, w: score, h: l.scoreText * 1.24 + (l.narrow ? 14 : 30) * s + l.accuracyText * 1.35 },
    { x: l.cx - l.wordText * 2.6, y: l.wordY, w: l.wordText * 5.2, h: l.wordText * 1.4 },
    { x: l.cx - l.bigText * 1.1, y: l.middle - l.bigText * 1.1, w: l.bigText * 2.2, h: l.bigText * 2.2 },
  ];
  // Four digits.
  if (l.comboText) boxes.push({ x: l.comboX - l.comboText * 1.4, y: l.combo - l.comboText * 0.65, w: l.comboText * 2.8, h: l.comboText * 1.3 });
  return boxes.map((b) => ({ x: b.x / s, y: b.y / s, w: b.w / s, h: b.h / s }));
}

/** From the middle to the edge of the highway at a height on screen, in CSS px; 0 above its far end. */
export function highwayReach(l: StageLayout, y: number): number {
  const { scale: s } = l;
  // Notes that appear at the far end stick out of it by half.
  const far = l.focal ? l.horizon + (l.focal - l.noteH / 2) / (1 + l.travel / l.focal) : l.top;
  if (y * s < far) return 0;
  return (2 * l.lane * (l.focal ? Math.max(0, y * s - l.horizon) / l.focal : 1)) / s;
}

/**
 * The best place for the ranking of `players` beside the highway: as large as possible, never over the lanes, the
 * score, the combo or anything in `taken` (the title and the buttons, which are not drawn by the stage).
 */
export function rankingBox(l: StageLayout, safe: Insets, players: number, taken: readonly Box[]): RankingBox | null {
  const width = l.width / l.scale;
  const height = l.height / l.scale;
  const cx = l.cx / l.scale;
  const busy = [...taken, ...shown(l)];
  const free = (b: Box, room: number): boolean => {
    // The highway only gets wider on the way down.
    const reach = highwayReach(l, b.y + b.h + room);
    return (reach === 0 || b.x + b.w + room <= cx - reach || b.x >= cx + reach + room) && busy.every((other) => apart(b, other, room));
  };
  const find = (kind: RankingKind, rows: number): RankingBox | null => {
    const w = SIZE[kind];
    const list = kind === 'full' || kind === 'slim';
    const h = list ? rows * RANKING_ROW[kind] : STRIP_HEIGHT;
    const room = list ? ROOM : STRIP_ROOM;
    const sides = [safe.left + EDGE, width - safe.right - EDGE - w, ...taken.map((t) => t.x + t.w + room)].filter((x) => x >= safe.left && x + w <= width - safe.right);
    for (const x of sides) {
      for (let y = Math.round(safe.top) + room; y + h <= height * LOWEST; y += STEP) {
        const box = { x: Math.round(x), y, w, h };
        if (free(box, room)) return { ...box, kind, rows };
      }
    }
    return null;
  };
  let best = find('full', players) ?? find('slim', players);
  for (let rows = players - 1; !best && rows >= MIN_ROWS; rows--) best = find('slim', rows);
  return best ?? find('place', 1) ?? find('tiny', 1);
}

/** Which places to show when there is not room for all: the first, and the player with those ahead of them. */
export function shownPlaces(players: number, rows: number, mine: number): number[] {
  const last = Math.max(rows, Math.min(players, mine + 1));
  return Array.from({ length: Math.min(rows, players) }, (_, i) => (i === 0 ? 1 : last - rows + i + 1));
}
