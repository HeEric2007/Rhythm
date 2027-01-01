import { levelAt } from '../game/xp.ts';
import { getProfile, updateProfile } from '../store/profile.ts';
import { getProgress } from '../store/progress.ts';
import { readJson, writeJson } from '../store/storage.ts';
import { ask, OnlineError } from './api.ts';
import type { Account } from './protocol.ts';

const KEY = 'rhythm.online';
const listeners = new Set<(account: Account | null) => void>();

/** Null until the player goes online for the first time. Nothing is sent before that. */
export function getAccount(): Account | null {
  const a = readJson(KEY) as Partial<Account> | null;
  return a && typeof a.id === 'string' && typeof a.secret === 'string' && typeof a.name === 'string' ? { id: a.id, secret: a.secret, name: a.name } : null;
}

export function setAccount(account: Account | null): void {
  writeJson(KEY, account);
  for (const fn of [...listeners]) fn(account);
}

/** Called whenever the player goes online, changes their name or leaves. Returns the unsubscribe function. */
export function onAccount(fn: (account: Account | null) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Creates the player on the server. Only ever because the player asked for it. */
export async function goOnline(name: string): Promise<Account> {
  const { picture, accent } = getProfile();
  const account = await ask<Account>('POST', '/players', { body: { name, picture, accent, level: levelAt(getProgress().xp).level } });
  updateProfile({ name: account.name });
  setAccount(account);
  return account;
}

/** Asks for the player of this device. When the server no longer knows them, this device forgets them too. */
export async function askAsMe<T>(method: string, path: string, opts: Omit<Parameters<typeof ask>[2] & object, 'account'> = {}): Promise<T> {
  const account = getAccount();
  if (!account) throw new OnlineError('not_signed_in', 'Go online first.');
  try {
    return await ask<T>(method, path, { ...opts, account });
  } catch (err) {
    if (err instanceof OnlineError && err.code === 'not_signed_in' && getAccount()?.id === account.id) setAccount(null);
    throw err;
  }
}
