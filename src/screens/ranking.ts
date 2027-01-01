import { go, type Screen } from '../app/nav.ts';
import { getAccount } from '../online/account.ts';
import { getRanking } from '../online/boards.ts';
import type { Ranking } from '../online/protocol.ts';
import { button } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { playerRow } from './board.ts';
import { goOnlineFirst } from './go-online.ts';

/** Everyone, by what their best runs are worth. `back` makes the screen to go back to. */
export function rankingScreen(back: () => Screen): Screen {
  let alive = true;
  const leave = (): void => go(back());
  const mine = h('p', { class: 'lede num', role: 'status' });
  const body = h('div', { class: 'stack-16' });
  const el = h(
    'main',
    { class: 'ranking' },
    h('header', { class: 'bar' }, button('Back', leave, { kind: 'quiet', hint: 'Esc' })),
    h('div', { class: 'stack-8' }, h('h1', null, 'Ranking'), mine),
    body,
    h('p', { class: 'hint' }, 'Your rating comes from your 30 best runs on YouTube songs and the demo song. Stars and accuracy count, and your best runs count most.'),
  );

  const say = (...nodes: Node[]): void => body.replaceChildren(...nodes);
  async function load(): Promise<void> {
    if (!getAccount()) return say(h('p', { class: 'muted' }, 'Go online to see it, and to be on it.'), h('div', { class: 'row' }, button('Go online', () => void goOnlineFirst().then((a) => a && load()), { kind: 'note' })));
    let ranking: Ranking;
    try {
      ranking = await getRanking();
    } catch (err) {
      return say(h('p', { class: 'muted' }, (err as Error).message), h('div', { class: 'row' }, button('Try again', () => void load())));
    }
    if (!alive) return;
    mine.textContent = ranking.mine ? `You are #${number(ranking.mine.place)} of ${number(ranking.total)} with a rating of ${number(ranking.mine.rating)}.` : 'Finish a YouTube song or the demo song to get a rating.';
    say(
      ranking.rows.length
        ? h('ol', { class: 'player-list' }, ranking.rows.map((r) => playerRow(r, `Level ${r.level}`, h('b', { class: 'num player-rating' }, h('span', { class: 'sr-only' }, 'Rating '), number(r.rating)))))
        : h('p', { class: 'muted' }, 'Nobody has a rating yet. You can be the first.'),
    );
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !e.defaultPrevented) leave();
  };
  return {
    el,
    enter() {
      document.title = 'Ranking · Rhythm';
      window.addEventListener('keydown', onKey);
      void load();
    },
    leave() {
      alive = false;
      window.removeEventListener('keydown', onKey);
    },
  };
}
