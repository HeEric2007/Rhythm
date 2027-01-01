import { go } from '../app/nav.ts';
import type { Run, Together } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import type { GameSession } from '../game/session.ts';
import { runOf } from '../online/party-rules.ts';
import type { PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { partyResults } from './party-results.ts';
import { partyScreen } from './party.ts';
import { openSettings } from './settings.ts';

const KEEP_UP_MS = 500;

/** What is different on the stage when others play the same song: it can't be paused, and nobody has to play to the end. */
export function partyPlay(party: Together, song: Song): {
  el: HTMLElement[];
  enter(session: GameSession): void;
  leave(): void;
  toggleMenu(): void;
  /** The player has failed, and watches from now on. */
  out(result: PlayResult): void;
  finish(result: PlayResult, run: Run): void;
  quit(): void;
} {
  const { session: place } = party;
  let timer = 0;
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
    go(partyScreen(place));
  }

  return {
    el: [notice, menu],
    toggleMenu,
    quit,
    enter(session) {
      let over = false;
      timer = window.setInterval(() => session.keepUp(), KEEP_UP_MS);
      unwatch = place.watch({
        changed() {
          // When nobody is left in the song there is nothing to watch.
          const { round } = place.party;
          if (over || round?.no !== party.no || !round.over || runOf(round, place.me)?.state !== 'out') return;
          over = true;
          session.endNow();
        },
      });
    },
    leave() {
      clearInterval(timer);
      unwatch();
      party.end();
    },
    out(result) {
      party.report(result, true);
      notice.replaceChildren(h('b', null, 'You are out'), ' The others play on.');
      notice.hidden = false;
    },
    finish(result, run) {
      party.report(result, run.failed === true);
      go(partyResults(place, song, result, run));
    },
  };
}
