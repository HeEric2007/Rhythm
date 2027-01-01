import { BANNER_IDS, PICTURE_IDS, type BannerId, type PictureId } from '../online/portraits.ts';
import { h } from './dom.ts';

type Pen = CanvasRenderingContext2D;

export const PICTURE_NAME: Record<PictureId, string> = { note: 'Note', cool: 'Cool note', cat: 'Cat', ghost: 'Ghost', robot: 'Robot', star: 'Star', sun: 'Sunrise', moon: 'Moon' };
export const BANNER_NAME: Record<BannerId, string> = { sunrise: 'Sunrise', highway: 'Highway', waves: 'Waves', city: 'City', space: 'Space', beat: 'Beat' };

const DARK = '#0d1220';
const TURN = 2 * Math.PI;

/** Hue and saturation of '#rrggbb', in degrees and percent. */
function toneOf(hex: string): { hue: number; sat: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  const hue = span === 0 ? 0 : max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return { hue: hue * 60, sat: max === 0 ? 0 : (span / max) * 100 };
}

/** Shades of one color. `night` moves the hue towards a deep blue, 0 to 1, as shadows and skies do. Grays stay gray. */
type Tones = (lightness: number, night?: number, alpha?: number) => string;
const NIGHT = 250;
const tones = (accent: string): Tones => {
  const { hue, sat } = toneOf(accent);
  const way = ((NIGHT - hue + 540) % 360) - 180;
  return (lightness, night = 0, alpha = 1) => `hsl(${Math.round(hue + way * night)} ${Math.round(Math.min(92, sat * 1.05))}% ${lightness}% / ${alpha})`;
};

const fill = (g: Pen, style: string | CanvasGradient, path: () => void): void => {
  g.fillStyle = style;
  g.beginPath();
  path();
  g.fill();
};
const dot = (g: Pen, style: string, x: number, y: number, r: number): void => fill(g, style, () => g.arc(x, y, r, 0, TURN));
const curve = (g: Pen, style: string, width: number, path: () => void): void => {
  g.strokeStyle = style;
  g.lineWidth = width;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  path();
  g.stroke();
};

function down(g: Pen, height: number, ...stops: string[]): CanvasGradient {
  const gradient = g.createLinearGradient(0, 0, 0, height);
  stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
  return gradient;
}

/* ---------- Pictures: notes with a face, drawn on 100 by 100 ---------- */

/** The body of a note: lit from above, with the white rim of the ones on the stage. */
function body(g: Pen, c: Tones, path: () => void): void {
  g.save();
  g.shadowColor = 'rgb(0 0 0 / 0.35)';
  g.shadowBlur = 10 * g.getTransform().a;
  g.shadowOffsetY = 3 * g.getTransform().a;
  fill(g, down(g, 100, c(76), c(60), c(46, 0.1)), path);
  g.restore();
  curve(g, '#fff', 4, path);
}
const circle = (g: Pen, r = 31, y = 54): (() => void) => () => g.arc(50, y, r, 0, TURN);

function eyes(g: Pen, y = 51, gap = 11): void {
  for (const x of [50 - gap, 50 + gap]) {
    fill(g, DARK, () => g.ellipse(x, y, 4.2, 5.8, 0, 0, TURN));
    dot(g, '#fff', x + 1.5, y - 2.3, 1.6);
  }
}
const smile = (g: Pen, y = 61, w = 7): void => curve(g, DARK, 2.8, () => g.arc(50, y - w * 0.55, w, 0.18 * Math.PI, 0.82 * Math.PI));
function cheeks(g: Pen, y = 61): void {
  dot(g, 'rgb(255 255 255 / 0.28)', 31, y, 4);
  dot(g, 'rgb(255 255 255 / 0.28)', 69, y, 4);
}
/** A quarter note, as light as the lights behind the stage. */
function quaver(g: Pen, style: string, x: number, y: number, size: number): void {
  fill(g, style, () => g.ellipse(x, y, size, size * 0.75, -0.35, 0, TURN));
  curve(g, style, size * 0.38, () => {
    g.moveTo(x + size * 0.82, y - size * 0.2);
    g.lineTo(x + size * 0.82, y - size * 2.7);
    g.quadraticCurveTo(x + size * 1.1, y - size * 1.9, x + size * 1.9, y - size * 1.6);
  });
}

const PICTURES: Record<PictureId, (g: Pen, c: Tones) => void> = {
  note(g, c) {
    quaver(g, c(62, 0, 0.55), 15, 30, 5);
    quaver(g, c(62, 0, 0.4), 78, 24, 4);
    body(g, c, circle(g));
    eyes(g);
    smile(g);
    cheeks(g);
  },
  cool(g, c) {
    body(g, c, circle(g));
    // One pair of glasses, pushed down a little on one side.
    g.save();
    g.translate(50, 49);
    g.rotate(-0.07);
    fill(g, DARK, () => {
      g.roundRect(-25, -7, 22, 14, [3, 3, 8, 8]);
      g.roundRect(3, -7, 22, 14, [3, 3, 8, 8]);
      g.rect(-5, -6, 10, 3.4);
    });
    curve(g, 'rgb(255 255 255 / 0.55)', 2, () => {
      g.moveTo(-20, 2);
      g.lineTo(-14, -4);
      g.moveTo(8, 2);
      g.lineTo(14, -4);
    });
    g.restore();
    curve(g, DARK, 2.8, () => {
      g.moveTo(44, 67);
      g.quadraticCurveTo(53, 70, 59, 63);
    });
  },
  cat(g, c) {
    const head = (): void => {
      g.moveTo(24, 24);
      g.lineTo(41, 27);
      g.quadraticCurveTo(50, 25, 59, 27);
      g.lineTo(76, 24);
      g.quadraticCurveTo(81, 38, 81, 54);
      g.bezierCurveTo(81, 76, 66, 85, 50, 85);
      g.bezierCurveTo(34, 85, 19, 76, 19, 54);
      g.quadraticCurveTo(19, 38, 24, 24);
      g.closePath();
    };
    body(g, c, head);
    for (const side of [-1, 1]) {
      fill(g, c(86, 0, 0.85), () => {
        g.moveTo(50 + side * 22, 30);
        g.lineTo(50 + side * 12.5, 32);
        g.lineTo(50 + side * 24.5, 41);
      });
      fill(g, DARK, () => g.ellipse(50 + side * 13, 53, 3.6, 6.4, 0, 0, TURN));
      dot(g, '#fff', 50 + side * 13 + 1.2, 50, 1.5);
      curve(g, 'rgb(255 255 255 / 0.85)', 1.8, () => {
        g.moveTo(50 + side * 20, 64);
        g.lineTo(50 + side * 36, 61);
        g.moveTo(50 + side * 20, 69);
        g.lineTo(50 + side * 35, 72);
      });
    }
    fill(g, DARK, () => g.ellipse(50, 62, 2.8, 2, 0, 0, TURN));
    curve(g, DARK, 2.2, () => {
      g.moveTo(42, 66.5);
      g.quadraticCurveTo(46.5, 71, 50, 65.5);
      g.quadraticCurveTo(53.5, 71, 58, 66.5);
    });
  },
  ghost(g, c) {
    body(g, c, () => {
      g.moveTo(22, 83);
      g.lineTo(22, 50);
      g.bezierCurveTo(22, 12, 78, 12, 78, 50);
      g.lineTo(78, 83);
      g.quadraticCurveTo(71, 89, 64, 82);
      g.quadraticCurveTo(57, 75, 50, 82);
      g.quadraticCurveTo(43, 89, 36, 82);
      g.quadraticCurveTo(29, 75, 22, 83);
      g.closePath();
    });
    eyes(g, 47, 10);
    fill(g, DARK, () => g.ellipse(50, 60, 4, 5, 0, 0, TURN));
    cheeks(g, 57);
  },
  robot(g, c) {
    curve(g, '#fff', 3.4, () => {
      g.moveTo(50, 28);
      g.lineTo(50, 16);
    });
    dot(g, c(70, 0.4), 50, 14, 5);
    fill(g, '#fff', () => {
      g.roundRect(11, 46, 9, 20, 4);
      g.roundRect(80, 46, 9, 20, 4);
    });
    body(g, c, () => g.roundRect(20, 28, 60, 54, 13));
    fill(g, DARK, () => g.roundRect(27, 38, 46, 34, 8));
    // The mouth is the song.
    dot(g, c(74), 39, 50, 4.6);
    dot(g, c(74), 61, 50, 4.6);
    [3, 6, 9, 5, 8, 4].forEach((height, i) => fill(g, c(74, 0.3), () => g.roundRect(35.5 + i * 5, 66 - height / 2 - 2, 3, height, 1)));
  },
  star(g, c) {
    body(g, c, () => {
      for (let i = 0; i < 10; i++) {
        const a = (i * TURN) / 10 - Math.PI / 2;
        const r = i % 2 ? 22 : 39;
        g.lineTo(50 + r * Math.cos(a), 54 + r * Math.sin(a));
      }
      g.closePath();
    });
    eyes(g, 52, 8.5);
    smile(g, 62, 5.5);
  },
  sun(g, c) {
    g.fillStyle = down(g, 100, c(16, 0.3), c(32, 0.15), c(64));
    g.fillRect(0, 0, 100, 100);
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI + (Math.PI * i) / 14;
      const long = 34 + 11 * Math.abs(Math.sin(i * 1.9));
      curve(g, c(84, 0, 0.75), 2.4, () => {
        g.moveTo(50 + 27 * Math.cos(a), 72 + 27 * Math.sin(a));
        g.lineTo(50 + long * Math.cos(a), 72 + long * Math.sin(a));
      });
    }
    dot(g, c(88), 50, 72, 21);
    g.fillStyle = c(12, 0.3);
    g.fillRect(0, 72, 100, 28);
    for (let i = 0; i < 4; i++) fill(g, c(84, 0, 0.6), () => g.roundRect(31 + i * 5, 76 + i * 5, 38 - i * 10, 1.8, 0.9));
  },
  moon(g, c) {
    for (const [x, y, r] of [[18, 22, 1.5], [80, 30, 1.9], [70, 14, 1.2], [13, 66, 1.3], [88, 62, 1.3], [30, 11, 1]]) dot(g, 'rgb(255 255 255 / 0.85)', x, y, r);
    body(g, c, circle(g));
    for (const [x, y, r] of [[36, 36, 5], [66, 42, 3.5], [60, 76, 4.5]]) dot(g, c(40, 0.05, 0.35), x, y, r);
    // Asleep.
    for (const x of [39, 61]) curve(g, DARK, 2.8, () => g.arc(x, 51, 5, 0.1 * Math.PI, 0.9 * Math.PI));
    fill(g, DARK, () => g.ellipse(50, 64, 2.6, 3.2, 0, 0, TURN));
    g.fillStyle = '#fff';
    g.font = '800 13px "Archivo Variable", system-ui, sans-serif';
    g.fillText('z', 76, 27);
    g.font = '800 9px "Archivo Variable", system-ui, sans-serif';
    g.fillText('z', 86, 18);
  },
};

function canvasOf(width: number, height: number): [HTMLCanvasElement, Pen] {
  const canvas = h('canvas', { width, height, 'aria-hidden': 'true' });
  return [canvas, canvas.getContext('2d')!];
}

/** `size` in device pixels. */
export function drawPicture(id: PictureId, accent: string, size: number): HTMLCanvasElement {
  const [canvas, g] = canvasOf(size, size);
  const c = tones(accent);
  g.scale(size / 100, size / 100);
  const back = g.createRadialGradient(50, 40, 6, 50, 50, 72);
  back.addColorStop(0, c(34, 0.06));
  back.addColorStop(1, c(12, 0.26));
  g.fillStyle = back;
  g.fillRect(0, 0, 100, 100);
  PICTURES[id](g, c);
  return canvas;
}

/* ---------- Banners: drawn on 1200 by 400 ---------- */

/** The same numbers every time, so a banner never changes. */
const wobble = (i: number, salt = 1): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const glow = (g: Pen, color: string, clear: string, x: number, y: number, r: number): void => {
  const light = g.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, clear);
  g.fillStyle = light;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
};

const BANNERS: Record<BannerId, (g: Pen, c: Tones) => void> = {
  sunrise(g, c) {
    g.fillStyle = down(g, 330, c(13, 0.4), c(30, 0.25), c(52, 0.06), c(72));
    g.fillRect(0, 0, 1200, 400);
    for (let i = 0; i <= 90; i++) {
      const a = Math.PI + (Math.PI * i) / 90;
      const to = 150 + 60 * wobble(i) + 190 * Math.abs(Math.sin(i * 0.23)) * wobble(i, 2);
      curve(g, c(82, 0, 0.5), 5, () => {
        g.moveTo(780 + 126 * Math.cos(a), 318 + 126 * Math.sin(a));
        g.lineTo(780 + to * Math.cos(a), 318 + to * Math.sin(a));
      });
    }
    dot(g, c(90, 0.06), 780, 318, 104);
    for (const [height, light, salt] of [[70, 24, 3], [34, 15, 5]]) {
      fill(g, c(light, 0.3), () => {
        g.moveTo(0, 400);
        for (let x = 0; x <= 1200; x += 20) g.lineTo(x, 340 - height * (0.5 + 0.5 * Math.sin(x / (90 + salt * 22) + salt)) + 20);
        g.lineTo(1200, 400);
      });
    }
    g.fillStyle = c(8, 0.34);
    g.fillRect(0, 380, 1200, 20);
  },
  highway(g, c) {
    g.fillStyle = down(g, 400, c(9, 0.3), c(20), c(12));
    g.fillRect(0, 0, 1200, 400);
    glow(g, c(62, 0, 0.55), c(62, 0, 0), 720, 40, 420);
    const at = (lane: number, depth: number): [number, number] => {
      const k = 1 / (1 + depth * 3.2);
      return [720 + (lane - 2) * 250 * k, 60 + 380 * k];
    };
    fill(g, 'rgb(9 13 24 / 0.72)', () => {
      for (const [lane, depth] of [[0, 9], [4, 9], [4, 0], [0, 0]]) g.lineTo(...at(lane, depth));
    });
    for (let lane = 0; lane <= 4; lane++) {
      curve(g, lane % 4 ? 'rgb(223 233 255 / 0.2)' : c(78), lane % 4 ? 2 : 5, () => {
        g.moveTo(...at(lane, 9));
        g.lineTo(...at(lane, 0));
      });
    }
    for (const [lane, depth] of [[1, 3.2], [3, 2.3], [0, 1.7], [2, 1.15], [1, 0.72], [3, 0.42], [0, 0.24]]) {
      const [x, y] = at(lane + 0.5, depth);
      const r = 96 / (1 + depth * 3.2);
      dot(g, lane === 1 || lane === 2 ? c(64) : c(58, 1), x, y, r);
      curve(g, '#fff', r * 0.14, () => g.arc(x, y, r, 0, TURN));
    }
    for (let i = 0; i < 26; i++) dot(g, c(76, 0, 0.15 + 0.4 * wobble(i, 4)), 1200 * wobble(i, 7), 300 * wobble(i, 8), 2 + 4 * wobble(i, 9));
  },
  waves(g, c) {
    g.fillStyle = down(g, 400, c(14, 0.3), c(24, 0.15));
    g.fillRect(0, 0, 1200, 400);
    glow(g, c(60, 0, 0.5), c(60, 0, 0), 860, 120, 460);
    for (let k = 0; k < 7; k++) {
      const wave = (x: number): number => 150 + k * 36 + Math.sin(x / (150 + k * 14) + k * 0.9) * (62 - k * 5) * Math.sin(x / 480 + k * 0.35);
      fill(g, c(66 - k * 7, k * 0.09, 0.36), () => {
        g.moveTo(0, 400);
        for (let x = 0; x <= 1200; x += 12) g.lineTo(x, wave(x));
        g.lineTo(1200, 400);
      });
      curve(g, c(82, 0, 0.5 - k * 0.05), 2.5, () => {
        for (let x = 0; x <= 1200; x += 12) g.lineTo(x, wave(x));
      });
    }
  },
  city(g, c) {
    g.fillStyle = down(g, 360, c(10, 0.5), c(28, 0.35), c(58));
    g.fillRect(0, 0, 1200, 400);
    dot(g, c(80), 840, 230, 130);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = c(46, 0.16, 0.9);
      g.fillRect(700, 216 + i * 22, 280, 3 + i * 2.5);
    }
    for (const [light, base, salt, width] of [[20, 150, 2, 74], [10, 92, 6, 60]]) {
      for (let i = 0; i * width < 1200; i++) {
        const top = 400 - base - 120 * wobble(i, salt) * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.7 + salt)));
        g.fillStyle = c(light, 0.45);
        g.fillRect(i * width, top, width - 5, 400 - top);
        if (light > 10) continue;
        for (let y = top + 12; y < 388; y += 17) for (let x = 0; x < 4; x++) {
          if (wobble(i * 31 + x * 7 + Math.round(y), 9) < 0.56) continue;
          g.fillStyle = c(82, 0, 0.85);
          g.fillRect(i * width + 9 + x * 11, y, 5, 8);
        }
      }
    }
  },
  space(g, c) {
    g.fillStyle = down(g, 400, c(6, 0.4), c(14, 0.25));
    g.fillRect(0, 0, 1200, 400);
    glow(g, c(44, 0.5, 0.5), c(44, 0.5, 0), 380, 90, 380);
    glow(g, c(50, 0.3, 0.4), c(50, 0.3, 0), 960, 260, 420);
    for (let i = 0; i < 150; i++) dot(g, `rgb(255 255 255 / ${0.25 + 0.7 * wobble(i, 3)})`, 1200 * wobble(i), 400 * wobble(i, 2), 0.7 + 1.9 * wobble(i, 5) ** 3);
    // A planet whose ring is a track of notes.
    const disc = g.createLinearGradient(760, 90, 930, 320);
    disc.addColorStop(0, c(78));
    disc.addColorStop(1, c(24, 0.24));
    const ring = (from: number, to: number): void => {
      for (const [k, alpha] of [[1, 0.9], [1.14, 0.45]]) curve(g, c(86, 0, alpha), 5, () => g.ellipse(850, 205, 196 * k, 46 * k, -0.28, from, to));
    };
    ring(Math.PI, TURN);
    fill(g, disc, () => g.arc(850, 205, 108, 0, TURN));
    ring(0, Math.PI);
    for (const a of [0.5, 1.2, 2.1]) {
      const [x, y] = [196 * Math.cos(a), 46 * Math.sin(a)];
      const [px, py] = [850 + x * Math.cos(-0.28) - y * Math.sin(-0.28), 205 + x * Math.sin(-0.28) + y * Math.cos(-0.28)];
      dot(g, c(66), px, py, 12);
      curve(g, '#fff', 3, () => g.arc(px, py, 12, 0, TURN));
    }
  },
  beat(g, c) {
    g.fillStyle = down(g, 400, c(10, 0.24), c(18, 0.06));
    g.fillRect(0, 0, 1200, 400);
    glow(g, c(56, 0, 0.45), c(56, 0, 0), 620, 330, 620);
    for (let i = 0; i < 60; i++) {
      const swell = Math.exp(-(((i - 36) / 17) ** 2));
      const height = 18 + 250 * swell * (0.45 + 0.55 * wobble(i, 3)) + 46 * wobble(i, 6);
      fill(g, down(g, 400, c(86), c(66), c(46, 0.16)), () => g.roundRect(i * 20 + 4, 300 - height, 12, height, 4));
      fill(g, c(60, 0.06, 0.16), () => g.roundRect(i * 20 + 4, 306, 12, height * 0.4, 4));
    }
  },
};

/** `width` in device pixels; a third of it high. */
export function drawBanner(id: BannerId, accent: string, width: number): HTMLCanvasElement {
  const [canvas, g] = canvasOf(width, Math.round(width / 3));
  g.scale(width / 1200, width / 1200);
  BANNERS[id](g, tones(accent));
  return canvas;
}

export const isPictureId = (v: string): v is PictureId => (PICTURE_IDS as readonly string[]).includes(v);
export const isBannerId = (v: string): v is BannerId => (BANNER_IDS as readonly string[]).includes(v);

const scale = (): number => Math.min(3, Math.max(1, devicePixelRatio));

/** The name of a drawn one, or the address of a picture of the player's own, which may have to be read first. */
export type Picture = string | Promise<string | null>;

export interface Face {
  picture: Picture;
  accent: string;
}

/** An <img> that turns into `instead` when there is nothing to show. */
function photo(address: Exclude<Picture, PictureId>, size: [width: number, height: number], instead: () => HTMLElement): HTMLElement {
  const fail = (): void => img.replaceWith(instead());
  const img: HTMLImageElement = h('img', { alt: '', width: size[0], height: size[1], decoding: 'async', draggable: 'false', onError: fail });
  void Promise.resolve(address).then((src) => (src ? (img.src = src) : fail()));
  return img;
}

/** The picture of a player as a round note, `size` CSS pixels wide. Decoration: the name stands next to it. */
export function portrait({ picture, accent }: Face, size: number): HTMLElement {
  const drawn = (id: PictureId): HTMLCanvasElement => drawPicture(id, accent, Math.round(size * scale()));
  const shown = typeof picture === 'string' && isPictureId(picture) ? drawn(picture) : photo(picture, [size, size], () => drawn('note'));
  return h('span', { class: 'portrait', 'aria-hidden': 'true', style: { '--size': `${size / 16}rem`, '--accent': accent } }, shown);
}

/** Like `portrait`, for the wide picture behind the name. */
export const bannerPicture = (banner: Picture, accent: string, width = 1200): HTMLElement =>
  typeof banner === 'string' && isBannerId(banner) ? drawBanner(banner, accent, width) : photo(banner, [1200, 400], () => drawBanner('sunrise', accent, width));
