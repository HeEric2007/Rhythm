import { getFile, putFile } from './files.ts';

/** Pictures the player has chosen, scaled down to what the stage needs. */
export type PictureSlot = 'skin' | 'background';

const SLOTS = {
  // Notes show transparent parts in the color of their lane.
  skin: { key: 'look:skin', width: 256, height: 256, type: 'image/png' },
  // Keeps its own shape: a tall photo suits a phone.
  background: { key: 'look:background', width: 1600, height: 1600, type: 'image/jpeg' },
} as const;
const MAX_FILE = 30e6;
const MAX_STORED = 6e6;
const MAX_PIXELS = 1e8;

const cache = new Map<PictureSlot, Promise<HTMLCanvasElement | null>>();

/** The stored picture, or null. Decoded once. */
export function ownPicture(slot: PictureSlot): Promise<HTMLCanvasElement | null> {
  let picture = cache.get(slot);
  if (!picture) cache.set(slot, (picture = read(slot)));
  return picture;
}

async function read(slot: PictureSlot): Promise<HTMLCanvasElement | null> {
  const bytes = await getFile(SLOTS[slot].key);
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > MAX_STORED) return null;
  return fit(slot, new Blob([bytes], { type: SLOTS[slot].type })).catch(() => null);
}

/** Rejects with a message for the player. */
export async function importPicture(slot: PictureSlot, file: File): Promise<void> {
  if (file.size > MAX_FILE) throw new Error('That picture is too big. Choose one under 30 MB.');
  let canvas: HTMLCanvasElement;
  let blob: Blob | null;
  try {
    canvas = await fit(slot, file);
    blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, SLOTS[slot].type, 0.86));
  } catch {
    blob = null;
  }
  if (!blob) throw new Error("This browser can't read that picture. Try a PNG or a JPEG.");
  cache.set(slot, Promise.resolve(canvas!));
  await putFile(SLOTS[slot].key, await blob.arrayBuffer());
}

/** Notes are cut from the middle of a picture, a background is kept whole. An <img> also turns photos the right way up. */
async function fit(slot: PictureSlot, blob: Blob): Promise<HTMLCanvasElement> {
  const { width, height } = SLOTS[slot];
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h || w * h > MAX_PIXELS) throw new Error('Unusable size');
    const canvas = document.createElement('canvas');
    const whole = slot === 'background';
    const scale = whole ? Math.min(1, width / w, height / h) : Math.max(width / w, height / h);
    canvas.width = whole ? Math.max(1, Math.round(w * scale)) : width;
    canvas.height = whole ? Math.max(1, Math.round(h * scale)) : height;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
