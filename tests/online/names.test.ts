import { describe, expect, it } from 'vitest';
import { cleanName, hasSlur } from '../../src/online/names.ts';

it('keeps names people really have', () => {
  for (const name of ['Mika', 'DJ Øre', '小林 7', 'a_b-c.d']) expect(cleanName(name)).toBe(name);
  expect(cleanName('  two   words ')).toBe('two words');
});

it('leaves nothing that could break a line or pretend to be empty', () => {
  expect(cleanName('a\u202Eb\u200B\nc')).toBe('abc');
  expect(cleanName('z\u0301\u0302\u0303\u0304\u0305\u0306')!.normalize('NFD').length).toBeLessThan(7);
  for (const name of ['', 'a', '\u200B\u200B\u200B', '...', 'x'.repeat(21), 7, null]) expect(cleanName(name)).toBeNull();
});

describe('slurs', () => {
  const back = (word: string): string => [...word].reverse().join('');
  it('are found, also dressed up', () => {
    for (const name of [back('toggaf'), `xX ${back('toggaF')} Xx`, back('r3gg1n'), back('r e g g i n'), `the ${back('gaf')}`]) expect(hasSlur(name), name).toBe(true);
  });
  it('leave innocent names alone', () => {
    for (const name of ['Mika', 'Nigel', 'Niger', 'Raccoon', 'Spicy', 'Pakistan', 'Nazia', 'Retardant', 'Scunthorpe', 'Gaga', 'Fagus', 'Chinka', 'Player 1337', '花子', 'Dick van Dyke']) expect(hasSlur(name), name).toBe(false);
  });
});
