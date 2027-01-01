import type { Progress } from './progress.ts';

export interface Achievement {
  id: string;
  name: string;
  /** Says what to do, so that it can also stand for what an unlock needs. */
  goal: string;
  have(p: Progress): number;
  of: number;
}

const sum = (counts: Record<string, number>): number => Object.values(counts).reduce((a, b) => a + b, 0);

/** Read off the totals, so nothing has to be stored, and because totals only grow an achievement is never lost. */
export const ACHIEVEMENTS = [
  { id: 'first', name: 'First song', goal: 'Finish a song', of: 1, have: (p) => p.plays },
  { id: 'easy', name: 'Easy cleared', goal: 'Get a C or better on Easy', of: 1, have: (p) => p.clears.easy },
  { id: 'normal', name: 'Normal cleared', goal: 'Get a C or better on Normal', of: 1, have: (p) => p.clears.normal },
  { id: 'hard', name: 'Hard cleared', goal: 'Get a C or better on Hard', of: 1, have: (p) => p.clears.hard },
  { id: 'expert', name: 'Expert cleared', goal: 'Get a C or better on Expert', of: 1, have: (p) => p.clears.expert },
  { id: 'combo100', name: '100 in a row', goal: 'Get a 100 combo', of: 100, have: (p) => p.combo },
  { id: 'combo500', name: '500 in a row', goal: 'Get a 500 combo', of: 500, have: (p) => p.combo },
  { id: 'combo1000', name: '1,000 in a row', goal: 'Get a 1,000 combo', of: 1000, have: (p) => p.combo },
  { id: 'fc', name: 'Full combo', goal: 'Get a full combo', of: 1, have: (p) => sum(p.fullCombos) },
  { id: 'fc10', name: '10 full combos', goal: 'Get 10 full combos', of: 10, have: (p) => sum(p.fullCombos) },
  { id: 'fcExpert', name: 'Expert full combo', goal: 'Get a full combo on Expert', of: 1, have: (p) => p.fullCombos.expert },
  { id: 's', name: 'First S', goal: 'Get an S rank', of: 1, have: (p) => p.grades.S + p.grades.SS },
  { id: 's10', name: '10 S ranks', goal: 'Get 10 S ranks', of: 10, have: (p) => p.grades.S + p.grades.SS },
  { id: 'ss', name: 'SS rank', goal: 'Get an SS rank', of: 1, have: (p) => p.grades.SS },
  { id: 'mod', name: 'First mod', goal: 'Get a C or better with a mod', of: 1, have: (p) => p.mods.length },
  { id: 'mod4', name: 'Four mods', goal: 'Get a C or better with 4 different mods', of: 4, have: (p) => p.mods.length },
  { id: 'fast', name: 'Faster', goal: 'Get a C or better with the song at 1.25x', of: 1, have: (p) => (p.fastest >= 1.25 ? 1 : 0) },
  { id: 'daily', name: 'First daily', goal: 'Complete a daily challenge', of: 1, have: (p) => p.dailies },
  { id: 'daily7', name: 'A week of dailies', goal: 'Complete 7 daily challenges', of: 7, have: (p) => p.dailies },
  { id: 'songs10', name: '10 songs', goal: 'Play 10 different songs', of: 10, have: (p) => p.songs.length },
  { id: 'notes10k', name: '10,000 notes', goal: 'Hit 10,000 notes', of: 10_000, have: (p) => p.notes },
  { id: 'notes100k', name: '100,000 notes', goal: 'Hit 100,000 notes', of: 100_000, have: (p) => p.notes },
] as const satisfies readonly Achievement[];

export type AchievementId = (typeof ACHIEVEMENTS)[number]['id'];

export const isEarned = (a: Achievement, p: Progress): boolean => a.have(p) >= a.of;

/** The ones that came with the step from `before` to `after`. */
export const earnedBetween = (before: Progress, after: Progress): Achievement[] =>
  ACHIEVEMENTS.filter((a) => isEarned(a, after) && !isEarned(a, before));
