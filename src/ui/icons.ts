import type { BackgroundId, EffectId, SkinId } from '../types.ts';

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

const RING = 'M24 9a8 8 0 0 1 0 16a8 8 0 0 1 0-16z';
const line = (d: string, lane: number, width = '2') => ({ d, fill: 'none', stroke: `var(--lane-${lane})`, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const PETAL = 'M0 5C-4 2-4-2.500-1-5L0-3.800L1-5C4-2.500 4 2 0 5z';
const petalAt = (transform: string) => ({ d: PETAL, transform, fill: '#f8a8c4' });
const MARKS: Record<EffectId, readonly (Record<string, string> & { d: string })[]> = {
  sparks: [line('M24 4.500v.010M15 6.500v.010M33 6.500v.010M9.500 12v.010M38.500 12v.010M19 1.500v.010M30 2v.010M11 19v.010M37 20v.010', 1, '3'), line(RING, 0)],
  ripples: [line('M24 2.500a14.500 14.500 0 0 1 0 29a14.500 14.500 0 0 1 0-29z', 0, '1'), line('M24 5.500a11.500 11.500 0 0 1 0 23a11.500 11.500 0 0 1 0-23z', 1, '1.5'), line(RING, 0)],
  fireworks: [line('M24 6V1M18.500 7.200L16 2M29.500 7.200L32 2M14 11L8.500 7.500M34 11l5.500-3.500M12.500 17H6M35.500 17H42', 1), line(RING, 0)],
  none: [line(RING, 0)],
  petals: [line(RING, 0), petalAt('translate(12 8) rotate(-35)'), petalAt('translate(35 7) rotate(40) scale(1.1)'), petalAt('translate(24 9) rotate(100) scale(.9)'), petalAt('translate(40 20) rotate(-20) scale(.8)'), petalAt('translate(8 22) rotate(60) scale(.8)')],
  lightning: [line('M23 9l2.500-3.500l-3-1L25 1M31.500 13l4-.500l-.500-4l5-2.500M16.500 13l-3.500-1.500l-.500-3.500L8 7M30 23l3 1.500l.500 3.500l4 1.500M18 23l-3 1.500V28l-4.500 1', 1, '1.7'), line(RING, 0)],
};

export const effectIcon = (id: EffectId): SVGSVGElement => svg(48, 32, MARKS[id]);

const sky = (fill: string) => ({ d: 'M0 0h64v36H0z', fill });
const SCENES: Record<BackgroundId, readonly (Record<string, string> & { d: string })[]> = {
  concert: [
    sky('#1d2a55'),
    { d: 'M20 4h24v13H20z', fill: '#7a4ba0' },
    { d: 'M20 12h24v5H20z', fill: '#e5793f' },
    { d: 'M6 0h5L20 24h-8zM58 0h-5L44 24h8z', fill: '#8fb4ff', opacity: '0.35' },
    { d: 'M0 36V27q4-4 8 0q4-4 8 0q4-4 8 0q4-4 8 0q4-4 8 0q4-4 8 0q4-4 8 0q4-4 8 0v9z', fill: '#05070f' },
    { d: 'M9 26l3-6M25 27l-2-6M41 26l3-6M55 27l-2-6', stroke: '#ffb938', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
  ],
  space: [
    sky('#0a1030'),
    { d: 'M0 30Q32 18 64 30V36H0z', fill: '#16306e' },
    { d: 'M0 30Q32 18 64 30', fill: 'none', stroke: '#9cc4ff', 'stroke-width': '1.2' },
    { d: 'M16 5a6 6 0 0 1 0 12a6 6 0 0 1 0-12z', fill: '#d9a76a' },
    { d: 'M6 13.500Q17 14.500 26 8', fill: 'none', stroke: '#f0dcc0', 'stroke-width': '1.4' },
    { d: 'M36 6h1v1h-1zM48 11h1.500v1.500H48zM56 4h1v1h-1zM40 15h1v1h-1zM30 3h1v1h-1z', fill: '#fff' },
  ],
  city: [
    sky('#45205f'),
    { d: 'M32 4a13 13 0 0 1 0 26a13 13 0 0 1 0-26z', fill: '#ff8a4c' },
    { d: 'M18 14h28v1.400H18zM18 18h28v2H18z', fill: '#45205f' },
    { d: 'M0 9h8v5h6v5h7v6h22v-6h7v-8h6v-3h8v17H0z', fill: '#0d1024' },
    { d: 'M2 12h1.500v1.500H2zM5 16h1.500v1.500H5zM10 17h1.500v1.500H10zM53 14h1.500v1.500H53zM59 11h1.500v1.500H59zM59 17h1.500v1.500H59z', fill: '#ffd27d' },
    { d: 'M0 25h64v11H0z', fill: '#2a1550' },
    { d: 'M0 25.500h64M0 29h64M32 25L32 36M26 25L14 36M38 25L50 36', fill: 'none', stroke: '#d68cff', 'stroke-width': '0.9' },
  ],
  plain: [sky('var(--floor)'), { d: 'M0 0h30Q20 20 0 24z', fill: 'var(--lane-0)', opacity: '0.18' }, { d: 'M64 0H34Q44 20 64 24z', fill: 'var(--lane-1)', opacity: '0.14' }],
  image: [
    sky('#33405f'),
    { d: 'M48 6a4 4 0 0 1 0 8a4 4 0 0 1 0-8z', fill: '#ffd27d' },
    { d: 'M0 30L16 14l11 11l8-7l29 18H0z', fill: '#8a96b3' },
  ],
};

export const backgroundIcon = (id: BackgroundId): SVGSVGElement => svg(64, 36, SCENES[id]);

/** A cup, for the ranking. Takes the color of the text around it. */
export const cupIcon = (): SVGSVGElement =>
  svg(24, 24, [{ d: 'M7 4h10v5a5 5 0 0 1-10 0zM7 5.5H3.5V7A3.5 3.5 0 0 0 7.3 10.5M17 5.5h3.5V7a3.5 3.5 0 0 1-3.8 3.5M12 14v4M8 20h8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]);
