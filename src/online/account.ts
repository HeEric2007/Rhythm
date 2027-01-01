import { readJson, writeJson } from '../store/storage.ts';
import { ask } from './api.ts';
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
  const account = await ask<Account>('POST', '/players', { body: { name } });
  setAccount(account);
  return account;
}
