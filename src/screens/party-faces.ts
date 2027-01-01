import { getCard, pictureAt } from '../online/profile.ts';
import type { PlayerCard } from '../online/protocol.ts';
import { portrait } from '../ui/portraits.ts';
import { playerBadge } from './player.ts';

const seen = new Map<string, PlayerCard>();
const blank = (size: number): HTMLElement => portrait({ picture: 'note', accent: '#ffb938' }, size);
const draw = ({ picture, accent }: PlayerCard, size: number): HTMLElement => portrait({ picture: pictureAt(picture), accent }, size);

/** Picture, name and level. Opens the profile, but no songs from it, because that would lead out of the party. */
export function badge({ id, name }: { id: string; name: string }): HTMLElement {
  void remember(id);
  return playerBadge(id, name, { openSongs: false });
}

/** Shares the request of the badges. */
async function remember(id: string): Promise<PlayerCard | null> {
  const card = await getCard(id);
  if (card) seen.set(id, card);
  return card;
}

/** Only the picture, for places where the badge stands nearby. */
export function bigFace(id: string, size: number): HTMLElement {
  const known = seen.get(id);
  if (known) return draw(known, size);
  const el = blank(size);
  void remember(id).then((card) => card && el.replaceWith(draw(card, size)));
  return el;
}

/** For while a song is played: never asks for anything. */
export function knownFace(id: string, size: number): HTMLElement {
  const known = seen.get(id);
  return known ? draw(known, size) : blank(size);
}
