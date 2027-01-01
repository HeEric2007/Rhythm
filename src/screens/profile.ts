import { go, type Screen } from '../app/nav.ts';
import { GRADES } from '../game/judge.ts';
import { levelAt } from '../game/xp.ts';
import { ACHIEVEMENTS, isEarned } from '../store/achievements.ts';
import { getProgress, type Progress } from '../store/progress.ts';
import { KIND_NAME, needOf, UNLOCKS } from '../store/unlocks.ts';
import { button } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { levelBar } from '../ui/level.ts';
import { accuracyChart } from '../ui/linechart.ts';
import { homeScreen } from './home.ts';

const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

export function profileScreen(): Screen {
  const p = getProgress();
  const back = (): void => go(homeScreen());
  const chart = p.history.length ? accuracyChart(p.history) : null;
  const fact = (label: string, value: string): HTMLElement => h('div', null, h('dt', null, label), h('dd', null, value));

  const el = h(
    'main',
    { class: 'profile' },
    h('header', { class: 'bar' }, button('Back', back, { kind: 'quiet', hint: 'Esc' })),
    h('section', { class: 'profile-level' }, h('h1', { class: 'num' }, `Level ${levelAt(p.xp).level}`), levelBar(p.xp)),
    p.plays ? null : h('p', { class: 'lede' }, 'Finish a song to earn your first XP.'),
    h(
      'div',
      { class: 'profile-panes' },
      h(
        'section',
        { class: 'stack-24', 'aria-labelledby': 'totals-title' },
        h('h2', { id: 'totals-title' }, 'So far'),
        h('dl', { class: 'totals num' }, fact('Songs played', number(p.plays)), fact('Notes hit', number(p.notes)), fact('Time played', duration(p.ms)), fact('Best combo', number(p.combo))),
        h('h3', null, 'Grades'),
        h('dl', { class: 'grades num' }, [...GRADES].reverse().map((g) => h('div', { 'data-none': !p.grades[g] }, h('dt', null, g), h('dd', null, number(p.grades[g]))))),
      ),
      chart && h('section', { class: 'stack-16', 'aria-labelledby': 'accuracy-title' }, h('h2', { id: 'accuracy-title' }, 'Accuracy'), chart.el, h('p', { class: 'hint' }, `Your last ${p.history.length === 1 ? 'run' : `${p.history.length} runs`}. Runs made easier and changed charts are left out, as in grades and combo.`)),
    ),
    unlocks(p),
    achievements(p),
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !e.defaultPrevented) back();
  };
  return {
    el,
    enter() {
      document.title = 'Your profile · Rhythm';
      window.addEventListener('keydown', onKey);
    },
    leave() {
      window.removeEventListener('keydown', onKey);
      chart?.destroy();
    },
  };
}

function unlocks(p: Progress): HTMLElement {
  return h(
    'section',
    { class: 'stack-16', 'aria-labelledby': 'unlocks-title' },
    h('div', { class: 'row' }, h('h2', { id: 'unlocks-title' }, 'Unlocks'), h('p', { class: 'muted num' }, `${UNLOCKS.filter((u) => !needOf(u, p)).length} of ${UNLOCKS.length}`)),
    h(
      'ul',
      { class: 'achievements' },
      UNLOCKS.map((u) => {
        const need = needOf(u, p);
        return h('li', { 'data-earned': !need }, h('b', null, u.name), h('span', { class: 'muted' }, need ? `${KIND_NAME[u.kind]}. ${need}.` : `${KIND_NAME[u.kind]}. Choose it in the settings.`), need ? null : h('span', { class: 'achievement-done' }, 'Yours'));
      }),
    ),
  );
}

function achievements(p: Progress): HTMLElement {
  const done = ACHIEVEMENTS.filter((a) => isEarned(a, p)).length;
  return h(
    'section',
    { class: 'stack-16', 'aria-labelledby': 'achievements-title' },
    h('div', { class: 'row' }, h('h2', { id: 'achievements-title' }, 'Achievements'), h('p', { class: 'muted num' }, `${done} of ${ACHIEVEMENTS.length}`)),
    h(
      'ul',
      { class: 'achievements' },
      ACHIEVEMENTS.map((a) => {
        const have = Math.min(a.of, a.have(p));
        const earned = isEarned(a, p);
        return h(
          'li',
          { 'data-earned': earned },
          h('b', null, a.name),
          h('span', { class: 'muted' }, a.goal),
          earned ? h('span', { class: 'achievement-done' }, 'Done') : a.of > 1 ? h('span', { class: 'achievement-way num', style: { '--share': String(have / a.of) } }, `${number(have)} of ${number(a.of)}`) : null,
        );
      }),
    ),
  );
}
