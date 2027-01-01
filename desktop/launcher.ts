/**
 * Starts the game. This is the part of the app that an update from inside the game can not replace, so it is small
 * and knows nothing about the game: see versions.ts for how it chooses one, and updater.ts for how new ones get there.
 */
import { app, dialog } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENTRY, shellOf, Versions } from './versions.ts';

/** What a game gets from the launcher. Games of all versions rely on it (CONTRACT in versions.ts). */
export interface Launch {
  version: string;
  /** The folder with dist/ and dist-app/. */
  root: string;
  /** Where downloaded games go. */
  home: string;
  shell: string;
  /** Versions that did not work on this computer. */
  broken: readonly string[];
  /** Call it once the game is on the screen. Without it, the next start goes back to the version before. */
  healthy(): void;
}

const test = process.env.RHYTHM_DATA;
// A folder of its own for tests, which must not touch the player's songs.
if (test) app.setPath('userData', test);

// A second start must not count as one of the game, so this comes first.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  const bundled = { version: app.getVersion(), root: app.getAppPath() };
  const home = join(app.getPath('userData'), 'game');
  const shell = shellOf(process.versions.electron);
  // Run from the code, it is always that code.
  const versions = app.isPackaged || test ? new Versions(home, bundled, shell) : null;
  const game = versions?.game ?? bundled;
  app.on('will-quit', () => versions?.closed());
  try {
    const { run } = (await import(/* @vite-ignore */ pathToFileURL(join(game.root, ENTRY)).href)) as { run(launch: Launch): Promise<void> };
    // Not awaited: Electron only gets ready once this file is through.
    run({ ...game, home, shell, broken: versions?.broken ?? [], healthy: () => versions?.healthy() }).catch(failed);
  } catch (error) {
    failed(error);
  }

  function failed(error: unknown): void {
    console.error('[start]', error);
    if (versions?.refuse()) app.relaunch();
    else dialog.showErrorBox('Rhythm could not start', (error as Error).message);
    app.exit(1);
  }
}
