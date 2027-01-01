import type { Song } from '../app/song.ts';
import { tuneChart } from '../analysis/tune.ts';
import { getTune, setTune } from '../store/tunes.ts';
import type { ChartTune, DifficultyId } from '../types.ts';
import { chartMap } from '../ui/chartmap.ts';
import { button, openDialog, slider } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { DIFFICULTY_NAME } from './song.ts';

/** From two steps down to two steps up. */
const WORDS: Record<keyof ChartTune, readonly [string, string, string, string, string]> = {
  notes: ['Half as many', 'Fewer', 'As made', 'More', 'Many more'],
  holds: ['None', 'Fewer', 'As made', 'More', 'Many more'],
  chords: ['None', 'Fewer', 'As made', 'More', 'Many more'],
};
const NAMES: Record<keyof ChartTune, string> = { notes: 'Notes', holds: 'Long notes', chords: 'Chords' };
const KEYS = ['notes', 'holds', 'chords'] as const;

export function tuneText(tune: ChartTune | null): string {
  if (!tune) return '';
  const words = KEYS.filter((k) => tune[k]).map((k) => (k !== 'notes' && tune[k] === -2 ? 'no' : WORDS[k][tune[k] + 2].toLowerCase()) + ` ${NAMES[k].toLowerCase()}`);
  const text = words.join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

function openTune({ meta, beatmap }: Song, difficulty: DifficultyId, onChange: () => void): void {
  const made = beatmap.charts[difficulty];
  const tune: ChartTune = { notes: 0, holds: 0, chords: 0, ...getTune(meta.id) };
  const map = chartMap(beatmap.durationMs);
  const count = h('b', null);
  const facts = h('p', { class: 'num', role: 'status' });
  const limit = h('p', { class: 'hint' });

  const paint = (): void => {
    const chart = tuneChart(beatmap, difficulty, tune);
    count.textContent = `${number(chart.notes.length)} notes`;
    const change = chart.notes.length - made.notes.length;
    facts.replaceChildren(count, h('span', { class: 'muted' }, ` ${change ? `(${change > 0 ? '+' : '−'}${number(Math.abs(change))}) ` : ''}★ ${chart.stars.toFixed(1)}, ${chart.nps.toFixed(1)} per second`));
    map.show(chart);
    // A dense chart can be full, and then the last step has nothing left to add.
    const full = KEYS.some((k) => tune[k] === 2 && JSON.stringify(tuneChart(beatmap, difficulty, { ...tune, [k]: 1 }).notes) === JSON.stringify(chart.notes));
    limit.textContent = full ? 'This is as much as fits into this song at this difficulty.' : '';
  };
  const sliders = KEYS.map((key) =>
    slider({
      label: NAMES[key], min: -2, max: 2, step: 1, value: tune[key], format: (v) => WORDS[key][v + 2],
      onInput: (v) => {
        tune[key] = v;
        setTune(meta.id, tune);
        paint();
        onChange();
      },
    }),
  );
  const reset = button('Back to the chart as made', () => {
    KEYS.forEach((key, i) => {
      tune[key] = 0;
      sliders[i].set(0);
    });
    setTune(meta.id, null);
    paint();
    onChange();
  });

  openDialog(
    'Change the chart',
    [
      h('div', { class: 'stack-12' }, h('p', { class: 'muted' }, DIFFICULTY_NAME[difficulty]), facts, map.el, limit),
      h('div', { class: 'stack-16' }, sliders.map((s) => s.el), h('p', { class: 'hint' }, 'Chords are notes you hit together. Added notes are always on sounds and beats of the song.')),
      h('div', { class: 'stack-16' }, h('p', null, 'Changed charts do not count as a best. This song remembers your choice, for all difficulties.'), h('div', { class: 'row' }, reset)),
    ],
    { onClose: () => map.destroy(), class: 'tune' },
  );
  paint();
}

/** A small button with a line that says what is changed. */
export function tuneControl(song: Song, difficulty: () => DifficultyId, onChange: () => void): HTMLElement {
  const summary = h('span', { class: 'hint' }, tuneText(getTune(song.meta.id)));
  const changed = (): void => {
    summary.textContent = tuneText(getTune(song.meta.id));
    onChange();
  };
  return h('div', { class: 'song-option' }, button('Change the chart', () => openTune(song, difficulty(), changed)), summary);
}
