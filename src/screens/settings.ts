import { reducedMotion, setMotionOverride } from '../app/nav.ts';
import { approachFor, getSettings, speedOf, updateSettings } from '../store/settings.ts';
import type { Settings } from '../types.ts';
import { button, choice, openDialog, slider, toggle } from '../ui/controls.ts';
import { h, keyName } from '../ui/dom.ts';
import { openCalibration } from './calibrate.ts';
import { colorControls } from './colors.ts';
import { playSettings } from './play-settings.ts';

const signed = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} ms`;
const share = (v: number): string => `${Math.round(v * 100)}%`;

export function openSettings(onClose?: () => void): void {
  const s = getSettings();
  const audioOffset = slider({
    label: 'Sound delay', min: -200, max: 300, step: 1, value: s.audioOffsetMs, format: signed, onInput: (audioOffsetMs) => updateSettings({ audioOffsetMs }),
  });

  openDialog(
    'Settings',
    [
      section('Keys', keyBinder(), h('p', { class: 'muted' }, 'Choose a lane, then press the key you want.')),
      section(
        'Timing',
        audioOffset.el,
        h('div', { class: 'row' }, button('Measure it for me', () => openCalibration((v) => audioOffset.set(v)))),
        slider({ label: 'Picture delay', min: -100, max: 100, step: 1, value: s.visualOffsetMs, format: signed, onInput: (visualOffsetMs) => updateSettings({ visualOffsetMs }) }).el,
      ),
      section(
        'Sound',
        slider({ label: 'Music', min: 0, max: 1, step: 0.01, value: s.musicVolume, format: share, onInput: (musicVolume) => updateSettings({ musicVolume }) }).el,
        slider({ label: 'Hit sounds', min: 0, max: 1, step: 0.01, value: s.hitVolume, format: share, onInput: (hitVolume) => updateSettings({ hitVolume }) }).el,
      ),
      section(
        'Stage',
        speedSlider().el,
        choice<Settings['view']>({ label: 'View', options: [{ value: 'stage', label: '3D' }, { value: 'flat', label: 'Flat' }], value: s.view, onChange: (view) => updateSettings({ view }) }),
        slider({ label: 'Stage lights', min: 0, max: 1, step: 0.05, value: s.stageLight, format: share, onInput: (stageLight) => updateSettings({ stageLight }) }).el,
        choice<Settings['scroll']>({ label: 'Notes move (flat view)', options: [{ value: 'down', label: 'Down' }, { value: 'up', label: 'Up' }], value: s.scroll, onChange: (scroll) => updateSettings({ scroll }) }),
        toggle('Less motion', reducedMotion(), (reduced) => {
          updateSettings({ reducedMotion: reduced });
          setMotionOverride(reduced);
        }),
        toggle('Show frame rate', s.showFps, (showFps) => updateSettings({ showFps })),
      ),
      section('Play', ...playSettings(s)),
      section('Colors', colorControls()),
    ],
    { onClose },
  );
}

/** How fast the notes come. The speed of the song itself is one of the mods. */
export function speedSlider(): { el: HTMLElement; refresh(): void } {
  const { el, set } = slider({
    label: 'Note speed', min: 0.4, max: 2.5, step: 0.05, value: speedOf(getSettings().approachMs),
    format: (v) => `${Number(v.toFixed(2))}x`, onInput: (speed) => updateSettings({ approachMs: approachFor(speed) }),
  });
  return {
    el: h('div', { class: 'stack-4' }, el, h('p', { class: 'hint' }, 'Only how fast the notes move. Every speed is on the beat.')),
    refresh: () => set(speedOf(getSettings().approachMs)),
  };
}

const section = (title: string, ...children: Node[]): HTMLElement => h('section', { class: 'stack-16' }, h('h3', null, title), children);

function keyBinder(): HTMLElement {
  const status = h('p', { class: 'sr-only', role: 'status' });
  const buttons = getSettings().keys.map((code, lane) => {
    const b = h('button', { type: 'button', class: 'key', 'data-lane': lane, 'aria-label': `Lane ${lane + 1}: ${keyName(code)}` }, keyName(code));
    b.addEventListener('click', () => b.toggleAttribute('data-waiting', true));
    b.addEventListener('blur', () => b.removeAttribute('data-waiting'));
    b.addEventListener('keydown', (e) => {
      if (!b.hasAttribute('data-waiting')) return;
      e.preventDefault();
      e.stopPropagation();
      b.removeAttribute('data-waiting');
      // Escape cancels; Backquote is the quick-restart key.
      if (e.code === 'Escape' || e.code === 'Backquote' || !e.code) return;
      const keys = [...getSettings().keys] as Settings['keys'];
      const taken = keys.indexOf(e.code);
      if (taken >= 0) keys[taken] = keys[lane];
      keys[lane] = e.code;
      updateSettings({ keys });
      buttons.forEach((other, i) => {
        other.textContent = keyName(keys[i]);
        other.setAttribute('aria-label', `Lane ${i + 1}: ${keyName(keys[i])}`);
      });
      status.textContent = `Lane ${lane + 1} is now ${keyName(e.code)}`;
    });
    return b;
  });
  return h('div', { class: 'key-row' }, buttons, status);
}
