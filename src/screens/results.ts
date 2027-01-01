import { go, reducedMotion, type Screen } from '../app/nav.ts';
import { settle } from '../app/outcome.ts';
import { anew, type Run } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import { GRADES, RANKS } from '../game/judge.ts';
import { countsAsBest, modeLabels } from '../game/mode.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { isShared } from '../store/track-id.ts';
import type { PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { h, number, percent } from '../ui/dom.ts';
import { placeLine } from './board.ts';
import { earnedStrip } from './earned.ts';
import { playScreen } from './play.ts';
import { replayButton } from './replay.ts';
import { openShareScore } from './share.ts';
import { DIFFICULTY_NAME, songScreen } from './song.ts';
import { upNext } from './upnext.ts';

const LABELS = ['Perfect', 'Great', 'Good', 'OK', 'Miss'] as const;
const SPREAD = 120;
const BINS = 48;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};

export function resultsScreen(song: Song, result: PlayResult, run: Run = {}): Screen {
  const { isBest, previous, progress, daily } = settle(song, result, run);
  const total = Math.max(1, result.counts.reduce((a, b) => a + b, 0));
  const again = (): void => go(playScreen(song, result.difficulty, anew(run)));
  const back = (): void => go(songScreen(song, result.difficulty));

  const watch = replayButton(song, result, run);
  const queue = upNext(run, result.difficulty);

  const score = h('output', { class: 'score num', 'aria-label': number(result.score) }, number(result.score));
  const verdict = result.fullCombo ? 'Full combo' : isBest && previous ? 'New best' : null;
  const compare =
    run.failed ? 'You kept playing after failing, so this run does not count'
    : result.mode?.tune ? 'Changed charts do not count as a best'
    : !countsAsBest(result.mode) ? 'Runs made easier do not count as a best'
    : previous && isBest ? `${number(result.score - previous.score)} more than your last best`
    : previous && !isBest ? `Your best is ${number(previous.score)}` : null;

  const unfinished = daily && !daily.done ? 'Get a C or better to complete the daily challenge' : null;
  const next = RANKS.findIndex((r) => result.score < r);
  const toNext = next < 0 ? null : `${number(RANKS[next] - result.score)} points short of ${GRADES[next + 1]}`;

  const el = h(
    'main',
    { class: 'results' },
    h('header', { class: 'results-head' }, h('b', null, song.meta.title), h('span', { class: 'muted' }, [run.daily ? 'Daily challenge' : null, isShared(song.meta.id) ? 'Shared chart' : null, DIFFICULTY_NAME[result.difficulty], ...(result.mode ? modeLabels(result.mode) : [])].filter(Boolean).join(', '))),
    h(
      'section',
      { class: 'results-hero' },
      h('p', { class: 'grade', 'data-grade': result.grade, 'aria-label': `Grade ${result.grade}` }, result.grade),
      h(
        'div',
        { class: 'stack-8' },
        score,
        h('p', { class: 'results-line num' }, `${percent(result.accuracy)} accuracy, ${result.maxCombo}× best combo`),
        toNext ? h('p', { class: 'num' }, toNext) : null,
        unfinished ? h('p', null, unfinished) : null,
        verdict || compare ? h('p', { class: 'muted num' }, verdict ? h('b', { class: 'verdict' }, verdict) : null, verdict && compare ? '. ' : null, compare) : null,
        placeLine(song, result, run),
      ),
      queue && queue.el,
    ),
    progress && earnedStrip(progress, daily),
    h(
      'div',
      { class: 'results-panes' },
      h(
        'section',
        { class: 'stack-16', 'aria-labelledby': 'hits-title' },
        h('h2', { id: 'hits-title' }, 'Hits'),
        h(
          'dl',
          { class: 'tally num' },
          LABELS.map((label, i) =>
            h('div', { 'data-j': i }, h('dt', null, label), h('dd', null, String(result.counts[i])), h('i', { style: { '--share': String(result.counts[i] / total) } })),
          ),
        ),
        watch && h('div', { class: 'row' }, watch),
      ),
      timing(result),
    ),
    h('div', { class: 'row results-actions' }, button('Play again', again, queue ? {} : { kind: 'note', hint: 'Enter' }), button('Back to song', back, { hint: 'Esc' }), button('Share', () => openShareScore(song, result, run), { kind: 'quiet' })),
  );

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') back();
    else if (e.code === 'Backquote') again();
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) queue?.next() || again();
    else return;
    e.preventDefault();
  };

  let frame = 0;
  return {
    el,
    enter() {
      document.title = `${result.grade} on ${song.meta.title} · Rhythm`;
      window.addEventListener('keydown', onKey);
      queue?.enter();
      if (reducedMotion()) return;
      const start = performance.now();
      const count = (now: number): void => {
        const x = Math.min(1, Math.max(0, (now - start) / 900));
        score.textContent = number(result.score * (1 - (1 - x) ** 4));
        if (x < 1) frame = requestAnimationFrame(count);
      };
      frame = requestAnimationFrame(count);
    },
    leave() {
      queue?.leave();
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey);
    },
  };
}

function timing(result: PlayResult): HTMLElement {
  const bins = new Array<number>(BINS).fill(0);
  for (const e of result.errors) bins[Math.min(BINS - 1, Math.max(0, Math.floor(((e + SPREAD) / (2 * SPREAD)) * BINS)))]++;
  const top = Math.max(1, ...bins);
  const mid = median(result.errors);
  const side = Math.abs(mid) < 3 ? 'right on the beat' : `${Math.abs(Math.round(mid))} ms ${mid < 0 ? 'early' : 'late'}`;

  const advice = h('div', { class: 'row' });
  // Scattered hits have a middle too, but it says nothing about the setup.
  const spread = median(result.errors.map((e) => Math.abs(e - mid)));
  if (result.errors.length >= 30 && Math.abs(mid) >= 8 && spread <= 30) {
    const fix = button(`Shift timing by ${Math.round(mid) > 0 ? '+' : '−'}${Math.abs(Math.round(mid))} ms`, () => {
      updateSettings({ audioOffsetMs: getSettings().audioOffsetMs + Math.round(mid) });
      advice.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Timing shifted. It applies from your next play.'));
    });
    advice.append(fix);
  }

  return h(
    'section',
    { class: 'stack-16', 'aria-labelledby': 'timing-title' },
    h('h2', { id: 'timing-title' }, 'Timing'),
    h('div', { class: 'histogram', 'aria-hidden': 'true' }, bins.map((n) => h('i', { style: { '--v': String(n / top) } }))),
    h('div', { class: 'histogram-axis muted' }, h('span', null, 'Early'), h('span', null, 'Late')),
    h('p', null, result.errors.length ? `Your typical hit was ${side}.` : 'No hits to measure.'),
    advice,
  );
}
