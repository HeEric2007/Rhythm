import { makeTake } from '../audio/speed.ts';
import { MAX_RATE, MIN_RATE, MOD_INFO, modeLabels, RATE_STEP, sanitizeMode, whyNotBest } from '../game/mode.ts';
import { newSeed } from '../app/run.ts';
import { savedMods, saveMods } from '../store/mods.ts';
import { MODS } from '../types.ts';
import type { ModId, PlayMode } from '../types.ts';
import { button, openDialog, slider } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

/** Random lanes make a mirrored chart pointless. */
const OPPOSITE: Partial<Record<ModId, ModId>> = { mirror: 'random', random: 'mirror' };

/** A speed has to stand still this long before the song is made ready for it. */
const SETTLE_MS = 500;

/** The button and the one-line summary on the song screen. */
export function modsControl(buffer: AudioBuffer, onChange: () => void): { button: HTMLElement; summary: HTMLElement; mode(): PlayMode } {
  let mode = savedMods();
  const summary = h('p', { class: 'mods-summary' });
  const paint = (): void => {
    const labels = modeLabels(mode);
    const warning = whyNotBest(mode);
    summary.hidden = !labels.length;
    summary.replaceChildren(h('b', null, labels.join(', ')), warning ? `. ${warning}` : '');
  };
  paint();
  // The song is made ready for another speed while the player is still looking around.
  let timer = window.setTimeout(() => makeTake(buffer, mode.rate), SETTLE_MS);
  const open = button('Mods', () =>
    openMods(mode, (next) => {
      mode = next;
      saveMods(mode);
      paint();
      clearTimeout(timer);
      timer = window.setTimeout(() => makeTake(buffer, mode.rate), SETTLE_MS);
      onChange();
    }),
  );
  return {
    button: open,
    summary,
    mode: () => (mode.mods.includes('random') ? { ...mode, seed: newSeed() } : mode),
  };
}

export function openMods(start: PlayMode, onChange: (mode: PlayMode) => void): void {
  let mode = start;
  const warning = h('p', { class: 'notice', role: 'status' });
  const boxes = new Map<ModId, HTMLInputElement>();
  const change = (patch: Partial<PlayMode>): void => {
    mode = { ...mode, ...patch };
    for (const [id, box] of boxes) box.checked = mode.mods.includes(id);
    warning.textContent = whyNotBest(mode);
    warning.hidden = !warning.textContent;
    onChange(mode);
  };
  const set = (id: ModId, on: boolean): void =>
    change({ mods: MODS.filter((m) => (m === id ? on : mode.mods.includes(m) && !(on && m === OPPOSITE[id]))) });

  const list = MODS.map((id) => {
    const box = h('input', { type: 'checkbox', role: 'switch', checked: mode.mods.includes(id), 'aria-describedby': `mod-${id}` });
    box.addEventListener('change', () => set(id, box.checked));
    boxes.set(id, box);
    return h(
      'label',
      { class: 'toggle mod' },
      h('span', null, h('b', null, MOD_INFO[id].name), h('span', { class: 'hint', id: `mod-${id}` }, MOD_INFO[id].about)),
      box,
    );
  });
  const speed = slider({
    label: 'Song speed', min: MIN_RATE, max: MAX_RATE, step: RATE_STEP, value: mode.rate,
    format: (v) => `${Number(v.toFixed(2))}x`, onInput: (rate) => change(sanitizeMode({ ...mode, rate })),
  });
  warning.textContent = whyNotBest(mode);
  warning.hidden = !warning.textContent;
  openDialog('Mods', [
    h('div', { class: 'stack-4' }, speed.el, h('p', { class: 'hint' }, 'The song and its notes get slower or faster, at the same pitch. You have as much time for each hit as always.')),
    h('div', { class: 'stack-8' }, list),
    warning,
    h('div', { class: 'row' }, button('Turn everything off', () => {
      speed.set(1);
      change({ mods: [], rate: 1 });
    })),
  ]);
}
