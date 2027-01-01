import { go } from '../app/nav.ts';
import type { Run, Together } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import type { GameSession } from '../game/session.ts';
import type { Insets, StageLayout } from '../game/layout.ts';
import { LIVE_EVERY_MS } from '../online/party-protocol.ts';
import { runOf } from '../online/party-rules.ts';
import type { PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { liveRanking } from './party-ranking.ts';
import { partyResults } from './party-results.ts';
import { partyScreen } from './party.ts';
import { openSettings } from './settings.ts';

/** What is different on the stage when others play the same song: it can't be paused, and nobody has to play to the end. */
export function partyPlay(party: Together, song: Song): {
  el: HTMLElement[];
  enter(game: GameSession): void;
  leave(): void;
  /** The stage has another layout. */
  place(layout: StageLayout, safe: Insets): void;
  toggleMenu(): void;
  /** The player has failed, and watches from now on. */
  out(result: PlayResult): void;
  finish(result: PlayResult, run: Run): void;
  quit(): void;
} {
  const { session } = party;
  const ranking = liveRanking(session, party.no);
  let timer = 0;
  let isOut = false;
  let unwatch = (): void => {};

  const menu = h(
    'div',
    { class: 'party-menu stack-12', hidden: true, role: 'dialog', 'aria-label': 'Menu' },
    h('p', { class: 'hint' }, 'The song goes on for everyone.'),
    button('Keep playing', () => toggleMenu(), { kind: 'note', hint: 'Esc' }),
    button('Settings', () => {
      toggleMenu();
      openSettings();
    }),
    button('Leave the song', () => quit()),
  );
  const notice = h('p', { class: 'party-out', hidden: true, role: 'status' });

  function toggleMenu(): void {
    menu.hidden = !menu.hidden;
    if (!menu.hidden) menu.querySelector('button')!.focus();
  }
  function quit(): void {
    go(partyScreen(session));
  }

  return {
    el: [ranking.el, notice, menu],
    toggleMenu,
    quit,
    enter(game) {
      let over = false;
      let told = '';
      let again = false;
      timer = window.setInterval(() => {
        game.keepUp();
        const { score, combo } = game;
        ranking.update(score, combo);
        // Once more after the last change, because the party passes things on only when there is news.
        const news = `${score} ${combo}`;
        if ((news !== told || again) && !isOut) session.send({ t: 'live', no: party.no, score, combo });
        again = news !== told;
        told = news;
      }, LIVE_EVERY_MS);
      unwatch = session.watch({
        changed() {
          // When nobody is left in the song there is nothing to watch.
          const { round } = session.party;
          if (over || round?.no !== party.no || !round.over || runOf(round, session.me)?.state !== 'out') return;
          over = true;
          game.endNow();
        },
      });
    },
    leave() {
      clearInterval(timer);
      unwatch();
      party.end();
    },
    place(layout, safe) {
      const stage = ranking.el.parentElement!;
      const taken = [...stage.querySelectorAll('.pause-button, .play-info, .fps')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      ranking.place(layout, safe, taken.map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
    },
    out(result) {
      isOut = true;
      party.report(result, true);
      notice.replaceChildren(h('b', null, 'You are out'), ' The others play on.');
      notice.hidden = false;
    },
    finish(result, run) {
      party.report(result, run.failed === true);
      go(partyResults(session, song, result, run));
    },
  };
}
