import type { SkinId } from '../types.ts';

const SVG = 'http://www.w3.org/2000/svg';

/** A drawing from path data. `attributes` go on the paths, in order. */
export function svg(width: number, height: number, paths: readonly (Record<string, string> & { d: string })[]): SVGSVGElement {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', `0 0 ${width} ${height}`);
  for (const attributes of paths) {
    const path = document.createElementNS(SVG, 'path');
    for (const [name, value] of Object.entries(attributes)) path.setAttribute(name, value);
    el.append(path);
  }
  return el;
}

const CIRCLE = 'M12 2a10 10 0 0 1 0 20a10 10 0 0 1 0-20z';
const ARROW = 'M12 2.5L21.5 12.5H16V21H8V12.5H2.5z';
const SHAPES: Record<SkinId, string> = {
  circle: CIRCLE,
  bar: 'M3.5 8.5h17a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 14v-4a1.5 1.5 0 0 1 1.5-1.5z',
  diamond: 'M12 1.5L22.5 12L12 22.5L1.5 12z',
  arrow: ARROW,
  image: CIRCLE,
  star: 'M12 2.2l3 6.3l6.9.9l-5 4.8l1.2 6.8l-6.1-3.3L5.900 21l1.200-6.800l-5-4.800l6.900-.900z',
  hex: 'M7 3.300h10L22 12l-5 8.700H7L2 12z',
};
const HILLS = 'M5 17l4.500-6l3 3.500l2.500-2.500l4 5z';

/** A note of an outer and one of an inner lane, in the player's colors. */
export function skinIcon(skin: SkinId): SVGSVGElement {
  const note = (lane: number, transform: string) => ({
    d: SHAPES[skin], transform, fill: `var(--lane-${lane})`, stroke: 'var(--rim)', 'stroke-width': '1.8', 'stroke-linejoin': 'round',
  });
  const paths = [note(0, skin === 'arrow' ? 'rotate(-90 12 12)' : ''), note(1, skin === 'arrow' ? 'translate(25 0) rotate(180 12 12)' : 'translate(25 0)')];
  if (skin === 'image') paths.push(...[0, 25].map((x) => ({ ...paths[0], d: HILLS, transform: `translate(${x} 0)`, fill: 'var(--ground)', stroke: 'none' })));
  return svg(49, 24, paths);
}
