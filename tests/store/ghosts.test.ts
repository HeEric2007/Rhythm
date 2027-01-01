import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { chartHash } from '../../src/game/identity.ts';
import { PLAIN } from '../../src/game/mode.ts';
import { getFile, putFile } from '../../src/store/files.ts';
import { loadGhost, saveGhost } from '../../src/store/ghosts.ts';
import { Shelf } from '../../src/store/shelf.ts';
import type { Beatmap } from '../../src/types.ts';

// Without IndexedDB everything stays in memory, which is all these tests need.
const beatmap = demo as unknown as Beatmap;
const units = beatmap.charts.easy.notes.reduce((n, { d }) => n + (d > 0 ? 2 : 1), 0);
const line = (step: number) => Uint32Array.from({ length: units + 1 }, (_, i) => i * step);

describe('Shelf', () => {
  it('keeps the latest and forgets the oldest', async () => {
    const shelf = new Shelf('few', 3);
    await Promise.all(['a', 'b', 'c'].map((k) => shelf.put(k, k)));
    await shelf.put('a', 'a again');
    await shelf.put('d', 'd');
    expect(await Promise.all(['a', 'b', 'c', 'd'].map((k) => shelf.get(k)))).toEqual(['a again', null, 'c', 'd']);
    await shelf.remove('c');
    expect(await shelf.get('c')).toBeNull();
    expect(await getFile('few')).toEqual(['a', 'd']);
  });

  it('starts over when its list is damaged', async () => {
    await putFile('broken', { nonsense: true });
    const shelf = new Shelf('broken', 2);
    await shelf.put('a', 1);
    expect(await shelf.get('a')).toBe(1);
  });
});

describe('chartHash', () => {
  it('notices every change', () => {
    const { notes } = beatmap.charts.easy;
    const same = chartHash(notes);
    expect(chartHash(notes.map((n) => ({ ...n })))).toBe(same);
    const change = (i: number, patch: object): number => chartHash(notes.map((n, k) => (k === i ? { ...n, ...patch } : n)));
    const others = [change(3, { t: notes[3].t + 0.1 }), change(3, { lane: (notes[3].lane + 1) % 4 }), change(3, { d: 250 }), chartHash(notes.slice(1)), chartHash([])];
    expect(new Set([same, ...others]).size).toBe(6);
  });
});

describe('ghosts', () => {
  it('come back for the same chart, also mirrored or faster', async () => {
    expect(await loadGhost('demo', 'easy', beatmap)).toBeNull();
    await saveGhost('demo', 'easy', beatmap, line(5));
    expect(await loadGhost('demo', 'easy', beatmap)).toEqual(line(5));
    expect(await loadGhost('demo', 'easy', beatmap, { ...PLAIN, mods: ['mirror', 'random'], rate: 1.2 })).toEqual(line(5));
    expect(await loadGhost('demo', 'hard', beatmap)).toBeNull();
  });

  it('stay away when the notes are others', async () => {
    await saveGhost('x', 'easy', beatmap, line(5));
    expect(await loadGhost('x', 'easy', beatmap, { ...PLAIN, mods: ['nolongs'] })).toBeNull();
    expect(await loadGhost('x', 'easy', beatmap, { ...PLAIN, tune: { notes: 1, holds: 0, chords: 0 } })).toBeNull();
    expect(await loadGhost('x', 'easy', { ...beatmap, version: 99 })).toBeNull();
    const easy = { ...beatmap.charts.easy, notes: beatmap.charts.easy.notes.map((n, i) => (i ? n : { ...n, t: n.t + 5 })) };
    expect(await loadGhost('x', 'easy', { ...beatmap, charts: { ...beatmap.charts, easy } })).toBeNull();
  });

  it('are refused when damaged', async () => {
    const key = `ghosts:y|easy|v${beatmap.version}`;
    for (const bad of [7, {}, { hash: chartHash(beatmap.charts.easy.notes), scores: [0, 1] }, { hash: chartHash(beatmap.charts.easy.notes), scores: new Uint32Array(4) }]) {
      await putFile(key, bad);
      expect(await loadGhost('y', 'easy', beatmap)).toBeNull();
    }
  });
});
