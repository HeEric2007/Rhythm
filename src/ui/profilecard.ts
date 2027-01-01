import type { ArtSource } from '../game/scenery.ts';
import type { BestScore } from '../store/profile.ts';
import { loadArt } from './cover.ts';
import { number, percent } from './dom.ts';
import { DIFFICULTY_NAME, type PlayerLook } from './player.ts';
import { drawBanner, drawPicture, isBannerId, isPictureId, type Picture } from './portraits.ts';
import { AMBER, cover, EDGE, fitted, font, H, ICE, MUTED, TEXT, W } from './scorecard.ts';

/** How many of the best scores fit next to each other. */
const SCORES = 3;
const FACE = { x: EDGE + 104, y: 318, r: 104 };

async function load(picture: Picture, instead: () => HTMLCanvasElement): Promise<ArtSource> {
  const src = await picture;
  if (!src) return instead();
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img, instead);
}

/** A profile as a picture for chats and posts. */
export async function drawProfileCard(canvas: HTMLCanvasElement, me: Omit<PlayerLook, 'share'> & { scores: BestScore[] }): Promise<void> {
  const scores = me.scores.slice(0, SCORES);
  const [banner, face, ...covers] = await Promise.all([
    typeof me.banner === 'string' && isBannerId(me.banner) ? drawBanner(me.banner, me.accent, W) : load(me.banner, () => drawBanner('sunrise', me.accent, W)),
    typeof me.picture === 'string' && isPictureId(me.picture) ? drawPicture(me.picture, me.accent, 2 * FACE.r) : load(me.picture, () => drawPicture('note', me.accent, 2 * FACE.r)),
    ...scores.map(({ song, result }) => loadArt({ id: result.trackId, title: song.title, artist: song.artist, art: song.art, durationMs: 0 }, [])),
    ...[font(40), font(40, 900, true)].map((f) => document.fonts.load(f).catch(() => null)),
  ]) as ArtSource[];

  const g = canvas.getContext('2d')!;
  const write = (text: string, x: number, y: number, f: string, color: string, width = Infinity): number => {
    g.font = f;
    g.fillStyle = color;
    const shown = fitted(g, text, width);
    g.fillText(shown, x, y);
    return g.measureText(shown).width;
  };
  const clipped = (path: () => void, draw: () => void): void => {
    g.save();
    g.beginPath();
    path();
    g.clip();
    draw();
    g.restore();
  };

  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#0d1220';
  g.fillRect(0, 0, W, H);
  cover(g, banner, 0, 0, W, 400);
  const shade = g.createLinearGradient(0, 90, 0, 400);
  shade.addColorStop(0, 'rgb(13 18 32 / 0)');
  shade.addColorStop(0.65, 'rgb(13 18 32 / 0.78)');
  shade.addColorStop(1, 'rgb(13 18 32)');
  g.fillStyle = shade;
  g.fillRect(0, 90, W, 311);

  // The picture as a note: a white rim, and a ring of light in the color of the player.
  for (const [r, color] of [[FACE.r + 15, '#0d1220'], [FACE.r + 11, me.accent], [FACE.r + 5, '#0d1220'], [FACE.r + 3, '#fff']] as const) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(FACE.x, FACE.y, r, 0, 2 * Math.PI);
    g.fill();
  }
  clipped(() => g.arc(FACE.x, FACE.y, FACE.r - 2, 0, 2 * Math.PI), () => cover(g, face, FACE.x - FACE.r, FACE.y - FACE.r, 2 * FACE.r, 2 * FACE.r));

  const left = FACE.x + FACE.r + 44;
  const room = W - EDGE - left;
  const mark = font(30, 800, true);
  g.font = mark;
  g.save();
  g.shadowColor = 'rgb(0 0 0 / 0.6)';
  g.shadowBlur = 16;
  write('Rhythm', W - EDGE - g.measureText('Rhythm').width, 76, mark, TEXT);
  write(me.name, left, me.about ? 318 : 340, font(64, 850, true), TEXT, room);
  g.restore();
  if (me.about) write(me.about, left, 358, font(25, 500), MUTED, room);
  write(`Level ${me.level}`, left, me.about ? 400 : 388, font(27, 700), AMBER);

  const gap = 20;
  const wide = (W - 2 * EDGE - (SCORES - 1) * gap) / SCORES;
  scores.forEach(({ song, result, stars }, i) => {
    const x = EDGE + i * (wide + gap);
    const y = 462;
    clipped(() => g.roundRect(x, y, wide, 118, 10), () => {
      g.fillStyle = '#131a2b';
      g.fillRect(x, y, wide, 118);
      cover(g, covers[i], x, y, 118, 118);
      g.fillStyle = 'rgb(13 18 32 / 0.5)';
      g.fillRect(x, y, 118, 118);
    });
    g.save();
    g.textAlign = 'center';
    g.letterSpacing = '-3px';
    write(result.grade, x + 58, y + 80, font(58, 900, true), result.grade[0] === 'S' ? AMBER : ICE);
    g.restore();
    const text = x + 134;
    const width = wide - 134 - 12;
    write(song.title, text, y + 36, font(22, 750), TEXT, width);
    write(`${DIFFICULTY_NAME[result.difficulty]} ★${stars.toFixed(1)}`, text, y + 64, font(18, 550), MUTED, width);
    const score = write(number(result.score), text, y + 98, font(24, 750), TEXT, width);
    write(percent(result.accuracy), text + score + 12, y + 98, font(18, 550), MUTED, width - score - 12);
  });
}
