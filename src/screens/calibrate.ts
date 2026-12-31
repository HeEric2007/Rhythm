import { engine } from '../app/song.ts';
import { eventTime } from '../game/input.ts';
import { getSettings, updateSettings } from '../store/settings.ts';
import { button, openDialog } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

const GAP_MS = 600;
const CLICKS = 20;
/** The first taps find the pulse; only the rest are measured. */
const WARM_UP = 4;
const LEAD_IN_MS = 900;

function clickTrack(): AudioBuffer {
  const sampleRate = 44100;
  const buffer = new AudioBuffer({ length: Math.ceil(((CLICKS * GAP_MS) / 1000) * sampleRate), numberOfChannels: 1, sampleRate });
  const x = buffer.getChannelData(0);
  for (let i = 0; i < CLICKS; i++) {
    const start = Math.round(((i * GAP_MS) / 1000) * sampleRate);
    const pitch = i % 4 === 0 ? 1760 : 1320;
    for (let n = 0; n < 0.04 * sampleRate; n++) {
      const t = n / sampleRate;
      x[start + n] = Math.sin(2 * Math.PI * pitch * t) * Math.exp(-t * 140) * 0.7;
    }
  }
  return buffer;
}

/** The player taps along to clicks; the median gap between click and tap is the delay of their setup. */
export function openCalibration(onDone: (ms: number) => void): void {
  const taps: number[] = [];
  let running = false;
  let timer = 0;
  let frame = 0;

  const status = h('p', { role: 'status' }, 'You will hear 20 even clicks. Close your eyes and tap along with any key, or tap the pad.');
  const dots = Array.from({ length: CLICKS - WARM_UP }, () => h('i'));
  const pad = h('button', { type: 'button', class: 'tap-pad' }, 'Start');
  const actions = h('div', { class: 'row' });

  const start = (): void => {
    taps.length = 0;
    dots.forEach((d) => d.removeAttribute('data-on'));
    actions.replaceChildren();
    running = true;
    pad.textContent = 'Tap';
    void engine.unlock();
    engine.stopPreview();
    engine.play(clickTrack(), { atMs: 0, leadInMs: LEAD_IN_MS, volume: 1 });
    const sample = (): void => {
      engine.sampleClock();
      engine.clock.frame(performance.now());
      frame = requestAnimationFrame(sample);
    };
    sample();
    timer = window.setTimeout(finish, LEAD_IN_MS + CLICKS * GAP_MS + 200);
  };

  const halt = (): void => {
    running = false;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    engine.stop();
    engine.setMusicVolume(getSettings().musicVolume);
  };

  const finish = (): void => {
    halt();
    pad.textContent = 'Start again';
    const sorted = [...taps].sort((a, b) => a - b);
    const mid = Math.round(sorted[sorted.length >> 1] ?? 0);
    const spread = (sorted[Math.floor(sorted.length * 0.75)] ?? 0) - (sorted[Math.floor(sorted.length * 0.25)] ?? 0);
    if (taps.length < 8) status.textContent = 'That was too few taps to measure. Try again, one tap per click.';
    else if (spread > 60) status.textContent = 'Those taps were too uneven to trust. Try again, staying with the click.';
    else {
      status.textContent = `Your sound delay is ${mid} ms. It is set to ${getSettings().audioOffsetMs} ms now.`;
      actions.replaceChildren(
        button(`Use ${mid} ms`, () => {
          updateSettings({ audioOffsetMs: mid });
          onDone(mid);
          dialog.close();
        }, { kind: 'note' }),
      );
    }
  };

  const tap = (e: Event): void => {
    if (!running) return;
    const at = engine.positionMs(eventTime(e));
    const click = Math.round(at / GAP_MS);
    pad.toggleAttribute('data-down', true);
    window.setTimeout(() => pad.removeAttribute('data-down'), 80);
    if (click < WARM_UP || click >= CLICKS) return;
    taps.push(at - click * GAP_MS);
    dots[click - WARM_UP].toggleAttribute('data-on', true);
  };

  pad.addEventListener('pointerdown', tap);
  pad.addEventListener('click', () => !running && start());

  const dialog = openDialog('Sound delay', [status, pad, h('div', { class: 'tap-dots', 'aria-hidden': 'true' }, dots), actions], {
    class: 'calibrate',
    onClose() {
      if (running) halt();
    },
  });
  dialog.el.addEventListener('keydown', (e) => {
    if (!running || e.key === 'Escape' || e.key === 'Tab') return;
    e.preventDefault();
    if (!e.repeat) tap(e);
  });
}
