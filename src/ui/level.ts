import { levelAt } from '../game/xp.ts';
import { h, number } from './dom.ts';

/** The way to the next level, as a bar and in words. `gained` is the part that was just earned. */
export function levelBar(xp: number, gained = 0): HTMLElement {
  const { level, into, need } = levelAt(xp);
  const fresh = Math.min(gained, into);
  return h(
    'div',
    { class: 'level-bar' },
    h('div', { class: 'level-track', 'aria-hidden': 'true' }, h('i', { style: { '--from': String((into - fresh) / need), '--to': String(into / need) } }), h('b', { style: { '--from': String((into - fresh) / need) } })),
    h('p', { class: 'hint num' }, `${number(need - into)} XP to level ${level + 1}`),
  );
}
