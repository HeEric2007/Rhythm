import { go, type Screen } from '../app/nav.ts';
import { settle } from '../app/outcome.ts';
import { reportOf, type PartySession } from '../app/party.ts';
import type { Run } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import { gradeFor } from '../game/judge.ts';
import { modeLabels } from '../game/mode.ts';
import type { PartyRun } from '../online/party-protocol.ts';
import { ranked, seatOf } from '../online/party-rules.ts';
import type { PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { h, number, percent } from '../ui/dom.ts';
import { placeLine } from './board.ts';
import { earnedStrip } from './earned.ts';
import { badge, bigFace } from './party-faces.ts';
import { bubble, placeName, reactionBar, winsText } from './party-parts.ts';
import { choosePartySong } from './party-song.ts';
import { farewell, partyScreen, sayReady } from './party.ts';
import { DIFFICULTY_NAME } from './song.ts';

/** Everyone's result of a song played together. They come in one after the other. */
export function partyResults(session: PartySession, song: Song, result: PlayResult, run: Run): Screen {
  const { no } = run.party!;
  const { songNo } = session.party;
  const { progress, daily } = settle(song, result, run);
  const bubbles = new Map<string, ReturnType<typeof bubble>>();
  const podium = h('ol', { class: 'podium', 'aria-hidden': 'true' });
  const table = h('ol', { class: 'standings' });
  const verdict = h('p', { class: 'party-verdict', role: 'status' });
  const notice = h('p', { class: 'notice', hidden: true, role: 'status' });
  const own: PartyRun = { id: session.me, name: session.seat?.name ?? 'You', difficulty: result.difficulty, state: run.failed ? 'out' : 'done', result: reportOf(result, run.failed === true) };
  let runs: PartyRun[] = [own];
  let shown = '';

  const say = (id: string): HTMLElement => {
    let b = bubbles.get(id);
    if (!b) bubbles.set(id, (b = bubble()));
    return b.el;
  };
  const gradeOf = (r: PartyRun): string => (r.result ? gradeFor(r.result.score) : '');

  function row(r: PartyRun, place: number): HTMLElement {
    const { result: has } = r;
    const wins = session.party.wins[r.id] ?? 0;
    return h(
      'li',
      { class: 'standing', 'data-me': r.id === session.me, 'data-none': !has },
      h('span', { class: 'standing-place num' }, has ? String(place) : '·'),
      h('div', { class: 'seat-text' },
        h('div', { class: 'seat-name' }, badge(r), say(r.id)),
        h('div', { class: 'seat-more num' }, h('span', { class: 'hint' }, [r.id === session.me && 'You', DIFFICULTY_NAME[r.difficulty], wins > 0 && winsText(wins)].filter(Boolean).join(' · ')), h('span', { class: 'seat-state' }, has ? `${percent(has.accuracy)}, ${has.maxCombo}× combo${has.out ? ', out early' : ''}` : r.state === 'left' ? 'Left the song' : seatOf(session.party, r.id)?.lostAt === 0 ? 'Still playing' : 'Lost the connection'))),
      has ? h('b', { class: 'standing-score num' }, number(has.score)) : null,
      has ? h('b', { class: 'standing-grade', 'data-grade': gradeOf(r), 'aria-label': `Grade ${gradeOf(r)}` }, gradeOf(r)) : null,
    );
  }

  /** The first three, as steps. */
  function step(r: PartyRun, place: number): HTMLElement {
    return h('li', { 'data-place': place, style: { '--at': String(place) } },
      bigFace(r.id, place === 1 ? 72 : 52), h('b', { class: 'podium-name' }, r.name), h('span', { class: 'num' }, number(r.result!.score)),
      h('div', { class: 'podium-block' }, h('b', null, placeName(place))));
  }

  // ---- the next song, without a way around through the lobby
  const back = (): void => (session.ended ? farewell(session.ended, session.party.code) : go(partyScreen(session)));
  const nextLine = h('p', { class: 'party-next', role: 'status', hidden: true });
  const choose = button('Choose the next song', () => void choosePartySong(session, back), { kind: 'note' });
  const readyButton = button('Ready for it', () => ready(), { kind: 'note', hint: 'Enter' });
  const backButton = button('Back to the party', back, { kind: 'note' });
  const ready = (): void => {
    sayReady(session);
    back();
  };

  function showNext(): void {
    const { party, hosting, resting, ended, seat } = session;
    const comes = party.songNo !== songNo && !ended;
    const state = seat?.state;
    choose.hidden = !hosting || !resting || !!ended;
    readyButton.hidden = hosting || !comes || !resting || state === 'failed' || state === 'sitting';
    backButton.className = `btn ${choose.hidden && readyButton.hidden ? 'btn-note' : 'btn-receptor'}`;
    const host = seatOf(party, party.host)?.name ?? 'The host';
    const text =
      ended ? ''
      : !resting && party.round?.no !== no ? 'The next song is being played. You are in for the one after it.'
      : !comes ? ''
      : state === 'failed' ? 'The next song did not load on your device.'
      : session.song ? `Next song: ${session.song.meta.title}.`
      : `${host} has picked the next song. It is on its way to you.`;
    if (nextLine.textContent !== text) nextLine.textContent = text;
    nextLine.hidden = !text;
  }

  const paint = (): void => {
    showNext();
    const { round } = session.party;
    // The host may have moved on to another song, but this one's results stay as they were.
    if (round?.no === no) {
      const mine = round.runs.map((r) => (r.id === own.id && !r.result ? own : r));
      runs = ranked(mine);
      const won = round.winners.map((id) => runs.find((r) => r.id === id)!.name);
      const text = !round.over ? 'The others are still playing.' : won.length === 1 ? (round.winners[0] === session.me ? 'You win.' : `${won[0]} wins.`) : won.length ? `A draw: ${won.join(' and ')}.` : '';
      if (verdict.textContent !== text) verdict.textContent = text;
      verdict.hidden = !text;
    }
    const key = JSON.stringify([runs, session.party.wins, session.party.seats.map((s) => s.lostAt > 0)]);
    if (key === shown) return;
    shown = key;
    /** Equal scores share a place. */
    const places = runs.map((r) => 1 + runs.filter((o) => (o.result?.score ?? -1) > (r.result?.score ?? -1)).length);
    const steps = runs.slice(0, 3).filter((r) => r.result);
    // Not a contest with only one.
    podium.hidden = runs.length < 2;
    podium.replaceChildren(...steps.map((r, i) => step(r, places[i])));
    table.replaceChildren(...runs.map((r, i) => row(r, places[i])));
  };

  const el = h(
    'main',
    { class: 'results party-results' },
    h('header', { class: 'results-head' }, h('b', null, song.meta.title), h('span', { class: 'muted' }, ['Party', ...(result.mode ? modeLabels(result.mode) : [])].join(', '))),
    h('h1', { class: 'sr-only' }, 'Results'),
    notice,
    podium,
    h('section', { class: 'stack-16', 'aria-label': 'Everyone' }, verdict, table, reactionBar(session), placeLine(song, result, run)),
    run.failed ? h('p', { class: 'muted' }, 'You did not play to the end, so this run is only for the party.') : null,
    progress && earnedStrip(progress, daily),
    h('div', { class: 'results-actions stack-12' }, nextLine, h('div', { class: 'row' }, choose, readyButton, backButton)),
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'Escape' && !(e.key === 'Enter' && !(e.target instanceof HTMLButtonElement))) return;
    e.preventDefault();
    if (e.key === 'Enter' && !readyButton.hidden) ready();
    else back();
  };
  const ended = (why: string): void => {
    notice.textContent = why;
    notice.hidden = false;
    showNext();
  };

  let unwatch = (): void => {};
  return {
    el,
    enter() {
      document.title = `Results · ${song.meta.title} · Rhythm`;
      window.addEventListener('keydown', onKey);
      paint();
      if (session.ended) ended(session.ended);
      unwatch = session.watch({ changed: paint, react: (id, no) => bubbles.get(id)?.say(no), gone: ended });
    },
    leave() {
      unwatch();
      window.removeEventListener('keydown', onKey);
    },
  };
}
