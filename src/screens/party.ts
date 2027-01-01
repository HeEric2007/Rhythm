import { SITE_URL } from '../app/links.ts';
import { go, type Screen } from '../app/nav.ts';
import { PartySession } from '../app/party.ts';
import { IN_APP } from '../app/platform.ts';
import { DEMO_META, engine } from '../app/song.ts';
import { chartFor, modeLabels, whyNotBest } from '../game/mode.ts';
import { MAX_PLAYERS, type Problem, type Seat } from '../online/party-protocol.ts';
import { cleanCode, CODE_LENGTH, playersNow, runOf, undecided } from '../online/party-rules.ts';
import { DIFFICULTIES, type DifficultyId, type PlayMode } from '../types.ts';
import { button, openDialog } from '../ui/controls.ts';
import { loadArt } from '../ui/cover.ts';
import { h, time } from '../ui/dom.ts';
import { goOnlineFirst } from './go-online.ts';
import { homeScreen } from './home.ts';
import { openMods } from './mods.ts';
import { badge } from './party-faces.ts';
import { bubble, reactionBar, winsText } from './party-parts.ts';
import { choosePartySong } from './party-song.ts';
import { playScreen } from './play.ts';
import { openSettings } from './settings.ts';
import { DIFFICULTY_NAME, lastDifficulty, rememberDifficulty } from './song.ts';

const PROBLEM: Record<Problem, string> = {
  website: 'Needs the app for this song',
  unavailable: 'The video is not available there',
  too_long: 'The song is too long',
  live: 'This is a live video',
  blocked: 'YouTube does not answer there',
  no_beat: 'No beat was found in it',
  failed: 'The song did not load',
};
/** Trying the same song again can't help with these. */
const FOR_GOOD: readonly (Problem | null | undefined)[] = ['website', 'unavailable', 'too_long', 'live'];
const MODE_REST_MS = 300;

// ---------------------------------------------------------------- the way in

/** The party this device is in. */
let current: PartySession | null = null;

/** Start a party, or join one, or go back to the one there is. `problem` is why the last one ended. */
export function openTogether(problem = '', known = ''): void {
  if (current && !current.ended && (!known || known === current.party.code)) return go(partyScreen(current));
  const error = h('p', { class: 'form-error', id: 'code-error', role: 'alert' }, problem);
  const input = h('input', {
    id: 'party-code', type: 'text', class: 'code-input', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go',
    value: known, 'aria-describedby': 'code-error',
  });
  let busy = false;
  const enter = async (getCode: () => Promise<string>): Promise<void> => {
    if (busy) return;
    busy = true;
    error.textContent = '';
    dialog.el.toggleAttribute('data-busy', true);
    try {
      const account = await goOnlineFirst();
      if (account) {
        const session = await PartySession.join(await getCode(), account, lastDifficulty(), begin);
        // Whoever closed the dialog has changed their mind.
        if (!dialog.el.open) return session.leave();
        dialog.close();
        if (current && !current.ended) current.leave();
        current = session;
        go(partyScreen(session));
      }
    } catch (err) {
      error.textContent = err instanceof Error ? err.message : 'That did not work. Try again.';
    } finally {
      busy = false;
      dialog.el.toggleAttribute('data-busy', false);
    }
  };
  const form = h(
    'form',
    {
      class: 'link-form stack-12',
      novalidate: true,
      onSubmit: (e: Event) => {
        e.preventDefault();
        const code = cleanCode(input.value);
        if (code) void enter(() => Promise.resolve(code));
        else error.textContent = `A code has ${CODE_LENGTH} letters and numbers. Ask whoever started the party.`;
      },
    },
    h('label', { for: 'party-code' }, 'Join with a code'),
    h('div', { class: 'link-row' }, input, button('Join', () => {}, { type: 'submit', kind: known ? 'note' : 'receptor' })),
    error,
  );
  const dialog = openDialog(
    'Play together',
    [
      h('p', null, `Play the same song at the same moment, up to ${MAX_PLAYERS} players, each on their own device.`),
      h('div', { class: 'row' }, button('Start a party', () => void enter(PartySession.create), { kind: known ? 'receptor' : 'note' })),
      form,
      h('p', { class: 'hint' }, 'Others in the party see your name and your score.'),
    ],
    { class: 'dialog-small together' },
  );
  if (known) input.form!.querySelector('button')!.focus();
  // On a touch screen this would bring up the keyboard, over the button to start one.
  else if (matchMedia('(hover: hover)').matches) input.focus();
}

/** For links like /#party=K7M4Q. Null when the address has no code. */
export const invitedTo = (hash: string): string | null => (hash.startsWith('#party=') ? cleanCode(hash) : null);

const begin: Parameters<typeof PartySession.join>[3] = (song, { difficulty }, together) => {
  // An open dialog would cover the stage.
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
  go(playScreen(song, difficulty, { mode: together.session.party.round!.mode, party: together }));
};

// ---------------------------------------------------------------- the lobby

interface Row {
  el: HTMLElement;
  show(seat: Seat): void;
  say(no: number): void;
}

function playerRow(session: PartySession, { id, name }: Seat): Row {
  const tags = h('span', { class: 'hint num' });
  const status = h('span', { class: 'seat-state' });
  const fill = h('i');
  const track = h('div', { class: 'progress-track', hidden: true }, fill);
  const says = bubble();
  const remove = h('button', { type: 'button', class: 'track-remove', hidden: true, 'aria-label': `Remove ${name}`, onClick: () => askToRemove() }, '×');

  const askToRemove = (): void => {
    const dialog = openDialog('Remove this player?', [
      h('p', null, h('b', null, name), ' has to leave, and can not come back to this party.'),
      h('div', { class: 'row' }, button('Remove', () => { session.send({ t: 'remove', id }); dialog.close(); }), button('Keep playing together', () => dialog.close(), { kind: 'note' })),
    ], { class: 'dialog-small' });
  };
  const el = h('li', { class: 'seat' }, h('div', { class: 'seat-text' }, h('div', { class: 'seat-name' }, badge({ id, name }), says.el), h('div', { class: 'seat-more' }, status, tags), track), remove);

  return {
    el,
    say: says.say,
    show(seat) {
      const { party, me } = session;
      const wins = party.wins[id] ?? 0;
      tags.textContent = [id === party.host && 'Host', id === me && 'You', wins > 0 && winsText(wins)].filter(Boolean).join(' · ');
      status.textContent = stateText(session, seat);
      el.dataset.state = seat.lostAt ? 'lost' : seat.state;
      track.hidden = seat.state !== 'loading' || seat.lostAt > 0;
      fill.style.transform = `scaleX(${seat.ratio})`;
      remove.hidden = !session.hosting || id === me;
    },
  };
}

function stateText({ party }: PartySession, seat: Seat): string {
  if (seat.lostAt) return 'Lost the connection';
  const run = party.round && !party.round.over ? runOf(party.round, seat.id) : undefined;
  if (run?.state === 'playing') return 'Playing';
  switch (seat.state) {
    case 'waiting': return party.song ? 'Getting the song' : 'Here';
    case 'loading': return seat.ratio ? `Getting the song, ${Math.round(seat.ratio * 100)}%` : 'Getting the song';
    // The host says yes by starting.
    case 'choosing': return `${seat.id === party.host ? 'Ready' : 'Choosing'}, ${DIFFICULTY_NAME[seat.difficulty]}`;
    case 'ready': return `Ready, ${DIFFICULTY_NAME[seat.difficulty]}`;
    case 'failed': return PROBLEM[seat.problem ?? 'failed'];
    case 'sitting': return 'Sits this one out';
  }
}

export function partyScreen(session: PartySession): Screen {
  const { me } = session;
  const { code } = session.party;
  const rows = new Map<string, Row>();
  const list = h('ul', { class: 'seats' });
  const count = h('span', { class: 'muted num' });
  const offline = h('p', { class: 'notice', role: 'status', hidden: true }, 'The connection broke. Trying to get back in.');

  // ---- the code
  const copied = h('p', { class: 'hint', role: 'status' });
  const copy = async (text: string, what: string): Promise<void> => {
    const ok = await Promise.resolve(navigator.clipboard?.writeText(text).then(() => true)).catch(() => false);
    copied.textContent = ok ? `${what} copied. Send it to your friends.` : text;
  };
  const invite = `${SITE_URL}#party=${code}`;
  const codeCard = h(
    'section',
    { class: 'party-code stack-12', 'aria-labelledby': 'party-code-title' },
    h('h2', { id: 'party-code-title', class: 'muted' }, 'Party code'),
    h('p', { class: 'code num' }, h('span', { 'aria-hidden': 'true' }, code), h('span', { class: 'sr-only' }, [...code].join(' '))),
    h('div', { class: 'row' }, button('Copy code', () => void copy(code, 'Code')), button('Copy invite link', () => void copy(invite, 'Link'))),
    copied,
    h('p', { class: 'hint' }, 'In the app, friends choose Play together and type the code. The link opens the website, where only the demo song can be played.'),
  );

  // ---- the song
  const cover = h('div', { class: 'party-cover' });
  const title = h('h2', null);
  const about = h('p', { class: 'muted num' });
  const choose = button('Choose a song', () => void choosePartySong(session));
  let modeTimer = 0;
  /** Chosen, but not yet sent. */
  let nextMode: PlayMode | null = null;
  const mods = button('Mods', () =>
    openMods(nextMode ?? session.party.mode, (mode) => {
      nextMode = mode;
      clearTimeout(modeTimer);
      modeTimer = window.setTimeout(sendMode, MODE_REST_MS);
    }),
  );
  const sendMode = (): void => {
    clearTimeout(modeTimer);
    if (nextMode) session.send({ t: 'mode', mode: nextMode });
    nextMode = null;
  };
  const modsLine = h('p', { class: 'party-mods' });
  const songCard = h('section', { class: 'party-song stack-12', 'aria-label': 'The song' }, h('div', { class: 'party-song-row' }, cover, h('div', { class: 'stack-4' }, title, about)), h('div', { class: 'row' }, choose, mods), modsLine);
  let shownSong: unknown;

  function showSong(): void {
    const { party, song, hosting, resting } = session;
    const meta = song?.meta ?? (party.song?.kind === 'demo' ? DEMO_META : null);
    title.textContent = meta?.title ?? (party.song ? 'A song from YouTube' : hosting ? 'Which song?' : 'No song yet');
    about.textContent = !party.song ? (hosting ? 'You are the host, so you choose.' : `${hostName()} is choosing one.`) : meta ? [meta.artist, song && time(song.beatmap.durationMs)].filter(Boolean).join(' · ') : session.seat?.state === 'failed' ? '' : 'You see what it is when it is here.';
    if (shownSong !== song) {
      shownSong = song;
      cover.replaceChildren();
      if (song) void loadArt(song.meta, song.beatmap.energy).then((art) => shownSong === song && cover.replaceChildren(art as HTMLElement));
    }
    cover.hidden = !party.song;
    choose.hidden = mods.hidden = !hosting;
    choose.disabled = mods.disabled = !resting;
    choose.className = `btn ${party.song ? 'btn-receptor' : 'btn-note'}`;
    choose.firstChild!.textContent = party.song ? 'Another song' : 'Choose a song';
    const labels = modeLabels(party.mode);
    const warning = whyNotBest(party.mode);
    modsLine.hidden = !labels.length;
    modsLine.replaceChildren(h('b', null, labels.join(', ')), warning ? `. ${warning}` : '');
  }

  const hostName = (): string => session.party.seats.find((s) => s.id === session.party.host)?.name ?? 'The host';

  // ---- this player
  const radios = DIFFICULTIES.map((id) =>
    h('label', null, h('input', { type: 'radio', name: 'party-difficulty', value: id, checked: id === session.seat?.difficulty, onChange: () => pick(id) }), h('span', null, h('b', null, DIFFICULTY_NAME[id]), h('span', { class: 'num' }))),
  );
  const pick = (id: DifficultyId): void => {
    rememberDifficulty(id);
    session.send({ t: 'difficulty', difficulty: id });
  };
  const difficulty = h('fieldset', { class: 'field choice party-diffs' }, h('legend', null, 'Your difficulty'), h('div', { class: 'choice-row' }, radios), h('p', { class: 'hint' }, 'Everyone picks their own. A perfect run is worth 1,000,000 on each.'));
  let shownStars = '';
  function showDifficulty(): void {
    const { song, party } = session;
    difficulty.hidden = !song;
    const key = `${party.songNo} ${party.mode.mods.join()} ${!!song}`;
    if (!song || key === shownStars) return;
    shownStars = key;
    DIFFICULTIES.forEach((id, i) => (radios[i].querySelector('.num')!.textContent = `★ ${chartFor(song.beatmap, id, party.mode).stars.toFixed(1)}`));
  }

  // ---- what to do next
  const status = h('p', { class: 'party-status', role: 'status' });
  const ready = button('Ready', () => sayReady(session), { kind: 'note', class: 'btn-wide' });
  const unready = button('Not ready', () => session.unready());
  const start = button('Start', () => void begin(), { kind: 'note', class: 'btn-wide' });
  const again = button('Try again', () => session.retry(), { kind: 'note' });
  const sit = button('Sit this one out', () => session.say('sitting'), { kind: 'quiet' });
  const back = button('Play this one after all', () => (session.song && session.trouble === '' ? session.say('choosing') : session.retry()));
  const actions = h('div', { class: 'row party-actions' }, start, ready, unready, again, back, sit);

  async function begin(): Promise<void> {
    void engine.unlock();
    sendMode();
    session.send({ t: 'start', anyway: undecided(session.party).length > 0 });
  }

  function showActions(): void {
    const { party, hosting, resting, connected } = session;
    const seat = session.seat;
    const state = party.song && seat && resting && connected ? seat.state : null;
    const waitFor = undecided(party).filter((s) => s.id !== me).map((s) => s.name);
    const canStart = resting && connected && playersNow(party).length > 0;
    start.hidden = !hosting || !party.song || !resting;
    start.disabled = !canStart;
    start.firstChild!.textContent = waitFor.length && canStart ? 'Start without those who are not ready' : 'Start';
    const comes = state === 'loading' || state === 'waiting';
    const early = comes && session.readyEarly;
    ready.hidden = hosting || early || !(state === 'choosing' || comes);
    unready.hidden = hosting || !(state === 'ready' || early);
    again.hidden = state !== 'failed' || FOR_GOOD.includes(seat?.problem);
    back.hidden = state !== 'sitting';
    sit.hidden = !(state === 'choosing' || state === 'loading' || state === 'failed' || state === 'waiting');
    const text =
      !resting ? 'A song is being played. You are in for the next one.'
      : !party.song ? (hosting && party.seats.length === 1 ? 'Send the code to your friends, and choose a song while you wait.' : '')
      : state === 'failed' ? session.trouble
      : state === 'sitting' ? 'You sit this one out.'
      : early ? 'You are ready as soon as the song is here.'
      : comes ? 'Your device gets the song and finds its beats.'
      : waitFor.length ? `Waiting for ${names(waitFor)}.`
      : hosting ? (party.seats.length > 1 ? 'Everyone is ready.' : 'You are the only one here so far.')
      : state === 'ready' ? `${hostName()} starts the song.` : '';
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle('form-error', state === 'failed');
    status.hidden = !text;
  }

  // ---- everyone
  function showPlayers(): void {
    const { seats } = session.party;
    for (const [id, row] of rows) {
      if (seats.some((s) => s.id === id)) continue;
      row.el.remove();
      rows.delete(id);
    }
    for (const seat of seats) {
      let row = rows.get(seat.id);
      if (!row) {
        rows.set(seat.id, (row = playerRow(session, seat)));
        list.append(row.el);
      }
      row.show(seat);
    }
    count.textContent = `${seats.length} of ${MAX_PLAYERS}`;
  }

  const paint = (): void => {
    offline.hidden = session.connected;
    el.toggleAttribute('data-alone', session.party.seats.length === 1);
    showPlayers();
    showSong();
    showDifficulty();
    showActions();
  };
  const leave = (): void => {
    session.leave();
    go(homeScreen());
  };

  const el = h(
    'main',
    { class: 'party' },
    h('header', { class: 'bar' }, button('Leave the party', leave, { kind: 'quiet' }), button('Settings', () => openSettings(), { kind: 'quiet' })),
    h('h1', { class: 'sr-only' }, 'Your party'),
    offline,
    h(
      'div',
      { class: 'party-panes' },
      h('div', { class: 'party-about' }, songCard, codeCard),
      h(
        'div',
        { class: 'stack-24' },
        h('section', { class: 'stack-12', 'aria-labelledby': 'players-title' }, h('div', { class: 'field-head' }, h('h2', { id: 'players-title' }, 'Players'), count), list, reactionBar(session)),
        difficulty,
        h('div', { class: 'party-go stack-12' }, status, actions),
      ),
    ),
  );

  let unwatch = (): void => {};
  return {
    el,
    enter() {
      document.title = 'Party · Rhythm';
      // After a reload the way back in is in the address.
      if (!IN_APP) history.replaceState(null, '', `${location.pathname}#party=${code}`);
      if (session.ended) return farewell(session.ended, code);
      paint();
      unwatch = session.watch({
        changed: paint,
        react: (id, no) => rows.get(id)?.say(no),
        gone: (why) => farewell(why, code),
      });
    },
    leave() {
      unwatch();
      clearTimeout(modeTimer);
      if (!IN_APP) history.replaceState(null, '', location.pathname);
    },
  };
}

/** The sound may only start after a click, and the start itself is none. */
export function sayReady(session: PartySession): void {
  void engine.unlock();
  session.ready();
}

const names = (list: string[]): string => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** The party is over for this player, who did not choose that. */
export function farewell(why: string, code: string): void {
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
  go(homeScreen());
  openTogether(why, /connection|another window/.test(why) ? code : '');
}

