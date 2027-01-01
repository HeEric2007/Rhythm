import { modeLabels } from '../game/mode.ts';
import type { Daily } from '../store/daily.ts';
import { button } from '../ui/controls.ts';
import { h, percent } from '../ui/dom.ts';
import { DIFFICULTY_NAME } from './song.ts';

export const streakText = (days: number): string => (days === 1 ? 'Day 1' : `${days} days in a row`);

export function dailyCard(daily: Daily, onPlay: () => void): HTMLElement {
  const { best, done, streak } = daily;
  const status = [
    done ? 'Done for today' : best ? 'A C or better completes it' : null,
    best && `best ${best.grade}, ${percent(best.accuracy)}`,
    streak > 1 && streakText(streak),
  ].filter(Boolean).join(' · ');
  return h(
    'div',
    { class: 'daily', 'data-done': done },
    h(
      'div',
      { class: 'daily-text' },
      h('h2', null, 'Daily challenge'),
      h('p', null, h('b', null, daily.title), h('span', { class: 'muted' }, ` ${[DIFFICULTY_NAME[daily.difficulty], ...modeLabels(daily.mode)].join(', ')}`)),
      status ? h('p', { class: 'daily-status num' }, status) : null,
    ),
    button(best ? 'Play again' : 'Play', onPlay),
  );
}
