import { levelAt } from '../game/xp.ts';
import { keepPicture, ownPictureBytes } from '../store/own-pictures.ts';
import { getProfile, updateProfile, type Profile } from '../store/profile.ts';
import { getProgress } from '../store/progress.ts';
import { readJson, writeJson } from '../store/storage.ts';
import { askAsMe, getAccount, onAccount, setAccount } from './account.ts';
import { ask, ONLINE, OnlineError } from './api.ts';
import { forgetFresh, fresh } from './boards.ts';
import { BANNER_IDS, isDrawn, PICTURE_IDS, webpSize, type BannerId, type PictureId, type Slot } from './portraits.ts';
import type { Account, PlayerCard, ProfileChange, PublicProfile, ReportReason } from './protocol.ts';
import { isPublicSong } from './run.ts';

/* ---------- Other players ---------- */

/** Where a picture or a banner of another player is. */
export const pictureAt = (picture: string): string => (isDrawn(picture) ? picture : `${ONLINE}${picture}`);

export const getPlayer = (id: string): Promise<PublicProfile> => fresh(`/players/${id}`);

export const reportPlayer = (id: string, reason: ReportReason): Promise<unknown> => askAsMe('POST', `/players/${id}/reports`, { body: { reason } });

const CARD_MS = 5 * 60_000;
/** As many as the server answers at once. */
const CARDS_AT_ONCE = 20;
type Waiting = (card: PlayerCard | null) => void;
const cards = new Map<string, { at: number; card: Promise<PlayerCard | null> }>();
let asked = new Map<string, Waiting>();

async function askForCards(): Promise<void> {
  const all = [...asked];
  asked = new Map();
  for (let i = 0; i < all.length; i += CARDS_AT_ONCE) {
    const some = all.slice(i, i + CARDS_AT_ONCE);
    const found = await ask<PlayerCard[]>('GET', `/players?ids=${some.map(([id]) => id).sort().join(',')}`).catch(() => null);
    for (const [id, done] of some) {
      if (!found) cards.delete(id);
      done(found?.find((c) => c.id === id) ?? null);
    }
  }
}

/** What stands next to a player's name. Everyone asked for at the same moment is one request. Null when they are gone. */
export function getCard(id: string): Promise<PlayerCard | null> {
  const known = cards.get(id);
  if (known && Date.now() - known.at < CARD_MS) return known.card;
  const card = new Promise<PlayerCard | null>((done) => {
    if (!asked.size) setTimeout(() => void askForCards());
    asked.set(id, done);
  });
  cards.set(id, { at: Date.now(), card });
  return card;
}
if (ONLINE) onAccount(() => cards.clear());

/* ---------- The player's own profile ---------- */

const KEY = 'rhythm.online.profile';
const SLOTS = ['picture', 'banner'] as const;
const DRAWN = { picture: PICTURE_IDS[0], banner: BANNER_IDS[0] };

/** What the server has of this device's profile, so that only changes are sent, and changes made elsewhere are seen. */
interface Shown {
  player: string;
  /** The profile as it was here at that moment. */
  look: string;
  /** What others see: a drawn one or an address. */
  picture: string;
  banner: string;
  /** Tells the player's own files apart. */
  files: Record<Slot, string>;
}

function lastShown(player: string): Shown | null {
  const s = readJson(KEY) as Partial<Shown> | null;
  return s && s.player === player && typeof s.look === 'string' && s.files && typeof s.files === 'object' ? (s as Shown) : null;
}

/** FNV-1a. It only has to notice that a file is another one. */
function markOf(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  return `${bytes.length}:${(hash >>> 0).toString(36)}`;
}

interface Look {
  change: ProfileChange;
  /** Own files that others can see. */
  bytes: Partial<Record<Slot, Uint8Array<ArrayBuffer>>>;
  files: Record<Slot, string>;
  /** Slots with a file that only this browser can show. */
  unsent: Slot[];
  mark: string;
}

async function lookOf(profile: Profile, account: Account): Promise<Look> {
  // Nobody learns of songs from the player's own files. When those are all that was chosen, the best ones are shown.
  const chosen = profile.bests?.filter((key) => isPublicSong(key.split('|')[0])) ?? null;
  const bests = profile.bests?.length && !chosen?.length ? null : chosen;
  const look: Look = { change: { ...profile, name: profile.name || account.name, bests, level: levelAt(getProgress().xp).level }, bytes: {}, files: { picture: '', banner: '' }, unsent: [], mark: '' };
  for (const slot of SLOTS) {
    if (profile[slot] !== 'own') continue;
    const bytes = await ownPictureBytes(slot);
    if (bytes && webpSize(bytes)) {
      look.bytes[slot] = bytes;
      look.files[slot] = markOf(bytes);
    } else {
      // Safari can't write WebP, and the server takes nothing else.
      look.change[slot] = DRAWN[slot];
      if (bytes) look.unsent.push(slot);
    }
  }
  // The level goes along with every run, so it alone is no reason to send a profile.
  const { level: _, ...rest } = look.change;
  look.mark = JSON.stringify([rest, look.files]);
  return look;
}

async function send(): Promise<void> {
  const account = getAccount();
  if (!ONLINE || !account) return;
  const look = await lookOf(getProfile(), account);
  const before = lastShown(account.id);
  if (before?.look === look.mark) return;
  const now = await askAsMe<Record<Slot | 'name', string>>('PUT', '/me', { body: look.change });
  for (const slot of SLOTS) {
    const bytes = look.bytes[slot];
    if (bytes && (isDrawn(now[slot]) || before?.files[slot] !== look.files[slot])) now[slot] = (await askAsMe<{ path: string }>('PUT', `/me/${slot}`, { bytes })).path;
  }
  if (getAccount()?.id !== account.id) return;
  writeJson(KEY, { player: account.id, look: look.mark, picture: now.picture, banner: now.banner, files: look.files } satisfies Shown);
  if (now.name !== account.name) setAccount({ ...account, name: now.name });
  cards.clear();
  forgetFresh();
}

let last: Promise<unknown> = Promise.resolve();

/** One after the other, so that an older profile never lands on a newer one. Never rejects: answers with a message for the player, or null. */
function inTurn(work: () => Promise<void>): Promise<string | null> {
  const done = last.then(work).then(
    () => null,
    (err: unknown) => (err as Error).message,
  );
  last = done;
  return done;
}

/** Shows others what the profile looks like now. Sends nothing when nothing has changed. What fails is tried again at the next start. */
export const publishProfile = (): Promise<string | null> => inTurn(send);

/** Own files that others do not see, because this browser can't write the format for it. */
export async function unsentPictures(): Promise<Slot[]> {
  const account = getAccount();
  return ONLINE && account ? (await lookOf(getProfile(), account)).unsent : [];
}

/** Takes over what the server has. What this device has sent itself is here already. */
async function adopt(profile: PublicProfile, account: Account): Promise<void> {
  const before = lastShown(account.id);
  const change: Partial<Profile> = { name: profile.name, accent: profile.accent };
  // While a profile is hidden, its text and pictures can't be told from empty ones.
  if (!profile.hidden) {
    change.about = profile.about;
    for (const slot of SLOTS) {
      const there = profile[slot];
      if (before?.[slot] === there) continue;
      if (isDrawn(there)) {
        Object.assign(change, slot === 'picture' ? { picture: there as PictureId } : { banner: there as BannerId });
        continue;
      }
      const reply = await fetch(pictureAt(there));
      if (!reply.ok) throw new Error('Your picture could not be loaded. Try again.');
      await keepPicture(slot, await reply.arrayBuffer());
      change[slot] = 'own';
    }
  }
  if (!before) change.bests = profile.chosen ? profile.bests.map((s) => `${s.song}|${s.difficulty}`) : null;
  updateProfile(change);
  const { mark, files } = await lookOf(getProfile(), account);
  writeJson(KEY, { player: account.id, look: mark, picture: profile.picture, banner: profile.banner, files } satisfies Shown);
  if (profile.name !== account.name) setAccount({ ...account, name: profile.name });
}

/** Whether the server has something else than this device has sent: the player changed it on another computer. */
function changedElsewhere(profile: PublicProfile, shown: Shown, mine: Profile): boolean {
  const look = { name: profile.name, accent: profile.accent, ...(profile.hidden ? {} : { about: profile.about }) };
  return (!profile.hidden && SLOTS.some((slot) => shown[slot] !== profile[slot])) || Object.entries(look).some(([key, value]) => mine[key as keyof Profile] !== value);
}

/** The player's own profile as others see it. Sends what is still waiting first, and takes over what was changed on another computer. */
export async function getOwnPlayer(): Promise<{ profile: PublicProfile; problem: string | null }> {
  const problem = await publishProfile();
  const account = getAccount();
  if (!account) throw new Error('This device is not online any more.');
  const profile = await getPlayer(account.id).catch(async (err: unknown) => {
    // Deleted on another computer: this one finds out here, and forgets the account.
    if (err instanceof OnlineError && err.code === 'not_found') await askAsMe('GET', '/me');
    throw err;
  });
  await inTurn(async () => {
    const shown = lastShown(account.id);
    const mine = getProfile();
    // Never over something the player has changed here in the meantime.
    if (shown && shown.look === (await lookOf(mine, account)).mark && changedElsewhere(profile, shown, mine)) await adopt(profile, account);
  });
  return { profile, problem };
}

/* ---------- The account ---------- */

/** With this, another computer is the same player. */
export const accountCode = ({ id, secret }: Account): string => `${id}.${secret}`;

/** Makes this computer the player that a code belongs to, and brings their profile here. Scores and levels here stay. */
export async function useAccountCode(code: string): Promise<Account> {
  const match = /^([2-9a-z]{10})\.([2-9a-z]{32})$/.exec(code.replace(/\s/g, '').toLowerCase());
  if (!match) throw new Error('That is not an account code. Copy all of it, from your profile on the other computer.');
  const [, id, secret] = match;
  const { name } = await ask<{ name: string }>('GET', '/me', { account: { id, secret, name: '' } }).catch((err: Error & { code?: string }) => {
    throw err.code === 'not_signed_in' ? new Error('No player has this code. Check that you copied all of it.') : err;
  });
  const account: Account = { id, secret, name };
  forgetFresh();
  await adopt(await getPlayer(id), account);
  setAccount(account);
  return account;
}

/** Everything on the server goes. What is on this computer stays. */
export async function deleteOnlineProfile(): Promise<void> {
  await last;
  await askAsMe('DELETE', '/me');
  writeJson(KEY, null);
  setAccount(null);
}
