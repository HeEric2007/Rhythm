import { describe, expect, it } from 'vitest';
import { layoutStage, type Insets } from '../../src/game/layout.ts';
import { highwayReach, rankingBox, shownPlaces, type Box } from '../../src/game/ranking-box.ts';
import { DEFAULT_SHAPE, SHAPE_RANGE } from '../../src/store/layout.ts';
import { COMBO_PLACES, SCORE_PLACES } from '../../src/types.ts';

const SCREENS: [w: number, h: number, dpr: number, safe?: Insets][] = [
  [1440, 900, 1], [1280, 800, 2], [2560, 1080, 1], [1024, 768, 1], [820, 1180, 2], [700, 500, 1], [420, 480, 1],
  [390, 844, 3], [390, 844, 3, { top: 47, right: 0, bottom: 34, left: 0 }], [360, 640, 2], [320, 568, 2],
  [844, 390, 3], [844, 390, 3, { top: 0, right: 47, bottom: 21, left: 47 }], [667, 375, 2],
];

/** The menu button, and the title with two lines and the mods below it. */
const taken = (w: number, safe: Insets): Box[] => [
  { x: safe.left + 8, y: safe.top + 8, w: 44, h: 44 },
  w < 600 ? { x: safe.left + 16, y: safe.top + 52, w: w * 0.3, h: 21 } : { x: safe.left + 64, y: safe.top + 16, w: Math.min(320, w * 0.24), h: 84 },
];

describe('the live ranking', () => {
  it('never covers the highway or anything else, whatever the layout', () => {
    const seen: Record<string, number> = {};
    for (const [w, h, dpr, safe = { top: 0, right: 0, bottom: 0, left: 0 }] of SCREENS) {
      for (const [view, scroll] of [['stage', 'down'], ['flat', 'down'], ['flat', 'up']] as const) {
        for (const combo of COMBO_PLACES) for (const score of SCORE_PLACES) for (const laneWidth of [SHAPE_RANGE.laneWidth[0], 1, SHAPE_RANGE.laneWidth[1]]) for (const camera of [0.26, 0.42, 0.8]) {
          const l = layoutStage(w * dpr, h * dpr, dpr, scroll, safe, view, true, { ...DEFAULT_SHAPE, combo, score, laneWidth, camera });
          for (const players of [2, 8]) {
            const box = rankingBox(l, safe, players, taken(w, safe));
            seen[box?.kind ?? 'none'] = (seen[box?.kind ?? 'none'] ?? 0) + 1;
            if (!box) continue;
            const about = JSON.stringify({ w, h, view, scroll, combo, score, laneWidth, camera, box });
            expect(box.x >= safe.left && box.x + box.w <= w - safe.right && box.y >= safe.top && box.y + box.h <= h - safe.bottom, about).toBe(true);
            // Checked line by line, without the shortcuts of the search.
            for (let y = box.y; y <= box.y + box.h; y += 2) {
              const reach = highwayReach(l, y);
              expect(reach === 0 || box.x + box.w < l.cx / dpr - reach || box.x > l.cx / dpr + reach, about).toBe(true);
            }
            const scoreBox = { x: (l.hudRight - l.scoreText * 7.5) / dpr, y: l.hudTop / dpr, w: (l.scoreText * 7.5) / dpr, h: (l.scoreText * 1.24 + l.accuracyText * 1.24) / dpr + 14 };
            for (const other of [...taken(w, safe), scoreBox]) {
              expect(box.x >= other.x + other.w || box.x + box.w <= other.x || box.y >= other.y + other.h || box.y + box.h <= other.y, about).toBe(true);
            }
          }
        }
      }
    }
    // Only the most extreme settings on the smallest screens have no room at all.
    expect(seen.none ?? 0).toBeLessThan(0.05 * Object.values(seen).reduce((a, b) => a + b, 0));
  });

  it('shows everyone in full on a computer, and at least the place on a phone', () => {
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const view of ['stage', 'flat'] as const) {
      expect(rankingBox(layoutStage(1280, 800, 1, 'down', none, view), none, 8, taken(1280, none))).toMatchObject({ kind: 'full', rows: 8 });
      expect(rankingBox(layoutStage(390, 844, 1, 'down', none, view), none, 8, taken(390, none))).not.toBeNull();
    }
  });
});

it('chooses whom to show when there is not room for all', () => {
  expect(shownPlaces(4, 4, 3)).toEqual([1, 2, 3, 4]);
  expect(shownPlaces(8, 4, 1)).toEqual([1, 2, 3, 4]);
  expect(shownPlaces(8, 4, 3)).toEqual([1, 2, 3, 4]);
  expect(shownPlaces(8, 4, 6)).toEqual([1, 5, 6, 7]);
  expect(shownPlaces(8, 4, 8)).toEqual([1, 6, 7, 8]);
});
