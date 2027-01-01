/**
 * Which game the app starts: the one that came inside the app, or a newer one that was downloaded.
 * Downloaded games are in <player's data>/game/<version>/. This file is part of the launcher, which stays as it
 * is when the game is updated, so everything here has to work with games of the future.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNewer } from '../src/app/version.ts';

/** Raise it when a game needs something that older launchers do not give it. */
const CONTRACT = 1;
/** A downloaded game only runs in a shell with the same Electron and the same launcher contract as the one it was made for. */
export const shellOf = (electron: string): string => `${parseInt(electron, 10)}.${CONTRACT}`;

export interface Game {
  version: string;
  root: string;
}

/** Goes with every downloaded game, as manifest.json. */
export interface Manifest {
  version: string;
  shell: string;
  /** The sha256 of every file, by its path. */
  files: Record<string, string>;
}

export const MANIFEST = 'manifest.json';
export const ENTRY = 'dist-app/main.js';
const REQUIRED = [ENTRY, 'dist/index.html', 'package.json'];
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
/** Plain names between slashes: no way up, no hidden files, no drives. */
const PATH = /^(?:[\w@-](?:[\w.@-]*[\w@-])?\/)*[\w@-](?:[\w.@-]*[\w@-])?$/;

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
export const isVersion = (text: unknown): text is string => typeof text === 'string' && VERSION.test(text);

export function parseManifest(text: string): Manifest | null {
  try {
    const { version, shell, files } = JSON.parse(text) as Manifest;
    const list = Object.entries(files);
    const ok =
      isVersion(version) && typeof shell === 'string' && list.length <= 2000 && REQUIRED.every((path) => Object.hasOwn(files, path)) &&
      list.every(([path, hash]) => PATH.test(path) && path.length < 200 && /^[0-9a-f]{64}$/.test(hash));
    return ok ? { version, shell, files } : null;
  } catch {
    return null;
  }
}

/** What the launcher remembers about the downloaded game it started last. */
interface Memory {
  version: string | null;
  /** Starts since the last one that worked. */
  tries: number;
  /** It has worked before. */
  good: boolean;
  /** It was closed right away once, which says nothing about it. */
  excused: boolean;
  /** Did not work here, and are not tried again. */
  broken: string[];
}

const NOTHING: Memory = { version: null, tries: 0, good: false, excused: false, broken: [] };
/** A game that has worked before may be unlucky, for example when the computer loses power. */
const TRIES = { good: 3, fresh: 1 };
const RIGHT_AWAY_MS = 5000;

export class Versions {
  game: Game;
  private memory: Memory;
  private readonly home: string;
  private readonly bundled: Game;
  private readonly shell: string;
  private readonly startedAt = Date.now();
  private settled = false;
  private written = '';

  constructor(home: string, bundled: Game, shell: string) {
    this.home = home;
    this.bundled = bundled;
    this.shell = shell;
    this.memory = this.read();
    this.written = JSON.stringify(this.memory);
    this.game = this.choose();
  }

  get broken(): readonly string[] {
    return this.memory.broken;
  }

  /** The newest one that is complete, fits, and has not failed before. */
  private choose(): Game {
    const last = this.memory;
    const broken = [...last.broken];
    if (last.version && last.tries >= (last.good ? TRIES.good : TRIES.fresh)) broken.push(last.version);
    for (const version of this.downloaded()) {
      if (!isNewer(version, this.bundled.version) || broken.includes(version)) continue;
      const root = join(this.home, version);
      if (!this.intact(root, version)) continue;
      const same = last.version === version;
      const good = same && last.good;
      // What can not be written down could not be undone either.
      if (!this.remember({ version, tries: (same ? last.tries : 0) + 1, good, excused: same && last.excused, broken }) && !good) continue;
      return { version, root };
    }
    this.remember({ ...NOTHING, broken });
    return this.bundled;
  }

  /** The game is on the screen. Older ones are not needed any more. */
  healthy(): void {
    if (this.settled) return;
    this.settled = true;
    const { version } = this.game;
    const broken = this.memory.broken.filter((v) => isNewer(v, version));
    this.remember(this.game === this.bundled ? { ...NOTHING, broken } : { version, tries: 0, good: true, excused: false, broken });
    for (const name of this.folders()) {
      if (name !== version || this.game === this.bundled) rmSync(join(this.home, name), { recursive: true, force: true });
    }
  }

  /** The game could not even be loaded. False when it was the one inside the app, so there is nothing left to try. */
  refuse(): boolean {
    if (this.game === this.bundled) return false;
    const { good, broken } = this.memory;
    // A new one is not started twice in any case. A good one that can not be written down would start forever.
    return this.remember({ ...NOTHING, broken: [...broken, this.game.version] }) || !good;
  }

  closed(): void {
    const { memory } = this;
    if (this.settled || memory.version === null || memory.excused || Date.now() - this.startedAt > RIGHT_AWAY_MS) return;
    this.remember({ ...memory, tries: memory.tries - 1, excused: true });
  }

  private folders(): string[] {
    try {
      return readdirSync(this.home, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  private downloaded(): string[] {
    return this.folders().filter(isVersion).sort((a, b) => (isNewer(a, b) ? -1 : 1));
  }

  private intact(root: string, version: string): boolean {
    try {
      const manifest = parseManifest(readFileSync(join(root, MANIFEST), 'utf8'));
      if (manifest?.version !== version || manifest.shell !== this.shell) return false;
      return Object.entries(manifest.files).every(([path, hash]) => sha256(readFileSync(join(root, path))) === hash);
    } catch {
      return false;
    }
  }

  private read(): Memory {
    try {
      const raw = JSON.parse(readFileSync(join(this.home, 'state.json'), 'utf8')) as Memory;
      return {
        version: isVersion(raw.version) ? raw.version : null,
        tries: Number.isInteger(raw.tries) ? raw.tries : 0,
        good: raw.good === true,
        excused: raw.excused === true,
        broken: Array.isArray(raw.broken) ? raw.broken.filter(isVersion).slice(-20) : [],
      };
    } catch {
      return NOTHING;
    }
  }

  private remember(memory: Memory): boolean {
    this.memory = memory;
    const text = JSON.stringify(memory);
    if (text === this.written) return true;
    try {
      mkdirSync(this.home, { recursive: true });
      const temp = join(this.home, 'state.tmp');
      writeFileSync(temp, text);
      renameSync(temp, join(this.home, 'state.json'));
      this.written = text;
      return true;
    } catch {
      return false;
    }
  }
}
