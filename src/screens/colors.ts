import { DEFAULT_COLORS, THEMES, usesTheme } from '../store/colors.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { lockReason } from '../store/unlocks.ts';
import type { StageColors } from '../types.ts';
import { button, swatch, toggle } from '../ui/controls.ts';
import { cards } from '../ui/cards.ts';
import { h } from '../ui/dom.ts';

const JUDGEMENTS = ['Perfect', 'Great', 'Good', 'OK', 'Miss'];

/** Every change is saved at once, and the stage behind the dialog follows. */
export function colorControls(): HTMLElement {
  const own = h('div', { class: 'stack-24' });
  const themes = cards({
    label: 'Themes',
    class: 'themes',
    cards: THEMES.map(({ name, colors }) => ({
      value: name,
      label: name,
      icon: h('span', { class: 'theme-dots', style: { '--floor': colors.floor } }, colors.lanes.map((lane) => h('i', { style: { background: lane } }))),
      locked: lockReason('theme', name),
    })),
    value: null,
    onPick: (name) => {
      change(THEMES.find((t) => t.name === name)!.colors);
      build();
    },
  });
  const change = (patch: Partial<StageColors>): void => {
    updateSettings({ colors: { ...getSettings().colors, ...patch } });
    mark();
  };
  const mark = (): void => {
    const now = getSettings().colors;
    themes.set(THEMES.find((t) => usesTheme(now, t.colors))?.name ?? null);
  };
  const replaced = <T extends string[]>(list: T, i: number, v: string): T => list.map((old, k) => (k === i ? v : old)) as T;

  const build = (): void => {
    const c = getSettings().colors;
    const bars = swatch('Bars', c.holds ?? c.lanes[0], (holds) => change({ holds }));
    bars.el.hidden = c.holds === null;
    own.replaceChildren(
      group('Notes', c.lanes.map((lane, i) => swatch(`Lane ${i + 1}`, lane, (v) => change({ lanes: replaced(getSettings().colors.lanes, i, v) })).el)),
      h(
        'div',
        { class: 'stack-12' },
        toggle('Long bars match their notes', c.holds === null, (match) => {
          const holds = match ? null : getSettings().colors.lanes[0];
          change({ holds });
          if (holds) bars.set(holds);
          bars.el.hidden = match;
        }),
        h('div', { class: 'swatches' }, bars.el),
      ),
      group('Stage', [
        swatch('Outlines', c.rims, (rims) => change({ rims })).el,
        swatch('Edges', c.edges, (edges) => change({ edges })).el,
        swatch('Floor', c.floor, (floor) => change({ floor })).el,
      ]),
      h('p', { class: 'muted' }, 'A bright floor is dimmed, so that the notes and the combo stay easy to see.'),
      group('Hit words and timing bar', c.judgements.map((color, i) => swatch(JUDGEMENTS[i], color, (v) => change({ judgements: replaced(getSettings().colors.judgements, i, v) })).el)),
    );
  };
  build();
  mark();
  return h(
    'div',
    { class: 'stack-24' },
    themes.el,
    own,
    button('Reset colors', () => {
      change(DEFAULT_COLORS);
      build();
    }),
  );
}

const group = (title: string, swatches: HTMLElement[]): HTMLElement =>
  h('div', { class: 'stack-12', role: 'group', 'aria-label': title }, h('h4', null, title), h('div', { class: 'swatches' }, swatches));
