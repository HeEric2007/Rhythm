import { go, reducedMotion, type Screen } from '../app/nav.ts';
import type { Run } from '../app/run.ts';
import { engine, type Song } from '../app/song.ts';
import { chartFor, isPlain } from '../game/mode.ts';
import { GameSession } from '../game/session.ts';
import { getSettings, onSettings } from '../store/settings.ts';
import type { DifficultyId } from '../types.ts';
import { button } from '../ui/controls.ts';
import { loadArt } from '../ui/cover.ts';
import { h } from '../ui/dom.ts';
import { resultsScreen } from './results.ts';
import { openSettings } from './settings.ts';
import { DIFFICULTY_NAME, songScreen } from './song.ts';

export function playScreen(song: Song, difficulty: DifficultyId, run: Run = {}): Screen {
  const { meta, beatmap, buffer } = song;
  const { autoplay = false, mode } = run;
  const settings = getSettings();
  let session: GameSession;
  let paused = false;
  let stopListening = (): void => {};
  let debug = 0;

  const canvas = h('canvas', { role: 'img', 'aria-label': `${meta.title}, ${DIFFICULTY_NAME[difficulty]}` });
  const fps = h('output', { class: 'fps num', hidden: !settings.showFps });
  const quit = (): void => go(songScreen(song, difficulty));

  const overlay = h(
    'div',
    { class: 'pause', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-title' },
    h(
      'div',
      { class: 'pause-body stack-24' },
      h('h2', { id: 'pause-title' }, 'Paused'),
      h(
        'div',
        { class: 'stack-12' },
        button('Resume', () => resume(), { kind: 'note', hint: 'Esc' }),
        button('Restart', () => restart(), { hint: 'R' }),
        button('Settings', () => openSettings()),
        button('Quit song', quit, { hint: 'Q' }),
      ),
    ),
  );

  const pause = (): void => {
    if (paused) return;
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
    overlay.hidden = true;
    session.restart();
  };

  const pauseButton = h('button', { type: 'button', class: 'pause-button', 'aria-label': 'Pause', onClick: () => pause() }, h('i'), h('i'));
  const el = h(
    'main',
    { class: 'play' },
    canvas,
    h('div', { class: 'play-info' }, h('b', null, meta.title), h('span', null, `${DIFFICULTY_NAME[difficulty]}${autoplay ? ', playing itself' : ''}`)),
    pauseButton,
    fps,
    overlay,
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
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
        canvas, touchTarget: canvas, engine, buffer, beatmap, chart: chartFor(beatmap, difficulty, mode), settings, trackId: meta.id, autoplay,
        reducedMotion: reducedMotion(), safeArea: { top: inset('top'), right: inset('right'), bottom: inset('bottom'), left: inset('left') },
        onEnd: (result) => (autoplay ? quit() : go(resultsScreen(song, mode && !isPlain(mode) ? { ...result, mode } : result, run))),
        onPauseRequest: pause,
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
      session.start();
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
