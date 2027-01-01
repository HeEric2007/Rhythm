import { getSettings, onSettings } from '../store/settings.ts';
import type { Chart } from '../types.ts';
import { h } from './dom.ts';

/** The whole chart at a glance: time runs left to right, one row per lane. */
export function chartMap(durationMs: number): { el: HTMLElement; show(chart: Chart): void; playhead(ms: number): void; destroy(): void } {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const head = h('i', { class: 'map-head' });
  const el = h('div', { class: 'map' }, canvas, head);
  let chart: Chart | null = null;
  let width = 0;

  const draw = (): void => {
    if (!chart || !width) return;
    const dpr = Math.min(devicePixelRatio, 2.5);
    const height = el.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const g = canvas.getContext('2d')!;
    const row = canvas.height / 4;
    const bar = row * 0.56;
    const w = Math.max(1.5 * dpr, canvas.width / 900);
    const { lanes, holds } = getSettings().colors;
    for (const lane of [0, 1, 2, 3]) {
      const y = Math.round(row * lane + (row - bar) / 2);
      for (const n of chart.notes) {
        if (n.lane !== lane) continue;
        const x = (n.t / durationMs) * canvas.width;
        if (n.d) {
          g.fillStyle = holds ?? lanes[lane];
          g.globalAlpha = 0.45;
          g.fillRect(x, y, (n.d / durationMs) * canvas.width, bar);
        }
        g.fillStyle = lanes[lane];
        g.globalAlpha = 0.9;
        g.fillRect(x, y, w, bar);
      }
    }
  };

  const watch = new ResizeObserver(() => {
    width = el.clientWidth;
    draw();
  });
  watch.observe(el);
  const stopListening = onSettings(draw);

  return {
    el,
    show(next) {
      chart = next;
      draw();
    },
    playhead(ms) {
      head.style.transform = `translateX(${Math.min(1, Math.max(0, ms / durationMs)) * width}px)`;
    },
    destroy() {
      watch.disconnect();
      stopListening();
    },
  };
}
