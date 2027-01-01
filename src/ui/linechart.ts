import { h, percent } from './dom.ts';

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 200;
const PAD = { top: 12, right: 12, bottom: 28, left: 48 };

function svg(tag: string, attributes: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  if (text) el.textContent = text;
  return el;
}

const day = (at: number): string => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Shares from 0 to 1, oldest first. One line in one color, so it needs no legend. */
export function accuracyChart(points: readonly { at: number; accuracy: number }[]): { el: HTMLElement; destroy(): void } {
  const low = Math.min(0.9, Math.floor(Math.min(...points.map((p) => p.accuracy)) * 10) / 10);
  const plot = svg('svg', { class: 'line-chart', height: HEIGHT, 'aria-hidden': 'true' });
  const last = points[points.length - 1];
  const readout = h('p', { class: 'muted num' });
  const say = (p: typeof last, when: string): void => readout.replaceChildren(h('b', { class: 'line-value' }, percent(p.accuracy)), ` ${when}`);
  const rest = (): void => say(last, 'last time');
  const cross = svg('line', { class: 'line-cross', y1: PAD.top, y2: HEIGHT - PAD.bottom, visibility: 'hidden' });
  let width = 0;
  let marks: SVGElement[] = [];
  const x = (i: number): number => PAD.left + ((width - PAD.left - PAD.right) * (points.length === 1 ? 0.5 : i / (points.length - 1)));
  const y = (v: number): number => PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - (v - low) / (1 - low));

  const draw = (): void => {
    plot.setAttribute('width', String(width));
    const grid = [low, (low + 1) / 2, 1].flatMap((v) => [
      svg('line', { class: 'line-grid', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v) }),
      svg('text', { x: PAD.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, `${Number((v * 100).toFixed(1))}%`),
    ]);
    const first = day(points[0].at), end = day(last.at);
    const dates = first === end
      ? [svg('text', { x: width - PAD.right, y: HEIGHT - 6, 'text-anchor': 'end' }, end)]
      : [svg('text', { x: PAD.left, y: HEIGHT - 6 }, first), svg('text', { x: width - PAD.right, y: HEIGHT - 6, 'text-anchor': 'end' }, end)];
    // Many points would cover the line, so only the last one keeps its ring.
    marks = points.map((p, i) => svg('circle', { class: points.length > 20 && i < points.length - 1 ? 'line-dot' : 'line-point', cx: x(i), cy: y(p.accuracy), r: 4 }));
    plot.replaceChildren(...grid, ...dates, cross, svg('polyline', { class: 'line', points: points.map((p, i) => `${x(i)},${y(p.accuracy)}`).join(' ') }), ...marks);
  };

  const leave = (): void => {
    cross.setAttribute('visibility', 'hidden');
    for (const m of marks) m.removeAttribute('data-on');
    rest();
  };
  plot.addEventListener('pointermove', (e) => {
    const share = ((e as PointerEvent).offsetX - PAD.left) / Math.max(1, width - PAD.left - PAD.right);
    const i = Math.min(points.length - 1, Math.max(0, Math.round(share * (points.length - 1))));
    marks.forEach((m, k) => m.toggleAttribute('data-on', k === i));
    cross.setAttribute('x1', String(x(i)));
    cross.setAttribute('x2', String(x(i)));
    cross.setAttribute('visibility', 'visible');
    say(points[i], `on ${day(points[i].at)}`);
  });
  plot.addEventListener('pointerleave', leave);
  rest();

  const el = h(
    'div',
    { class: 'stack-8' },
    readout,
    plot as unknown as HTMLElement,
    h(
      'table',
      { class: 'sr-only' },
      h('caption', null, 'Accuracy of each run, oldest first'),
      h('tbody', null, points.map((p) => h('tr', null, h('th', { scope: 'row' }, day(p.at)), h('td', null, percent(p.accuracy))))),
    ),
  );
  const watch = new ResizeObserver(() => {
    if (!el.clientWidth || el.clientWidth === width) return;
    width = el.clientWidth;
    draw();
  });
  watch.observe(el);
  return { el, destroy: () => watch.disconnect() };
}
