import { describe, expect, it } from 'vitest';
import { C, COLORS, fillColors, floorColor, glowColor, luminance } from '../../src/game/palette.ts';
import { DEFAULT_COLORS } from '../../src/store/colors.ts';

const at = (table: Float32Array, i: number): number[] => [...table.subarray(i * 3, i * 3 + 3)].map((v) => Math.round(v * 255));

describe('palette', () => {
  it('fills every entry of the table', () => {
    const table = new Float32Array(COLORS * 3).fill(-1);
    fillColors(table, DEFAULT_COLORS);
    expect(Math.min(...table)).toBeGreaterThanOrEqual(0);
    expect(at(table, C.Lane)).toEqual([0x4d, 0x94, 0xff]);
    expect(at(table, C.Judge + 4)).toEqual([0xff, 0x6b, 0x5e]);
    expect(at(table, C.Edge)).toEqual([0xdf, 0xe9, 0xff]);
  });

  it('gives long bars the colour of their lane, or their own', () => {
    const table = new Float32Array(COLORS * 3);
    fillColors(table, { ...DEFAULT_COLORS, lanes: ['#010203', '#040506', '#070809', '#0a0b0c'] });
    for (let lane = 0; lane < 4; lane++) expect(at(table, C.Hold + lane)).toEqual(at(table, C.Lane + lane));
    fillColors(table, { ...DEFAULT_COLORS, holds: '#102030' });
    for (let lane = 0; lane < 4; lane++) expect(at(table, C.Hold + lane)).toEqual([0x10, 0x20, 0x30]);
  });

  it('lets edges glow in their own hue', () => {
    expect(glowColor('#dfe9ff')).toBe('#4d85ff');
    expect(glowColor('#ff0000')).toBe('#ff0000');
    expect(glowColor('#ffffff')).toBe('#ffffff');
    expect(glowColor('#808080')).toBe('#808080');
    expect(glowColor('#000000')).toBe('#000000');
  });

  it('dims only floors that are too bright for the text on them', () => {
    expect(floorColor(DEFAULT_COLORS.floor)).toBe(DEFAULT_COLORS.floor);
    for (const floor of ['#ffffff', '#ffff00', '#00ffcc']) expect(luminance(floorColor(floor))).toBeLessThan(0.065);
  });
});
