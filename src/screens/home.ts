import { go, reducedMotion, type Screen } from '../app/nav.ts';
import { IN_APP, ON_SITE, thisComputer } from '../app/platform.ts';
import { SITE_URL } from '../app/links.ts';
import { NeedsAudio, openShared } from '../app/shared.ts';
import { drawn, endStart } from '../app/start.ts';
import { demoBeatmap, LOAD_STEPS, loadSong, type LoadProgress, type LoadStep, type Song, type Source } from '../app/song.ts';
import { loadStageFont } from '../game/atlas.ts';
import { StageRenderer } from '../game/renderer.ts';
import { ONLINE } from '../online/api.ts';
import { GameSession } from '../game/session.ts';
import { levelAt } from '../game/xp.ts';
import { CHART_FILE, readChartFile, type SharedChart } from '../store/chart-file.ts';
import { listTracks } from '../store/library.ts';
import { lookOf } from '../store/looks.ts';
import { pictureOf } from '../store/own-pictures.ts';
import { getProfile } from '../store/profile.ts';
import { getProgress } from '../store/progress.ts';
import { dailyFor, untilMidnight } from '../store/daily.ts';
import { recentResults } from '../store/scores.ts';
import { getSettings, onSettings } from '../store/settings.ts';
import { isShared } from '../store/track-id.ts';
import { parseVideoId } from '../store/youtube.ts';
import { button } from '../ui/controls.ts';
import { drawCover } from '../ui/cover.ts';
import { h } from '../ui/dom.ts';
import { cupIcon } from '../ui/icons.ts';
import { portrait } from '../ui/portraits.ts';
import { downloadLink, installScreen, PLATFORM_NAME } from './install.ts';
import { dailyCard } from './daily.ts';
import { libraryPanel } from './library.ts';
import { openTogether } from './party.ts';
import { playScreen } from './play.ts';
import { profileScreen } from './profile.ts';
import { rankingScreen } from './ranking.ts';
import { openSettings } from './settings.ts';
import { askForAudio } from './share.ts';
import { songScreen } from './song.ts';

const AUDIO_TYPES = 'audio/*,video/mp4,.mp3,.m4a,.wav,.ogg,.flac';

const STEP_LABEL: Record<LoadStep, string> = {
  find: 'Finding the song',
  download: 'Getting the audio',
  listen: 'Listening for the beat',
  chart: 'Writing four charts',
};

type HomeSource = Source | { kind: 'shared'; chart: SharedChart; file: File | null };

export function homeScreen(initial?: { source?: Source; error?: string }): Screen {
  let session: GameSession | null = null;
  let loading: AbortController | null = null;
  let alive = true;

  const error = h('p', { class: 'form-error', id: 'link-error', role: 'alert' });
  const input = h('input', {
    id: 'link', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go',
    placeholder: 'youtube.com/watch?v=…', 'aria-describedby': 'link-error',
  });
  const picker = h('input', { type: 'file', accept: AUDIO_TYPES, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    // Chat apps like to rename what they pass on, so only real audio is taken for a song here.
    if (file) void take(file, CHART_FILE.test(file.name) || (!picker.accept && !/^(audio|video)\//.test(file.type)));
  });
  const pickAudio = (): void => {
    picker.accept = AUDIO_TYPES;
    picker.click();
  };
  /** Phones grey out files of a type they do not know, so this shows all of them. */
  const pickChart = (): void => {
    picker.accept = '';
    picker.click();
  };

  const fail = (message: string): void => {
    error.textContent = message;
    input.setAttribute('aria-invalid', 'true');
  };
  const clearError = (): void => {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
  };
  input.addEventListener('input', clearError);

  const demo = button('Try the demo song', () => void load({ kind: 'demo' }));
  const useFile = button('Use an audio file', pickAudio);
  const useChart = button('Open a shared chart', pickChart, { kind: 'quiet', class: 'open-chart' });
  const form = h(
    'form',
    {
      class: 'link-form stack-12',
      novalidate: true,
      onSubmit: (e: Event) => {
        e.preventDefault();
        if (ON_SITE) return;
        const id = parseVideoId(input.value);
        if (id) void load({ kind: 'youtube', id });
        else {
          fail(input.value.trim() ? "That doesn't look like a YouTube link. Copy the address of a video and paste it here." : 'Paste a YouTube link first.');
          input.focus();
        }
      },
    },
    ON_SITE ? null : h('label', { for: 'link' }, 'YouTube link'),
    ON_SITE ? getApp() : h('div', { class: 'link-row' }, input, button('Make chart', () => {}, { kind: 'note', type: 'submit' })),
    error,
    h(
      'div',
      { class: 'row' },
      ...(ON_SITE ? [demo, useFile] : [useFile, demo]),
      ONLINE ? button('Play together', () => openTogether()) : null,
      useChart,
      picker,
    ),
  );

  const fill = h('i');
  const steps = LOAD_STEPS.map((s) => h('li', { 'data-step': s }, STEP_LABEL[s]));
  const progress = h(
    'section',
    { class: 'progress stack-16', hidden: true, 'aria-live': 'polite', 'aria-label': 'Making your chart' },
    h('ol', null, steps),
    h('div', { class: 'progress-track' }, fill),
    h('div', { class: 'row' }, button('Cancel', () => loading?.abort())),
  );

  const showProgress = (step: LoadStep, ratio: number | null): void => {
    const at = LOAD_STEPS.indexOf(step);
    steps.forEach((li, i) => (li.dataset.state = i < at ? 'done' : i === at ? 'now' : 'next'));
    const shares = [0.1, 0.45, 0.35, 0.1];
    const before = shares.slice(0, at).reduce((a, b) => a + b, 0);
    fill.style.transform = `scaleX(${before + shares[at] * (ratio ?? 0.3)})`;
  };

  /** A chart that waits for the player to choose its song. */
  let waiting: { chart: SharedChart; dialog: { close(): void } } | null = null;

  function ask(chart: SharedChart, problem: string): void {
    const mine = { chart, dialog: askForAudio(chart, problem, pickAudio, () => waiting === mine && (waiting = null)) };
    waiting = mine;
  }

  /** An audio file or a chart file, chosen or dropped. */
  async function take(file: File, asChart = CHART_FILE.test(file.name)): Promise<void> {
    if (!asChart) return load(waiting ? { kind: 'shared', chart: waiting.chart, file } : { kind: 'file', file });
    try {
      const chart = await readChartFile(file);
      if (alive) await load({ kind: 'shared', chart, file: null });
    } catch (err) {
      waiting?.dialog.close();
      fail((err as Error).message);
    }
  }

  async function load(source: HomeSource, next: (song: Song) => Screen = songScreen): Promise<void> {
    waiting?.dialog.close();
    loading?.abort();
    const mine = (loading = new AbortController());
    clearError();
    form.hidden = true;
    progress.hidden = false;
    fill.style.transform = 'scaleX(0)';
    let song: Song | null = null;
    try {
      const report: LoadProgress = (step, ratio) => void (loading === mine && showProgress(step, ratio));
      song = await (source.kind === 'shared' ? openShared(source.chart, source.file, report, mine.signal) : loadSong(source, report, mine.signal));
    } catch (err) {
      if (loading !== mine || !alive || mine.signal.aborted) {
        // Nobody is waiting for it any more.
      } else if (source.kind === 'shared' && err instanceof NeedsAudio) ask(source.chart, err.message);
      else fail(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    }
    if (loading !== mine) return;
    loading = null;
    if (!alive) return;
    if (song) return go(next(song));
    progress.hidden = true;
    form.hidden = false;
    if (!ON_SITE) input.focus();
  }

  const daily = h('section', { 'aria-label': 'Daily challenge', hidden: true });
  let midnight = 0;
  async function showDaily(): Promise<void> {
    const songs = (await listTracks()).map((t) => t.meta).filter((m) => m.id !== 'demo' && !isShared(m.id));
    if (!alive) return;
    const today = dailyFor(songs, recentResults());
    const source: Source = today.trackId === 'demo' ? { kind: 'demo' } : { kind: 'saved', id: today.trackId };
    daily.replaceChildren(dailyCard(today, () => void load(source, (song) => playScreen(song, today.difficulty, { mode: today.mode, daily: today.day }))));
    daily.hidden = false;
    clearTimeout(midnight);
    midnight = window.setTimeout(showDaily, untilMidnight(new Date()) + 100);
  }
  // A computer that slept through midnight wakes up with yesterday's timer.
  const onWake = (): void => void (document.hidden || showDaily());

  const library = libraryPanel((source, next) => void load(source, next), () => void showDaily());

  const notice = h('p', { class: 'notice', hidden: true });
  /** The app looks for a newer release by itself; installing it is up to the player. */
  async function showUpdate(): Promise<void> {
    const { update } = (await (await fetch('/api/app')).json()) as { update: string | null };
    if (!update || !alive) return;
    notice.replaceChildren(`Rhythm ${update} is out. `, h('a', { href: `${SITE_URL}#${thisComputer() ?? 'mac'}`, target: '_blank', rel: 'noopener' }, 'Get the update'));
    notice.hidden = false;
  }

  const me = getProfile();
  const profile = button(`Level ${levelAt(getProgress().xp).level}`, () => go(profileScreen()), { kind: 'quiet', class: 'profile-button' });
  profile.prepend(portrait({ picture: pictureOf(me, 'picture'), accent: me.accent }, 32));
  profile.append(h('span', { class: 'sr-only' }, ', your profile'));

  const ranking = ONLINE ? button('Ranking', () => go(rankingScreen(homeScreen)), { kind: 'quiet', class: 'ranking-button' }) : null;
  ranking?.prepend(cupIcon());

  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const stage = h('div', { class: 'home-stage' }, canvas);
  const pane = h('div', { class: 'home-pane' });
  const wide = matchMedia('(min-width: 840px)');
  /** On wide screens the concert fills the window and the highway keeps clear of the form. */
  const insets = () => ({ top: 0, right: 0, bottom: 0, left: wide.matches ? pane.offsetWidth : 0 });
  let stopListening = (): void => {};
  const watch = new ResizeObserver(() => session?.setSafeArea(insets()));
  const el = h(
    'main',
    { class: 'home' },
    pane,
    stage,
  );
  pane.append(
      h('header', { class: 'bar' }, h('span', { class: 'wordmark' }, 'Rhythm'), h('nav', { class: 'bar-end' }, profile, ranking, button('Settings', () => openSettings(), { kind: 'quiet' }))),
      h(
        'div',
        { class: 'home-main' },
        h('div', { class: 'stack-16' }, h('h1', null, 'Play any song'), h('p', { class: 'lede' }, ON_SITE ? 'Get the app, paste a YouTube link, and its beats become a four-lane chart. Or try it right here first.' : 'Paste a YouTube link. Its beats become a four-lane chart in four difficulties.'), notice),
        form,
        progress,
        daily,
        library.el,
      ),
  );

  const onDrag = (e: DragEvent): void => {
    e.preventDefault();
    el.dataset.drag = String(e.type === 'dragover');
    const file = e.type === 'drop' ? e.dataTransfer?.files[0] : undefined;
    if (file) void take(file);
  };
  // Pasting anywhere is the fastest way in.
  const onPaste = (e: ClipboardEvent): void => {
    if (ON_SITE || e.target === input || form.hidden) return;
    const text = e.clipboardData?.getData('text') ?? '';
    if (!parseVideoId(text)) return;
    input.value = text.trim();
    form.requestSubmit();
  };

  return {
    el,
    async enter() {
      document.title = 'Rhythm: play any song';
      for (const type of ['dragover', 'dragleave', 'drop'] as const) window.addEventListener(type, onDrag);
      window.addEventListener('paste', onPaste);
      if (initial?.error) fail(initial.error);
      if (initial?.source) void load(initial.source);
      else if (!ON_SITE && matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
      const lists = Promise.allSettled([library.refresh(), showDaily()]);
      document.addEventListener('visibilitychange', onWake);
      if (IN_APP) void showUpdate();
      const [beatmap] = await Promise.all([demoBeatmap(), StageRenderer.prepare(canvas, getSettings().background), loadStageFont()]);
      if (!alive) return;
      session = new GameSession({
        canvas, touchTarget: stage, beatmap, art: drawCover('demo', beatmap.energy), safeArea: insets(), chart: beatmap.charts.hard, settings: { ...getSettings(), approachMs: 1000, view: 'stage', scroll: 'down', showFps: false },
        trackId: 'demo', autoplay: true, silent: true, loop: true, hud: false, reducedMotion: reducedMotion(), onEnd() {}, onPauseRequest() {},
      });
      stopListening = onSettings((next) => session?.updateSettings(lookOf(next)));
      watch.observe(pane);
      // Nothing moves into place any more once the start screen opens.
      await Promise.allSettled([lists, session.start()]);
      await drawn();
      void endStart();
    },
    leave() {
      alive = false;
      waiting?.dialog.close();
      loading?.abort();
      clearTimeout(midnight);
      document.removeEventListener('visibilitychange', onWake);
      watch.disconnect();
      stopListening();
      session?.destroy();
      for (const type of ['dragover', 'dragleave', 'drop'] as const) window.removeEventListener(type, onDrag);
      window.removeEventListener('paste', onPaste);
    },
  };
}

/** The site's main offer: the right download for this computer, and the other one within reach. */
function getApp(): HTMLElement {
  const here = thisComputer();
  const link = (platform: 'mac' | 'windows', kind: 'note' | 'receptor'): HTMLElement =>
    // The page moves on once the browser has taken the download.
    downloadLink(platform, `Download for ${PLATFORM_NAME[platform]}`, kind, () => void setTimeout(() => go(installScreen(platform, true)), 300));
  if (here) return h('div', { class: 'row get-app' }, link(here, 'note'), h('a', { class: 'btn btn-quiet', href: `#${here === 'mac' ? 'windows' : 'mac'}` }, here === 'mac' ? 'Windows version' : 'Mac version'));
  return h('p', { class: 'muted' }, 'The app is for ', h('a', { href: '#mac' }, 'Mac'), ' and ', h('a', { href: '#windows' }, 'Windows'), ' computers. On this device you can play the demo or your own audio files.');
}
