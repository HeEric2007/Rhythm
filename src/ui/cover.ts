import type { ArtSource } from '../game/scenery.ts';
import { baseId } from '../store/track-id.ts';
import type { TrackMeta } from '../types.ts';

const W = 960;
const H = 540;

/** A sunrise whose rays are the loudness of the song, so every song without artwork gets its own. */
export function drawCover(id: string, energy: readonly number[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  let hash = 0;
  for (const ch of baseId(id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = baseId(id) === 'demo' ? 0 : hash % 360;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, `hsl(${228 + hue} 72% 17%)`);
  sky.addColorStop(0.55, `hsl(${258 + hue} 52% 38%)`);
  sky.addColorStop(0.8, `hsl(${382 + hue} 84% 62%)`);
  sky.addColorStop(1, `hsl(${398 + hue} 95% 68%)`);
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  const x = W / 2;
  const y = H * 0.82;
  const rays = 72;
  g.lineCap = 'round';
  for (let i = 0; i <= rays; i++) {
    const loud = energy[Math.floor((i / rays) * (energy.length - 1))] ?? 0.5;
    const a = Math.PI + (Math.PI * i) / rays;
    const from = 150;
    const to = from + 24 + 250 * loud;
    g.strokeStyle = `hsl(${402 + hue} 100% ${68 + 18 * loud}% / ${0.35 + 0.6 * loud})`;
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from);
    g.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to);
    g.stroke();
  }
  g.fillStyle = `hsl(${406 + hue} 100% 84%)`;
  g.beginPath();
  g.arc(x, y, 122, 0, 2 * Math.PI);
  g.fill();
  g.fillStyle = `hsl(${232 + hue} 66% 12%)`;
  g.fillRect(0, y, W, H - y);
  g.fillStyle = `hsl(${402 + hue} 100% 74% / 0.55)`;
  for (let i = 0; i < 6; i++) g.fillRect(x - 118 + i * 17, y + 12 + i * 14, 236 - i * 34, 5);
  return canvas;
}

/** The song's artwork, or a drawn cover if there is none or it can't be loaded. */
export function loadArt(meta: TrackMeta, energy: readonly number[]): Promise<ArtSource> {
  if (!meta.art) return Promise.resolve(drawCover(meta.id, energy));
  const img = new Image();
  img.src = meta.art;
  return img.decode().then(() => img, () => drawCover(meta.id, energy));
}
