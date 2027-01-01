/** What a profile can look like. Used by the game and its server, so nothing here may need a browser. */

/** Pictures and banners that are drawn from their name, so nobody needs one of their own and nothing has to be sent. */
export const PICTURE_IDS = ['note', 'cool', 'cat', 'ghost', 'robot', 'star', 'sun', 'moon'] as const;
export type PictureId = (typeof PICTURE_IDS)[number];
export const BANNER_IDS = ['sunrise', 'highway', 'waves', 'city', 'space', 'beat'] as const;
export type BannerId = (typeof BANNER_IDS)[number];

export const isDrawn = (picture: string): boolean => [...PICTURE_IDS, ...BANNER_IDS].some((id) => id === picture);

export const ACCENTS = ['#ffb938', '#ff7a59', '#ff6fae', '#c77dff', '#6f8bff', '#38bdf8', '#2fd69a', '#b8d94a'] as const;

export const cleanAccent = (raw: unknown): string => (typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : ACCENTS[0]);

/** Sizes of a player's own pictures. */
export const SLOTS = {
  picture: { width: 256, height: 256, maxBytes: 40_000 },
  banner: { width: 1200, height: 400, maxBytes: 120_000 },
} as const;
export type Slot = keyof typeof SLOTS;

const NAME_AT = 12;
const fourCC = (bytes: Uint8Array, at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));

/**
 * Only the picture itself out of a WebP file: color profiles, metadata and whatever else a browser or a stranger
 * puts around it is left out. Null when it is not a still picture without transparency.
 */
export function bareWebp(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (bytes.length < 30 || fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WEBP') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = NAME_AT; at + 8 <= bytes.length; ) {
    const name = fourCC(bytes, at);
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size & 1);
    if (name === 'ANIM' || name === 'ANMF' || end > bytes.length) return null;
    if (name === 'VP8 ' || name === 'VP8L') {
      const out = new Uint8Array(NAME_AT + end - at);
      out.set(bytes.subarray(0, NAME_AT));
      out.set(bytes.subarray(at, end), NAME_AT);
      new DataView(out.buffer).setUint32(4, out.length - 8, true);
      return out;
    }
    at = end;
  }
  return null;
}

/** Size of the picture in a bare WebP file, or null when it is anything else. */
export function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30 || fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WEBP') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(16, true);
  // The one chunk has to fill the whole file.
  if (view.getUint32(4, true) !== bytes.length - 8 || NAME_AT + 8 + size + (size & 1) !== bytes.length) return null;
  const name = fourCC(bytes, NAME_AT);
  // A key frame, its start code, and two times 14 bits.
  if (name === 'VP8 ' && !(bytes[20] & 1) && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (name === 'VP8L' && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}
