import type { PlayerCard } from '../../src/online/protocol.ts';

/** Columns of `players` that a card is made of, for a query that calls the table `p`. */
export const CARD = 'p.id, p.name, p.picture, p.accent, p.level';
export type CardRow = PlayerCard;

export const cardOf = ({ id, name, picture, accent, level }: CardRow): PlayerCard => ({ id, name, picture, accent, level });
