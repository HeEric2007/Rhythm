import type { Run } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import { gradeFor } from '../game/judge.ts';
import { modeLabels } from '../game/mode.ts';
import { getAccount, onAccount } from '../online/account.ts';
import { ONLINE, OnlineError } from '../online/api.ts';
import { getBoard, hasBoard, isRanked, sendRun } from '../online/boards.ts';
import { isDrawn } from '../online/portraits.ts';
import type { Board, BoardRow, Place, PlayerCard } from '../online/protocol.ts';
import { modsOf } from '../online/run.ts';
import type { DifficultyId, PlayResult } from '../types.ts';
import { button, openDialog } from '../ui/controls.ts';
import { h, number, percent } from '../ui/dom.ts';
import { DIFFICULTY_NAME } from '../ui/player.ts';
import { portrait } from '../ui/portraits.ts';
import { goOnlineFirst } from './go-online.ts';

/** How many fit next to the song. */
const SHORT = 5;
/** Flicking through the difficulties must not ask for every one of them. */
const SETTLE_MS = 350;

/** Where a picture of another player is. */
export const pictureAt = (picture: string): string => (isDrawn(picture) ? picture : `${ONLINE}${picture}`);

export const APART = 'Your computer hears this song a little differently, so your notes are not the same as most players have. Your run is on a list of its own.';
const placeText = ({ place, total }: { place: number; total: number }): string => `#${number(place)} of ${number(total)}`;

/** A player in a list: place, face, name, and what the list is about. */
export function playerRow(p: PlayerCard & { place: number }, about: string, ...end: Node[]): HTMLElement {
  return h(
    'li',
    { class: 'player-row', 'data-me': p.id === getAccount()?.id },
    h(
      'div',
      { class: 'player-row-main' },
      h('span', { class: 'player-place num' }, number(p.place)),
      portrait({ picture: pictureAt(p.picture), accent: p.accent }, 36),
      h('span', { class: 'player-row-name' }, h('b', null, p.name), h('span', { class: 'num' }, about)),
      end,
    ),
  );
}

function boardRow(r: BoardRow): HTMLElement {
  const grade = gradeFor(r.score);
  const labels = modeLabels({ mods: modsOf(r.mods), rate: r.rate, seed: 0, tune: null });
  return playerRow(
    r,
    [percent(r.accuracy), r.fullCombo ? 'Full combo' : null, ...labels].filter(Boolean).join(' · '),
    h('b', { class: 'num' }, number(r.score)),
    h('span', { class: 'player-grade', 'data-grade': grade }, grade),
  );
}

/** The player's own place, when it is not in the list anyway. */
function ownPlace({ mine, rows }: Board): HTMLElement | null {
  if (!mine || rows.some((r) => r.id === getAccount()?.id)) return null;
  return h('div', { class: 'board-mine' }, h('p', { class: 'num' }, h('b', null, `You are ${placeText(mine)}`), ` with ${number(mine.score)}`), mine.apart ? h('p', { class: 'hint' }, APART) : null);
}

export function openBoard(title: string, difficulty: DifficultyId, board: Board): void {
  openDialog(
    'Leaderboard',
    [
      h('p', { class: 'board-of' }, h('b', null, title), h('span', { class: 'muted num' }, `${DIFFICULTY_NAME[difficulty]}, ${number(board.total)} ${board.total === 1 ? 'player' : 'players'}`)),
      h('ol', { class: 'player-list' }, board.rows.map(boardRow)),
      ownPlace(board),
    ],
    { class: 'board-dialog' },
  );
}

/** The leaderboard on the song screen. It is only asked for when it can be seen. Null for songs that only this player has. */
export function boardPanel({ meta, beatmap }: Song): { el: HTMLElement; show(difficulty: DifficultyId): void; enter(): void; leave(): void } | null {
  if (!hasBoard(meta.id)) return null;
  let shown: DifficultyId = 'normal';
  let visible = false;
  let timer = 0;
  let stopListening = (): void => {};

  const all = button('See all', () => {}, { kind: 'quiet' });
  const body = h('div', { class: 'stack-8', 'aria-live': 'polite' });
  const el = h('section', { class: 'song-board stack-8', 'aria-labelledby': 'board-title' }, h('div', { class: 'section-head' }, h('h2', { id: 'board-title' }, 'Leaderboard'), all), body);
  const say = (...nodes: (Node | string)[]): void => {
    all.hidden = true;
    body.replaceChildren(...nodes);
  };

  async function load(): Promise<void> {
    const difficulty = shown;
    if (!getAccount()) {
      return say(h('p', { class: 'muted' }, 'See how you compare with everyone who plays this song.'), h('div', { class: 'row' }, button('Show leaderboard', () => void goOnlineFirst())));
    }
    let board: Board;
    try {
      board = await getBoard(meta.id, difficulty, beatmap.version);
    } catch (err) {
      if (difficulty === shown) say(h('p', { class: 'muted' }, (err as Error).message), h('div', { class: 'row' }, button('Try again', () => void load())));
      return;
    }
    if (difficulty !== shown) return;
    if (!board.total) return say(h('p', { class: 'muted' }, `Nobody is on the ${DIFFICULTY_NAME[difficulty]} list yet. The first place is yours to take.`));
    say(h('ol', { class: 'player-list' }, board.rows.slice(0, SHORT).map(boardRow)), ownPlace({ ...board, rows: board.rows.slice(0, SHORT) }) ?? '');
    all.hidden = board.total <= SHORT;
    all.firstChild!.textContent = `See all ${number(board.total)}`;
    all.onclick = () => openBoard(meta.title, difficulty, board);
  }
  const plan = (): void => {
    el.toggleAttribute('data-list', !!getAccount());
    clearTimeout(timer);
    if (visible) timer = window.setTimeout(() => void load(), getAccount() ? SETTLE_MS : 0);
  };
  const watch = new IntersectionObserver((entries) => {
    const was = visible;
    visible = entries.some((e) => e.isIntersecting);
    if (visible && !was) plan();
  });

  return {
    el,
    show(difficulty) {
      shown = difficulty;
      plan();
    },
    enter() {
      all.hidden = true;
      watch.observe(el);
      stopListening = onAccount(plan);
    },
    leave() {
      clearTimeout(timer);
      watch.disconnect();
      stopListening();
    },
  };
}

/** On the results: where this run stands among all players. Null when it does not count for that. */
export function placeLine(song: Song, result: PlayResult, run: Run): HTMLElement | null {
  if (!isRanked(song, result, run)) return null;
  const el = h('div', { class: 'place-line', role: 'status' });
  const list = async (): Promise<void> => {
    const board = await getBoard(song.meta.id, result.difficulty, song.beatmap.version).catch(() => null);
    if (board) openBoard(song.meta.title, result.difficulty, board);
  };
  const show = (place: Place | null): void => {
    if (!place) return el.replaceChildren();
    el.replaceChildren(
      h('p', { class: 'num' }, h('b', { class: 'verdict' }, placeText(place)), place.apart ? ' on a list of its own' : ' on the leaderboard'),
      place.apart ? h('p', { class: 'hint' }, APART) : button('See the list', () => void list(), { kind: 'quiet' }),
    );
  };
  const send = (): void => {
    el.replaceChildren(h('p', { class: 'muted' }, 'Looking up your place'));
    sendRun(song, result, run).then(show, (err: unknown) => {
      const later = err instanceof OnlineError && err.code !== 'refused' && err.code !== 'bad_request';
      el.replaceChildren(h('p', { class: 'muted' }, later ? 'The leaderboard could not be reached. Your run is sent the next time you are online.' : (err as Error).message));
    });
  };
  if (getAccount()) send();
  else el.append(button('See your place online', () => void goOnlineFirst().then((account) => account && send()), { kind: 'quiet' }));
  return el;
}
