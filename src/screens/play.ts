import { go, reducedMotion, type Screen } from '../app/nav.ts';
import type { Run } from '../app/run.ts';
import { engine, type Song } from '../app/song.ts';
import { chartFor, isPlain, modeLabels } from '../game/mode.ts';
import { makeTake } from '../audio/speed.ts';
import { GameSession } from '../game/session.ts';
import { getSettings, onSettings } from '../store/settings.ts';
import type { DifficultyId, PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { loadArt } from '../ui/cover.ts';
import { h } from '../ui/dom.ts';
import { resultsScreen } from './results.ts';
import { openSettings } from './settings.ts';
import { DIFFICULTY_NAME, songScreen } from './song.ts';

/** Keys still on their way when the run ends must not press a button. */
const FAIL_GUARD_MS = 500;

/** Covers the stage while the game stands still. */
function sheet(title: string, about: Node[], actions: Node[]): HTMLElement {
  const id = `sheet-${title.toLowerCase()}`;
  return h(
    'div',
    { class: 'pause', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id, tabindex: '-1' },
    h('div', { class: 'pause-body stack-24' }, h('div', { class: 'stack-8' }, h('h2', { id }, title), about), h('div', { class: 'stack-12' }, actions)),
  );
}

export function playScreen(song: Song, difficulty: DifficultyId, run: Run = {}): Screen {
  const { meta, beatmap, buffer } = song;
  const { autoplay = false, mode } = run;
  const settings = getSettings();
  const labels = mode ? modeLabels(mode) : [];
  let session: GameSession;
  let paused = false;
  let playedOn = false;
  let ready = false;
  let failedAt = 0;
  let stopListening = (): void => {};
  let debug = 0;

  const canvas = h('canvas', { role: 'img', 'aria-label': `${meta.title}, ${DIFFICULTY_NAME[difficulty]}` });
  const fps = h('output', { class: 'fps num', hidden: !settings.showFps });
  const quit = (): void => go(songScreen(song, difficulty));

  const overlay = sheet('Paused', [], [
    button('Resume', () => resume(), { kind: 'note', hint: 'Esc' }),
    button('Restart', () => restart(), { hint: 'R' }),
    button('Settings', () => openSettings()),
    button('Quit song', quit, { hint: 'Q' }),
  ]);
  const failed = sheet('Failed', [h('p', null, 'One miss ends the song with Sudden death.')], [
    button('Try again', () => restart(), { kind: 'note', hint: 'R' }),
    button('Keep playing', () => playOn()),
    button('Quit song', quit, { hint: 'Q' }),
    h('p', { class: 'hint' }, 'If you keep playing, this run is not recorded.'),
  ]);

  const fail = (): void => {
    failed.hidden = false;
    failedAt = performance.now();
    failed.focus();
  };
  const playOn = (): void => {
    playedOn = true;
    failed.hidden = true;
    session.playOn();
  };
  const pause = (): void => {
    if (!ready || paused || !failed.hidden) return;
    paused = true;
    session.pause();
    overlay.hidden = false;
    overlay.querySelector('button')!.focus();
  };
  const resume = (): void => {
    if (!paused) return;
    paused = false;
    overlay.hidden = true;
    session.resume();
  };
  const restart = (): void => {
    paused = false;
    playedOn = false;
    overlay.hidden = true;
    failed.hidden = true;
    session.restart();
  };

  /** At another speed the song needs a copy first, unless the song screen has made it already. */
  const begin = async (): Promise<void> => {
    const making = makeTake(buffer, mode?.rate ?? 1);
    const timer = window.setInterval(() => {
      waiting.hidden = false;
      bar.style.transform = `scaleX(${making.done()})`;
    }, 120);
    const take = await making.take;
    clearInterval(timer);
    waiting.hidden = true;
    ready = true;
    await session.start(take);
  };

  const finish = (result: PlayResult): void => {
    go(resultsScreen(song, result, playedOn ? { ...run, failed: true } : run));
  };

  const bar = h('i');
  const waiting = h(
    'div',
    { class: 'pause', hidden: true, role: 'status' },
    h('div', { class: 'pause-body progress stack-16' }, h('p', null, `Getting the song ready at ${mode?.rate}x`), h('div', { class: 'progress-track' }, bar), button('Cancel', quit, { hint: 'Esc' })),
  );

  const pauseButton = h('button', { type: 'button', class: 'pause-button', 'aria-label': 'Pause', onClick: () => pause() }, h('i'), h('i'));
  const el = h(
    'main',
    { class: 'play' },
    canvas,
    h('div', { class: 'play-info' }, h('b', null, meta.title), h('span', null, `${DIFFICULTY_NAME[difficulty]}${autoplay ? ', playing itself' : ''}`), labels.length ? h('span', { class: 'play-mods' }, labels.join(', ')) : null),
    pauseButton,
    fps,
    waiting,
    overlay,
    failed,
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!ready) {
      if (e.code === 'Escape') quit();
      return;
    }
    if (!failed.hidden) {
      // Whoever fails is still hitting keys.
      if (performance.now() - failedAt < FAIL_GUARD_MS) e.preventDefault();
      else if (e.code === 'KeyR' || e.code === 'Backquote' || (e.key === 'Enter' && e.target === failed)) restart();
      else if (e.code === 'KeyQ' || e.code === 'Escape') quit();
      return;
    }
    if (e.code === 'Escape') paused ? resume() : pause();
    else if (e.code === 'Backquote' || (paused && e.code === 'KeyR')) restart();
    else if (paused && e.code === 'KeyQ') quit();
    else return;
    e.preventDefault();
  };

  return {
    el,
    enter() {
      const css = getComputedStyle(document.documentElement);
      const inset = (side: string): number => parseFloat(css.getPropertyValue(`--safe-${side}`)) || 0;
      session = new GameSession({
        canvas, touchTarget: canvas, engine, buffer, beatmap, chart: chartFor(beatmap, difficulty, mode), settings, trackId: meta.id, autoplay, mode,
        reducedMotion: reducedMotion(), safeArea: { top: inset('top'), right: inset('right'), bottom: inset('bottom'), left: inset('left') },
        onEnd: (result) => (autoplay ? quit() : finish(mode && !isPlain(mode) ? { ...result, mode } : result)),
        onPauseRequest: pause,
        onFail: fail,
      });
      void loadArt(meta, beatmap.energy).then((art) => session.setArt(art));
      stopListening = onSettings((next) => {
        session.updateSettings(next);
        fps.hidden = !next.showFps;
      });
      debug = window.setInterval(() => {
        if (fps.hidden) return;
        const s = session.stats();
        fps.textContent = `${Math.round(s.fps)} fps, slowest frame ${s.worstFrameMs.toFixed(1)} ms`;
      }, 500);
      window.addEventListener('keydown', onKey);
      document.documentElement.classList.add('playing');
      void begin();
    },
    leave() {
      clearInterval(debug);
      stopListening();
      window.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('playing');
      session.destroy();
    },
  };
}
