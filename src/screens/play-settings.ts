import { updateSettings } from '../store/settings.ts';
import type { Settings } from '../types.ts';
import { toggle } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

const option = (label: string, about: string, value: boolean, onChange: (on: boolean) => void): HTMLElement =>
  h('div', null, toggle(label, value, onChange), h('p', { class: 'hint' }, about));

/** The "Play" section of the settings. */
export function playSettings(s: Settings): Node[] {
  return [
    option('Health bar', 'Misses drain it, good hits fill it. When it is empty the song ends. It starts with your next run.', s.health, (health) => updateSettings({ health })),
    option('Fever', 'The stage lights up when you hit 50 in a row, and more at 100 and 200. Your score stays the same.', s.fever, (fever) => updateSettings({ fever })),
    option('Race your best', 'While you play, the points you are ahead of your best run or behind it.', s.ghost, (ghost) => updateSettings({ ghost })),
  ];
}
