import { describe, expect, it } from 'vitest';
import { cleanAbout } from '../../src/online/names.ts';
import { bareWebp, cleanAccent, webpSize } from '../../src/online/portraits.ts';

const chunk = (name: string, body: number[]): number[] => [...Buffer.from(name), body.length & 255, body.length >> 8, 0, 0, ...body, ...(body.length & 1 ? [0] : [])];
const riff = (...chunks: number[][]): Uint8Array<ArrayBuffer> => {
  const all = [...Buffer.from('WEBP'), ...chunks.flat()];
  return Uint8Array.from([...Buffer.from('RIFF'), all.length & 255, all.length >> 8, 0, 0, ...all]);
};
/** The start of a lossy picture of 256 by 200. */
const LOSSY = chunk('VP8 ', [0x10, 0, 0, 0x9d, 0x01, 0x2a, 0, 1, 200, 0, 1, 2, 3]);

describe('pictures', () => {
  it('keeps the picture and nothing that came with it', () => {
    const file = riff(chunk('VP8X', Array(10).fill(0)), chunk('ICCP', [1, 2, 3]), LOSSY, chunk('EXIF', [9, 9]));
    expect(webpSize(file)).toBeNull();
    const bare = bareWebp(file)!;
    expect(bare).toEqual(riff(LOSSY));
    expect(webpSize(bare)).toEqual({ width: 256, height: 200 });
  });

  it('reads the size of lossless ones', () => {
    const bits = 255 | (99 << 14);
    expect(webpSize(riff(chunk('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >>> 24, 0, 0, 0, 0, 0])))).toEqual({ width: 256, height: 100 });
  });

  it('refuses animations, other files, and files with something behind the picture', () => {
    expect(bareWebp(riff(chunk('ANIM', [0, 0, 0, 0, 0, 0]), chunk('ANMF', Array(20).fill(0)), LOSSY))).toBeNull();
    expect(bareWebp(Uint8Array.from(Buffer.from('\x89PNG not a webp but long enough to look at')))).toBeNull();
    expect(webpSize(riff(LOSSY, chunk('EXIF', [1])))).toBeNull();
    expect(webpSize(Uint8Array.from([...riff(LOSSY), 1, 2, 3]))).toBeNull();
    expect(webpSize(new Uint8Array(0))).toBeNull();
  });
});

describe('words and colors', () => {
  it('keeps one plain line about a player', () => {
    expect(cleanAbout('  Drums\n\n first\u202e, \u0000always  ')).toBe('Drums first, always');
    expect(cleanAbout('\u{1f469}\u200d\u{1f3a4}')).toBe('\u{1f469}\u200d\u{1f3a4}');
    expect([...cleanAbout('\u{1f3b5}'.repeat(500))].length).toBe(160);
    expect(cleanAbout(7)).toBe('');
  });
  it('takes only colors', () => {
    expect(cleanAccent('#AABBCC')).toBe('#aabbcc');
    expect(cleanAccent('red;background:url(x)')).toMatch(/^#[0-9a-f]{6}$/);
  });
});
