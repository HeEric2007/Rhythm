import { go } from '../app/nav.ts';
import { ON_SITE } from '../app/platform.ts';
import { gradeFor } from '../game/judge.ts';
import { modeLabels } from '../game/mode.ts';
import { getAccount } from '../online/account.ts';
import { getCard, getPlayer, pictureAt, reportPlayer } from '../online/profile.ts';
import type { PublicProfile, PublicScore, ReportReason } from '../online/protocol.ts';
import { modsOf } from '../online/run.ts';
import { songFacts } from '../store/song-facts.ts';
import { button, openDialog } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { playerHead, scoreTiles, type ScoreTile } from '../ui/player.ts';
import { portrait } from '../ui/portraits.ts';
import { coverOf } from './best-scores.ts';
import { goOnlineFirst } from './go-online.ts';
import { homeScreen } from './home.ts';

const REASONS: Record<ReportReason, string> = { picture: 'The picture or the banner', words: 'The name or the text', score: 'A score that can not be real' };

/** Leaves whatever is open for the song. The web page has no YouTube songs. */
function openSong(song: string): (() => void) | undefined {
  if (song !== 'demo' && ON_SITE) return undefined;
  return () => {
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) d.close();
    go(homeScreen({ source: song === 'demo' ? { kind: 'demo' } : { kind: 'youtube', id: song.slice(3) } }));
  };
}

function tileOf(s: PublicScore, openSongs: boolean): ScoreTile {
  const { song, title, artist, difficulty, stars, score, accuracy, fullCombo } = s;
  return {
    title, artist, difficulty, stars, score, accuracy, fullCombo,
    cover: coverOf(song, songFacts().get(song)?.art ?? null),
    grade: gradeFor(score),
    labels: modeLabels({ mods: modsOf(s.mods), rate: s.rate, seed: 0, tune: null }),
    open: openSongs ? openSong(song) : undefined,
  };
}

export const standing = ({ rank, rating }: Pick<PublicProfile, 'rank' | 'rating'>): string => (rank ? `#${number(rank)} in the ranking, rating ${number(rating)}` : 'No rating yet');

/** Somebody's profile, as everyone sees it. `openSongs: false` where the player can't leave, as in a party. */
export function openPlayer(id: string, { openSongs = true } = {}): void {
  const body = h('div', { class: 'stack-24', role: 'status' }, h('p', { class: 'muted' }, 'Loading the profile'));
  openDialog('Profile', [body], { class: 'player-dialog' });

  const load = async (): Promise<void> => {
    let p: PublicProfile;
    try {
      p = await getPlayer(id);
    } catch (err) {
      return body.replaceChildren(h('p', { class: 'muted' }, (err as Error).message), h('div', { class: 'row' }, button('Try again', () => void load())));
    }
    const mine = p.id === getAccount()?.id;
    body.removeAttribute('role');
    body.replaceChildren(
      playerHead({ name: p.name, about: p.about, accent: p.accent, level: p.level, picture: pictureAt(p.picture), banner: pictureAt(p.banner) }, 'h2', h('p', { class: 'hint num' }, standing(p))),
      p.hidden && mine ? h('p', { class: 'hint' }, HIDDEN) : '',
      h(
        'section',
        { class: 'stack-12' },
        h('h3', null, 'Best scores'),
        p.bests.length ? scoreTiles(p.bests.map((s) => tileOf(s, openSongs)), `Best scores of ${p.name}`) : h('p', { class: 'muted' }, 'There are none to see yet.'),
      ),
      mine ? '' : reportPart(p),
    );
  };
  void load();
}

export const HIDDEN = 'Several players have reported your profile. Your own pictures and your text are hidden from others until the owner of Rhythm has looked at it.';

function reportPart({ id, name }: PublicProfile): HTMLElement {
  const box = h('div', { class: 'stack-8' });
  const problem = h('p', { class: 'form-error', role: 'alert' });
  const start = (focus = false): void => {
    const open = button('Report this player', ask, { kind: 'quiet' });
    box.replaceChildren(h('div', { class: 'row report-row' }, open));
    if (focus) open.focus();
  };
  const send = async (reason: ReportReason): Promise<void> => {
    problem.textContent = '';
    if (!(await goOnlineFirst())) return;
    try {
      await reportPlayer(id, reason);
      const thanks = h('p', { role: 'status', tabindex: '-1' }, 'Thank you. The owner of Rhythm will look at it.');
      box.replaceChildren(thanks);
      thanks.focus();
    } catch (err) {
      problem.textContent = (err as Error).message;
    }
  };
  function ask(): void {
    const reasons = (Object.keys(REASONS) as ReportReason[]).map((r) => button(REASONS[r], () => void send(r)));
    box.replaceChildren(h('h3', null, `What is wrong with ${name}'s profile?`), h('div', { class: 'row' }, reasons, button('Cancel', () => start(true), { kind: 'quiet' })), problem);
    reasons[0].focus();
    box.scrollIntoView({ block: 'nearest' });
  }
  start();
  return box;
}

/**
 * A player as a small button with picture, name and level, which opens their profile. Made for lists where only ids and
 * names are known: the rest comes in by itself, with one request for everyone who is shown at the same moment.
 */
export function playerBadge(id: string, name: string, { openSongs = true } = {}): HTMLButtonElement {
  const face = h('span', { class: 'badge-face', 'aria-hidden': 'true' }, portrait({ picture: 'note', accent: '#ffb938' }, 36));
  const words = h('b', null, name);
  const level = h('span', { class: 'num' }, '\u00a0');
  const el = h('button', { type: 'button', class: 'player-badge', onClick: () => openPlayer(id, { openSongs }) }, face, h('span', { class: 'player-row-name' }, words, level));
  void getCard(id).then((card) => {
    if (!card) return;
    face.replaceChildren(portrait({ picture: pictureAt(card.picture), accent: card.accent }, 36));
    words.textContent = card.name;
    level.textContent = `Level ${card.level}`;
  });
  return el;
}
