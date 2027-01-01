import { DEFAULT_COLORS } from '../store/colors.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import type { StageColors } from '../types.ts';
import { button, swatch, toggle } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

const JUDGEMENTS = ['Perfect', 'Great', 'Good', 'OK', 'Miss'];

/** Every change is saved at once, and the stage behind the dialog follows. */
export function colorControls(): HTMLElement {
  const root = h('div', { class: 'stack-24' });
  const change = (patch: Partial<StageColors>): void => {
    updateSettings({ colors: { ...getSettings().colors, ...patch } });
  };
  const replaced = <T extends string[]>(list: T, i: number, v: string): T => list.map((old, k) => (k === i ? v : old)) as T;

  const build = (): void => {
    const c = getSettings().colors;
    const bars = swatch('Bars', c.holds ?? c.lanes[0], (holds) => change({ holds }));
    bars.el.hidden = c.holds === null;
    root.replaceChildren(
      sample(),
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
      button('Reset colors', () => {
        updateSettings({ colors: DEFAULT_COLORS });
        build();
      }),
    );
  };
  build();
  return root;
}

const group = (title: string, swatches: HTMLElement[]): HTMLElement =>
  h('div', { class: 'stack-12', role: 'group', 'aria-label': title }, h('h4', null, title), h('div', { class: 'swatches' }, swatches));

/** Two single notes and two long ones above their targets. */
function sample(): HTMLElement {
  const y = ['2.5rem', '4.25rem', '1rem', '3.5rem'];
  return h(
    'div',
    { class: 'stage-sample', 'aria-hidden': 'true' },
    h('div', null, y.map((top, lane) => h('div', { 'data-lane': lane, style: { '--y': top } }, lane % 2 ? h('u') : null, h('i'), h('b')))),
  );
}
