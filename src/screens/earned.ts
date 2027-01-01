import { levelAt } from '../game/xp.ts';
import type { Outcome } from '../app/outcome.ts';
import { earnedBetween } from '../store/achievements.ts';
import { KIND_NAME, unlockedBetween } from '../store/unlocks.ts';
import { h, number } from '../ui/dom.ts';
import { levelBar } from '../ui/level.ts';
import { streakText } from './daily.ts';

/** What a run was worth, in one quiet row under the score. */
export function earnedStrip({ before, after }: NonNullable<Outcome['progress']>, daily: Outcome['daily']): HTMLElement {
  const { level } = levelAt(after.xp);
  const up = level > levelAt(before.xp).level;
  const news = [
    ...(daily?.completed ? [{ kind: 'Daily challenge done', name: streakText(daily.streak) }] : []),
    ...unlockedBetween(before, after).map(({ kind, name }) => ({ kind: `${KIND_NAME[kind]} unlocked`, name })),
    ...earnedBetween(before, after).map(({ name }) => ({ kind: 'Achievement', name })),
  ];
  return h(
    'section',
    { class: 'earned', 'aria-label': 'What you earned' },
    h(
      'div',
      { class: 'stack-8' },
      h('p', { class: 'earned-level num' }, h('b', { class: up ? 'earned-up' : '' }, up ? `You reached level ${level}` : `Level ${level}`), h('span', { class: 'muted' }, `+${number(after.xp - before.xp)} XP`)),
      levelBar(after.xp, after.xp - before.xp),
    ),
    news.length ? h('ul', { class: 'news' }, news.map(({ kind, name }) => h('li', null, h('span', { class: 'hint' }, kind), h('b', null, name)))) : null,
  );
}
