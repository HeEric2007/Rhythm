import type { Song } from '../app/song.ts';
import { chartFor, MAX_RATE, MIN_RATE, RATE_STEP, sanitizeMode } from '../game/mode.ts';
import { barLines, busiest, sectionChart } from '../game/practice.ts';
import type { Section } from '../game/practice.ts';
import { readJson, writeJson } from '../store/storage.ts';
import type { DifficultyId, PlayMode, PlayResult } from '../types.ts';
import { chartMap } from '../ui/chartmap.ts';
import { button, openDialog, slider } from '../ui/controls.ts';
import { h, percent, time } from '../ui/dom.ts';

const KEY = 'rhythm.practice';
const FIRST_RATE = 0.75;

/** The part that was practised last, until the page is closed. */
const last = new Map<string, [number, number]>();

const speedText = (rate: number): string => `${Number(rate.toFixed(2))}x`;

function savedRate(): number {
  const rate = (readJson(KEY) as { rate?: unknown } | null)?.rate;
  return typeof rate === 'number' ? sanitizeMode({ rate }).rate : FIRST_RATE;
}

/** Choose a part of the song and a speed. */
export function openPractice(song: Song, difficulty: DifficultyId, mode: PlayMode, onStart: (section: Section, mode: PlayMode) => void): void {
  const { beatmap, meta } = song;
  const chart = chartFor(beatmap, difficulty, mode);
  const lines = barLines(beatmap);
  const end = lines.length - 1;
  const slot = `${meta.id}|${difficulty}`;
  let [from, to] = last.get(slot) ?? busiest(chart, lines);
  let rate = savedRate();

  const map = chartMap(beatmap.durationMs);
  const part = h('i', { class: 'map-part' });
  map.el.append(part);
  map.el.classList.add('map-pick');
  const about = h('p', { class: 'num', role: 'status' });
  const place = (i: number): string => (i === end ? 'End of the song' : i === 0 ? 'Start of the song' : time(lines[i]));
  const edge = (label: string, value: number, onInput: (v: number) => void) =>
    slider({ label, min: 0, max: end, step: 1, value, format: place, onInput });
  const fromSlider = edge('From', from, (v) => set(Math.min(v, end - 1), Math.max(to, v + 1)));
  const toSlider = edge('To', to, (v) => set(Math.min(from, v - 1), Math.max(v, 1)));

  const section = (): Section => ({ fromMs: lines[from], toMs: to === end ? null : lines[to] });

  function set(a: number, b: number): void {
    from = Math.max(0, a);
    to = Math.min(end, b);
    fromSlider.set(from);
    toSlider.set(to);
    paint();
  }

  function paint(): void {
    const share = (i: number): number => (lines[i] / beatmap.durationMs) * 100;
    part.style.left = `${share(from)}%`;
    part.style.width = `${share(to) - share(from)}%`;
    const bars = to - from;
    const notes = sectionChart(chart, section()).notes.length;
    about.textContent = `${bars} ${bars === 1 ? 'bar' : 'bars'}, ${notes} ${notes === 1 ? 'note' : 'notes'}`;
  }

  // Grab the end that is nearer, and drag it from bar to bar.
  let grabbed: 'from' | 'to' | null = null;
  const lineAt = (e: PointerEvent): number => {
    const box = map.el.getBoundingClientRect();
    const ms = ((e.clientX - box.left) / box.width) * beatmap.durationMs;
    let near = 0;
    for (let i = 1; i <= end; i++) if (Math.abs(lines[i] - ms) < Math.abs(lines[near] - ms)) near = i;
    return near;
  };
  const drag = (e: PointerEvent): void => {
    const at = lineAt(e);
    if (grabbed === 'from') set(Math.min(at, to - 1), to);
    else if (grabbed === 'to') set(from, Math.max(at, from + 1));
  };
  map.el.addEventListener('pointerdown', (e) => {
    const at = lineAt(e);
    grabbed = Math.abs(at - from) <= Math.abs(at - to) ? 'from' : 'to';
    map.el.setPointerCapture(e.pointerId);
    drag(e);
  });
  map.el.addEventListener('pointermove', drag);
  for (const type of ['pointerup', 'pointercancel'] as const) map.el.addEventListener(type, () => (grabbed = null));

  const speed = slider({
    label: 'Song speed', min: MIN_RATE, max: MAX_RATE, step: RATE_STEP, value: rate, format: speedText,
    onInput: (v) => (rate = sanitizeMode({ rate: v }).rate),
  });
  const dialog = openDialog(
    'Practice',
    [
      h('p', { class: 'muted' }, 'Choose a part. It starts over and over until you leave, and nothing is recorded.'),
      h('div', { class: 'stack-16' }, map.el, fromSlider.el, toSlider.el, about, h('div', { class: 'row' }, button('Busiest part', () => set(...busiest(chart, lines)), { kind: 'quiet' }), button('Whole song', () => set(0, end), { kind: 'quiet' }))),
      speed.el,
      h('div', { class: 'row' }, button('Start', start, { kind: 'note', class: 'btn-wide' })),
    ],
    { onClose: () => map.destroy(), class: 'practice-dialog' },
  );
  map.show(chart);
  paint();

  function start(): void {
    last.set(slot, [from, to]);
    writeJson(KEY, { rate });
    dialog.close();
    onStart(section(), { ...mode, rate });
  }
}

/** What is on the stage while practising: how it goes, and the speed. */
export function practicePanel(start: number, actions: { onSpeed(rate: number): void; onRestart(): void }) {
  let rate = start;
  let loop = 1;
  const count = h('b', null, 'Loop 1');
  const how = h('span', { class: 'practice-keys' }, '− and + change the speed, R starts over');
  const out = h('output', { class: 'num', 'aria-label': 'Song speed' }, speedText(rate));
  const change = (steps: number): void => {
    const next = sanitizeMode({ rate: rate + steps * RATE_STEP }).rate;
    if (next === rate) return;
    rate = next;
    out.textContent = speedText(rate);
    writeJson(KEY, { rate });
    actions.onSpeed(rate);
  };
  const small = (label: string, text: string, onClick: () => void): HTMLElement => {
    const b = button(text, () => {
      // Or the next Space would press it again.
      b.blur();
      onClick();
    });
    b.setAttribute('aria-label', label);
    return b;
  };
  const el = h(
    'section',
    { class: 'practice', 'aria-label': 'Practice' },
    h('p', { class: 'num', role: 'status' }, count, how),
    h('div', { class: 'practice-speed' }, small('Slower', '−', () => change(-1)), out, small('Faster', '+', () => change(1))),
    small('Start over', 'Start over', actions.onRestart),
  );
  return {
    el,
    /** Each `steps` is one step of the speed slider. */
    change,
    passed(result: PlayResult): void {
      how.className = '';
      const missed = result.counts[4];
      count.textContent = `Loop ${++loop}`;
      how.textContent = `Last time ${percent(result.accuracy)}, ${missed === 0 ? 'no misses' : missed === 1 ? '1 miss' : `${missed} misses`}`;
    },
  };
}
