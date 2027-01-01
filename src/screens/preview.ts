import { reducedMotion } from '../app/nav.ts';
import { GameSession } from '../game/session.ts';
import { getSettings, onSettings } from '../store/settings.ts';
import type { Beatmap, Chart, Note, Settings } from '../types.ts';
import { drawCover } from '../ui/cover.ts';
import { h } from '../ui/dom.ts';

const BEAT = 500;
const BARS = 16;
/** Eighths of two bars: lanes of single notes, and [lane, eighths] for long ones. */
const PATTERN: readonly (readonly (number | readonly [number, number])[])[] = [
  [0], [2], [1], [3], [0, 2], [], [[3, 4], 1], [], [1], [], [0], [2], [[1, 3], 3], [], [2], [0],
];

let song: Beatmap | null = null;

/** A short loop that shows everything there is: single, double and long notes. */
function previewSong(): Beatmap {
  if (song) return song;
  const notes: Note[] = [];
  for (let step = 0; step < BARS * 8; step++) {
    for (const note of PATTERN[step % PATTERN.length]) {
      const [lane, length] = typeof note === 'number' ? [note, 0] : note;
      notes.push({ t: (step * BEAT) / 2, lane: lane as Note['lane'], d: (length * BEAT) / 2 });
    }
  }
  notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  const chart: Chart = { difficulty: 'normal', notes, stars: 3, nps: 4 };
  const energy = Array.from({ length: 200 }, (_, i) => 0.62 + 0.3 * Math.sin(i * 0.33) * Math.sin(i * 0.071));
  return (song = {
    version: 0, bpm: 60000 / BEAT, beats: Array.from({ length: BARS * 4 + 8 }, (_, i) => i * BEAT), downbeat: 0, steady: true, energy, previewAt: 0,
    durationMs: BARS * 4 * BEAT, charts: { easy: chart, normal: chart, hard: chart, expert: chart },
  });
}

/** The real stage, as it will look on this screen, only smaller. Follows the settings. */
export function stagePreview(): { el: HTMLElement; show(settings: Settings | null): void; stop(): void } {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const el = h('div', { class: 'preview' }, canvas);
  let session: GameSession | null = null;
  let shown: Settings | null = null;
  const dress = ({ ...settings }: Settings): Settings => ({ ...settings, audioOffsetMs: 0, visualOffsetMs: 0 });
  const follow = (): void => session?.updateSettings(dress(shown ?? getSettings()));
  const stopListening = onSettings(follow);

  // Building the stage takes a moment, so let the dialog appear first.
  const timer = window.setTimeout(() => {
    canvas.style.setProperty('--aspect', String(innerWidth / innerHeight));
    const beatmap = previewSong();
    session = new GameSession({
      canvas, touchTarget: canvas, beatmap, chart: beatmap.charts.normal, art: drawCover('demo', beatmap.energy), settings: dress(shown ?? getSettings()),
      trackId: 'preview', autoplay: true, silent: true, loop: true, modelWidth: innerWidth, reducedMotion: reducedMotion(), onEnd() {}, onPauseRequest() {},
    });
    void session.start();
  }, 60);

  return {
    el,
    /** Shows other settings than the present ones; null goes back to those. */
    show(settings) {
      shown = settings;
      follow();
    },
    stop() {
      clearTimeout(timer);
      stopListening();
      session?.destroy();
      // Browsers allow only a few contexts at once, and forget this one late.
      if (session) canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      session = null;
    },
  };
}
