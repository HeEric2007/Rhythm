import { PICTURE_IDS } from '../../src/online/portraits.ts';
import type { PlayerCard } from '../../src/online/protocol.ts';

/** Columns of `players` that a card is made of, for a query that calls the table `p`. */
export const CARD = 'p.id, p.name, p.picture, p.accent, p.level, p.hidden';
export interface CardRow extends PlayerCard {
  hidden: number;
}

/** A player's own pictures are addresses; the drawn ones are names. */
export const shownPicture = (picture: string, hidden: number, instead: string): string => (hidden && picture.startsWith('/') ? instead : picture);

export const cardOf = ({ id, name, picture, accent, level, hidden }: CardRow): PlayerCard => ({ id, name, picture: shownPicture(picture, hidden, PICTURE_IDS[0]), accent, level });
