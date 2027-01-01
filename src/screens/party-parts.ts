import type { PartySession } from '../app/party.ts';
import { REACTIONS } from '../online/party-protocol.ts';
import { h } from '../ui/dom.ts';

const SHOWN_MS = 3500;
/** The server lets one through per second. */
const REST_MS = 1100;

/** What can be said, as buttons. */
export function reactionBar(session: PartySession): HTMLElement {
  const buttons = REACTIONS.map((text, no) =>
    h('button', {
      type: 'button', class: 'reaction',
      onClick: () => {
        session.send({ t: 'react', no });
        buttons.forEach((b) => b.setAttribute('aria-disabled', 'true'));
        setTimeout(() => buttons.forEach((b) => b.removeAttribute('aria-disabled')), REST_MS);
      },
    }, text),
  );
  return h('div', { class: 'reactions', role: 'group', 'aria-label': 'Say something' }, buttons);
}

/** Room for what one player says, next to their name. */
export function bubble(): { el: HTMLElement; say(no: number): void } {
  let timer = 0;
  const el = h('span', { class: 'bubble', hidden: true });
  return {
    el,
    say(no) {
      el.textContent = REACTIONS[no] ?? '';
      el.hidden = true;
      // Starts the movement again.
      void el.offsetWidth;
      el.hidden = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => (el.hidden = true), SHOWN_MS);
    },
  };
}

export const placeName = (place: number): string => `${place}${place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th'}`;
export const winsText = (wins: number): string => (wins === 1 ? '1 win' : `${wins} wins`);
