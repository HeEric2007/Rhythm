import { followSong, hasFollowed, type Song } from '../app/song.ts';
import { followed, tuneChart } from '../analysis/tune.ts';
import { getTune, setTune } from '../store/tunes.ts';
import type { ChartTune, DifficultyId, Follow } from '../types.ts';
import { chartMap } from '../ui/chartmap.ts';
import { button, choice, openDialog, slider } from '../ui/controls.ts';
import { h, number } from '../ui/dom.ts';
import { DIFFICULTY_NAME } from './song.ts';

const KEYS = ['notes', 'holds', 'chords'] as const;
type Key = (typeof KEYS)[number];

/** From two steps down to two steps up. */
const WORDS: Record<Key, readonly [string, string, string, string, string]> = {
  notes: ['Half as many', 'Fewer', 'As made', 'More', 'Many more'],
  holds: ['None', 'Fewer', 'As made', 'More', 'Many more'],
  chords: ['None', 'Fewer', 'As made', 'More', 'Many more'],
};
const NAMES: Record<Key, string> = { notes: 'Notes', holds: 'Long notes', chords: 'Chords' };

const PARTS = [{ value: 'all', label: 'Everything' }, { value: 'vocals', label: 'Vocals' }, { value: 'drums', label: 'Drums' }] as const;
type Part = (typeof PARTS)[number]['value'];
const ABOUT: Record<Part, string> = {
  all: 'The notes follow whatever stands out in the music.',
  vocals: 'The notes follow what is sung, and held words become long notes. This works best with one clear singer. Where nobody sings for a while, the notes keep the beat.',
  drums: 'The notes follow the kick, the snare and the hi-hats. Where the drums stop for a while, the notes keep the beat.',
};
const MISSING: Record<Follow, string> = {
  vocals: 'There is no clear voice to follow in this song, so the notes follow everything.',
  drums: 'There are no clear drums to follow in this song, so the notes follow everything.',
};

export function tuneText(tune: ChartTune | null): string {
  if (!tune) return '';
  const words = KEYS.filter((k) => tune[k]).map((k) => (k !== 'notes' && tune[k] === -2 ? 'no' : WORDS[k][tune[k] + 2].toLowerCase()) + ` ${NAMES[k].toLowerCase()}`);
  if (tune.follow) words.unshift(`notes follow the ${tune.follow}`);
  const text = words.join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

function openTune(song: Song, difficulty: DifficultyId, onChange: () => void): void {
  const { meta, beatmap } = song;
  const tune: ChartTune = { notes: 0, holds: 0, chords: 0, ...getTune(meta.id) };
  const map = chartMap(beatmap.durationMs);
  const count = h('b', null);
  const facts = h('p', { class: 'num', role: 'status' });
  const limit = h('p', { class: 'hint' });

  const paint = (): void => {
    const made = (followed(beatmap, tune) ?? beatmap.charts)[difficulty];
    const chart = tuneChart(beatmap, difficulty, tune);
    count.textContent = `${number(chart.notes.length)} notes`;
    const change = chart.notes.length - made.notes.length;
    facts.replaceChildren(count, h('span', { class: 'muted' }, ` ${change ? `(${change > 0 ? '+' : '−'}${number(Math.abs(change))}) ` : ''}★ ${chart.stars.toFixed(1)}, ${chart.nps.toFixed(1)} per second`));
    map.show(chart);
    // A dense chart can be full, and then the last step has nothing left to add.
    const full = KEYS.some((k) => tune[k] === 2 && JSON.stringify(tuneChart(beatmap, difficulty, { ...tune, [k]: 1 }).notes) === JSON.stringify(chart.notes));
    limit.textContent = full ? 'This is as much as fits into this song at this difficulty.' : '';
  };
  const keep = (): void => {
    setTune(meta.id, tune);
    paint();
    onChange();
  };

  const about = h('p', { class: 'hint', role: 'status' });
  const bar = h('div', { class: 'progress-track', role: 'progressbar', 'aria-label': 'Making the chart', 'aria-valuemin': '0', 'aria-valuemax': '100', hidden: true }, h('i', null));
  const parts = choice<Part>({ label: 'Notes follow', options: PARTS, value: tune.follow ?? 'all', onChange: (part) => void choose(part) });
  let making: AbortController | null = null;

  const settle = (part: Part, text = ABOUT[part]): void => {
    bar.hidden = true;
    about.textContent = text;
    for (const input of parts.querySelectorAll('input')) input.checked = input.value === part;
    if ((tune.follow ?? 'all') === part) return;
    tune.follow = part === 'all' ? undefined : part;
    keep();
  };

  async function choose(part: Part): Promise<void> {
    making?.abort();
    making = null;
    if (part === 'all') return settle(part);
    if (!hasFollowed(song, part)) {
      const mine = (making = new AbortController());
      about.textContent = part === 'vocals' ? 'Listening for the voice. This takes a few seconds.' : 'Listening for the drums. This takes a few seconds.';
      bar.hidden = false;
      try {
        await followSong(song, part, (ratio) => {
          if (mine.signal.aborted) return;
          bar.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
          (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${ratio})`;
        }, mine.signal);
      } catch (err) {
        if (mine.signal.aborted) return;
        console.warn('No chart for this part', err);
        making = null;
        return settle('all', 'That did not work on this device, so the notes follow everything.');
      }
      if (mine.signal.aborted) return;
      making = null;
    }
    if (beatmap.follow?.[part]?.charts) settle(part);
    else settle('all', MISSING[part]);
  }

  const sliders = KEYS.map((key) =>
    slider({
      label: NAMES[key], min: -2, max: 2, step: 1, value: tune[key], format: (v) => WORDS[key][v + 2],
      onInput: (v) => {
        tune[key] = v;
        keep();
      },
    }),
  );
  const reset = button('Back to the chart as made', () => {
    KEYS.forEach((key, i) => {
      tune[key] = 0;
      sliders[i].set(0);
    });
    making?.abort();
    making = null;
    tune.follow = undefined;
    settle('all');
    keep();
  });

  openDialog(
    'Change the chart',
    [
      h('div', { class: 'stack-12' }, h('p', { class: 'muted' }, DIFFICULTY_NAME[difficulty]), facts, map.el, limit),
      h('div', { class: 'stack-8' }, parts, bar, about),
      h('div', { class: 'stack-16' }, sliders.map((s) => s.el), h('p', { class: 'hint' }, 'Chords are notes you hit together. Added notes are always on sounds and beats of the song.')),
      h('div', { class: 'stack-16' }, h('p', null, 'Changed charts do not count as a best. This song remembers your choice, for all difficulties.'), h('div', { class: 'row' }, reset)),
    ],
    {
      onClose: () => {
        making?.abort();
        map.destroy();
      },
      class: 'tune',
    },
  );
  about.textContent = ABOUT[tune.follow ?? 'all'];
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
