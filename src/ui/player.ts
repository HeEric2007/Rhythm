import { DIFFICULTIES, type DifficultyId, type Grade } from '../types.ts';
import { h, number, percent } from './dom.ts';
import { bannerPicture, portrait, type Face, type Picture } from './portraits.ts';

export const DIFFICULTY_NAME: Record<DifficultyId, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert' };

/** The top of a profile, a player's own or someone else's. */
export interface PlayerLook extends Face {
  name: string;
  about: string;
  banner: Picture;
  level: number;
  /** Way to the next level, 0 to 1. Only known for the player of this device. */
  share?: number;
}

/** The picture is a note, and the ring around it fills up on the way to the next level. */
export function playerHead(look: PlayerLook, heading: 'h1' | 'h2', ...below: (Node | null)[]): HTMLElement {
  return h(
    'section',
    { class: 'player-head', style: { '--accent': look.accent, '--share': String(look.share ?? 1) } },
    h('div', { class: 'player-banner', 'aria-hidden': 'true' }, bannerPicture(look.banner, look.accent)),
    h(
      'div',
      { class: 'player-id' },
      h('div', { class: 'player-ring' }, portrait(look, 128), h('b', { class: 'player-level num' }, h('span', { class: 'sr-only' }, 'Level '), String(look.level))),
      h('div', { class: 'player-words' }, h(heading, null, look.name), look.about ? h('p', { class: 'player-about' }, look.about) : null, below),
    ),
  );
}

/** One of the best scores on a profile. */
export interface ScoreTile {
  title: string;
  artist: string;
  cover: HTMLElement;
  difficulty: DifficultyId;
  stars: number;
  score: number;
  accuracy: number;
  grade: Grade;
  fullCombo: boolean;
  /** What was changed, e.g. 'Hidden'. */
  labels: string[];
  /** Missing when the song can't be opened here. */
  open?: () => void;
}

export function scoreTiles(tiles: ScoreTile[], label: string): HTMLElement {
  return h(
    'ol',
    { class: 'score-tiles', 'aria-label': label },
    tiles.map((t) => {
      const about = [`${DIFFICULTY_NAME[t.difficulty]} ★${t.stars.toFixed(1)}`, ...t.labels].join(' · ');
      const inside = [
        h('span', { class: 'tile-cover', 'aria-hidden': 'true' }, t.cover),
        h('span', { class: 'tile-grade', 'data-grade': t.grade }, t.grade),
        h('span', { class: 'tile-song' }, h('b', null, t.title), h('span', { class: 'num' }, about)),
        h('span', { class: 'tile-score num' }, h('b', null, number(t.score)), h('span', null, `${percent(t.accuracy)}${t.fullCombo ? ', full combo' : ''}`)),
      ];
      return h('li', { 'data-level': DIFFICULTIES.indexOf(t.difficulty) }, t.open ? h('button', { type: 'button', class: 'tile', onClick: t.open }, inside) : h('div', { class: 'tile' }, inside));
    }),
  );
}
