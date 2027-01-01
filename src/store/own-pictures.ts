import { bareWebp, SLOTS, type Slot } from '../online/portraits.ts';
import type { Picture } from '../ui/portraits.ts';
import { getFile, putFile } from './files.ts';
import type { Profile } from './profile.ts';

/** The player's own profile picture and banner, drawn anew and made small, so nothing hidden in the file is left. */
const KEY: Record<Slot, string> = { picture: 'profile:picture', banner: 'profile:banner' };
const MAX_FILE = 30e6;
const MAX_PIXELS = 1e8;
/** Safari can't write WebP, and its PNGs are bigger. */
const MAX_STORED = 2e6;

const urls = new Map<Slot, Promise<string | null>>();

export async function ownPictureBytes(slot: Slot): Promise<Uint8Array<ArrayBuffer> | null> {
  const bytes = await getFile(KEY[slot]);
  return bytes instanceof ArrayBuffer && bytes.byteLength > 0 && bytes.byteLength <= MAX_STORED ? new Uint8Array(bytes) : null;
}

/** Address of the stored picture, or null. It stays valid until the page is left. */
export function ownPicture(slot: Slot): Promise<string | null> {
  let url = urls.get(slot);
  if (!url) urls.set(slot, (url = ownPictureBytes(slot).then((bytes) => bytes && URL.createObjectURL(new Blob([bytes])))));
  return url;
}

/** What a profile shows in a slot, whether it is drawn or the player's own. */
export const pictureOf = (profile: Pick<Profile, Slot>, slot: Slot): Picture => (profile[slot] === 'own' ? ownPicture(slot) : profile[slot]);

export async function keepPicture(slot: Slot, bytes: ArrayBuffer): Promise<void> {
  urls.delete(slot);
  await putFile(KEY[slot], bytes);
}

/** Rejects with a message for the player. An <img> also turns photos the right way up. */
export async function openPicture(file: File): Promise<HTMLImageElement> {
  if (file.size > MAX_FILE) throw new Error('That picture is too big. Choose one under 30 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > MAX_PIXELS) throw new Error('Unusable size');
    return img;
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This browser can't read that picture. Try a PNG or a JPEG.");
  }
}

/** As sharp as fits into the space for it. */
export async function packPicture(slot: Slot, canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const { maxBytes } = SLOTS[slot];
  let from = canvas;
  for (;;) {
    for (const quality of [0.9, 0.8, 0.68, 0.55, 0.4]) {
      const blob = await new Promise<Blob | null>((done) => from.toBlob(done, 'image/webp', quality));
      if (!blob) throw new Error("This browser can't make the picture.");
      if (blob.size <= maxBytes || (blob.type !== 'image/webp' && blob.size <= MAX_STORED)) {
        const bytes = await blob.arrayBuffer();
        return bareWebp(new Uint8Array(bytes))?.buffer ?? bytes;
      }
    }
    const smaller = document.createElement('canvas');
    smaller.width = Math.round(from.width * 0.75);
    smaller.height = Math.round(from.height * 0.75);
    const g = smaller.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(from, 0, 0, smaller.width, smaller.height);
    from = smaller;
  }
}
