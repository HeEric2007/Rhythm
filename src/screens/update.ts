import type { AppInfo, Update } from '../app/appinfo.ts';
import { SITE_URL } from '../app/links.ts';
import { thisComputer } from '../app/platform.ts';
import { isNewer } from '../app/version.ts';
import { readJson, writeJson } from '../store/storage.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

/** The version this player has seen last, for "Updated to". */
const SEEN = 'rhythm.version';
const ASK_MS = 150;
const GREETING_MS = 7000;

async function ask(path = '', method: 'GET' | 'POST' = 'GET'): Promise<AppInfo> {
  return (await (await fetch(`/api/app${path}`, { method })).json()) as AppInfo;
}

/** "Later" holds until the app is started again, or the player looks for updates. */
let later: string | null = null;
let greeted = false;
/** The card on the screen hears about what was found in the settings. */
let onFound: ((info: AppInfo) => void) | null = null;

/**
 * News about the version, in a corner of the home screen and nowhere else, so that it never comes in the way of a song.
 * For the same reason an update only restarts the app from here.
 */
export function updateCard(): { el: HTMLElement; start(): void; stop(): void } {
  const el = h('section', { class: 'update', 'aria-label': 'Update', 'aria-live': 'polite', hidden: true });
  let alive = false;
  let timer = 0;

  const hide = (): void => void (el.hidden = true);
  const card = (title: string, text: string | null, ...rest: (Node | null)[]): void => {
    el.replaceChildren(h('h2', null, title), ...(text ? [h('p', { class: 'update-text' }, text)] : []), ...rest.filter((n) => n !== null));
    el.hidden = false;
  };

  function offer(update: Update): void {
    el.dataset.step = update.step;
    const notes = update.notes ? h('p', { class: 'update-notes' }, update.notes) : null;
    const wait = button('Later', () => {
      later = update.version;
      hide();
    }, { kind: 'quiet' });
    if (update.kind === 'page') {
      const link = h('a', { class: 'btn btn-note', href: `${SITE_URL}#${thisComputer() ?? 'mac'}`, target: '_blank', rel: 'noopener' }, 'Get the update');
      card(`Rhythm ${update.version} is out`, 'This one needs the whole app again. Your songs and scores stay.', notes, h('div', { class: 'row' }, link, wait));
    } else if (update.step === 'failed') {
      card('The update did not work', update.error, h('div', { class: 'row' }, button('Try again', () => void install(), { kind: 'note' }), wait));
    } else card(`Rhythm ${update.version} is ready`, null, notes, h('div', { class: 'row' }, button('Update', () => void install(), { kind: 'note' }), wait));
  }

  async function install(): Promise<void> {
    try {
      let { update } = await ask('/update', 'POST');
      const fill = h('i');
      card('Getting the update', null, h('div', { class: 'progress-track' }, fill));
      while (update?.step === 'getting') {
        fill.style.transform = `scaleX(${update.progress})`;
        await new Promise((done) => setTimeout(done, ASK_MS));
        ({ update } = await ask());
      }
      if (!alive) return;
      if (update?.step !== 'ready') return update ? offer(update) : hide();
      card(update.kind === 'installer' ? 'Starting the installer' : 'Restarting', null);
      await ask('/restart', 'POST');
    } catch {
      // The app is closing.
    }
  }

  function show(info: AppInfo): void {
    if (!alive) return;
    const { update, broken, version } = info;
    const seen = readJson(SEEN);
    // Written down once the game runs, so a version that did not start was never seen.
    writeJson(SEEN, version);
    clearTimeout(timer);
    if (broken && !greeted) {
      greeted = true;
      card(`Back on Rhythm ${version}`, `Version ${broken} did not start on this computer. Your songs and scores are all here, and the next version will be offered as usual.`, h('div', { class: 'row' }, button('OK', hide)));
    } else if (update && update.version !== later) offer(update);
    else if (typeof seen === 'string' && isNewer(version, seen)) {
      card(`Updated to ${version}`, null);
      timer = window.setTimeout(hide, GREETING_MS);
    } else hide();
  }

  return {
    el,
    /** Called when the game is on the screen. */
    start() {
      alive = true;
      onFound = show;
      void ask('/healthy', 'POST')
        .then(show)
        .then(() => ask('?checked'))
        .then((info) => info.update && show(info))
        .catch(() => {});
    },
    stop() {
      // Somebody was faster than the stage. The game works, then.
      if (!alive) void ask('/healthy', 'POST').catch(() => {});
      alive = false;
      onFound = null;
      clearTimeout(timer);
    },
  };
}

/** For the settings, which are also open during a song: it only says what there is. */
export function versionLine(): HTMLElement {
  const name = h('b', { class: 'num' }, 'Rhythm');
  const found = h('p', { class: 'hint', role: 'status' });
  const look = button('Check for updates', () => void check());
  void ask().then(({ version }) => (name.textContent = `Rhythm ${version}`), () => {});

  async function check(): Promise<void> {
    look.disabled = true;
    found.textContent = 'Looking for a newer version';
    const info = await ask('/check', 'POST').catch(() => null);
    look.disabled = false;
    if (!info?.reached) found.textContent = 'GitHub did not answer. Check your connection and try again.';
    else if (info.broken) found.textContent = `Version ${info.broken} did not start on this computer. The next one will be offered as usual.`;
    else if (!info.update) found.textContent = 'You have the newest version.';
    else {
      found.textContent = `Rhythm ${info.update.version} is ${info.update.kind === 'page' ? 'out' : 'ready'}. You can get it on the home screen.`;
      later = null;
      onFound?.(info);
    }
  }
  return h('div', { class: 'stack-8' }, h('div', { class: 'row' }, name, look), found);
}
