import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { CHART_FILE, fileName, makeChartFile, parseChart, readChartFile, variantId, type SharedChart } from '../../src/store/chart-file.ts';
import { baseId, isShared } from '../../src/store/track-id.ts';
import { DIFFICULTIES, type Beatmap, type TrackMeta } from '../../src/types.ts';

const beatmap = demo as unknown as Beatmap;
const meta: TrackMeta = { id: 'yt:aqz-KE-bpKQ', title: 'Big Buck', artist: 'Bunny', durationMs: beatmap.durationMs, art: '/art/x.jpg' };
const shared: SharedChart = { meta, beatmap, tune: null };

type Loose = any;
const plain = async (s = shared): Promise<Loose> => {
  const unpacked = new Response((await makeChartFile(s)).stream().pipeThrough(new DecompressionStream('gzip')));
  return JSON.parse(await unpacked.text());
};
/** The file after someone has worked on it. */
const changed = async (work: (raw: Loose) => void): Promise<string> => {
  const raw = await plain();
  work(raw);
  return JSON.stringify(raw);
};
const gzip = async (text: string): Promise<Blob> => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();

describe('a chart file', () => {
  it('brings the same chart to the other side', async () => {
    const tune = { notes: 1, holds: 0, chords: -2 };
    const file = await makeChartFile({ ...shared, tune });
    expect(file.name).toBe('Big Buck.rhythm');
    expect(file.size).toBeLessThan(30_000);
    const back = await readChartFile(file);
    expect(back.meta).toEqual({ ...meta, art: null });
    expect(back.tune).toEqual(tune);
    for (const d of DIFFICULTIES) expect(back.beatmap.charts[d]).toEqual(beatmap.charts[d]);
    expect(back.beatmap).toMatchObject({ bpm: beatmap.bpm, beats: beatmap.beats, downbeat: beatmap.downbeat, steady: beatmap.steady, previewAt: beatmap.previewAt, durationMs: beatmap.durationMs });
  });

  it('can also be plain JSON', async () => {
    expect((await readChartFile(new Blob([JSON.stringify(await plain())]))).meta.title).toBe('Big Buck');
  });

  it('holds nothing but the chart and the song it is for', async () => {
    const raw = await plain();
    expect(Object.keys(raw)).toEqual(['rhythm', 'format', 'song', 'tune', 'map', 'charts']);
    expect(Object.keys(raw.song)).toEqual(['id', 'title', 'artist', 'durationMs']);
  });

  it('takes stars from the notes and not from the file', async () => {
    const { beatmap: map } = parseChart(await changed((r) => (r.charts.easy.stars = 99)));
    expect(map.charts.easy.stars).toBe(beatmap.charts.easy.stars);
  });
});

describe('a chart of a shared song', () => {
  it('has an id of its own that the same chart always gets', async () => {
    const id = variantId(shared);
    expect(id).toMatch(/^yt:aqz-KE-bpKQ#[0-9a-f]{8}$/);
    expect(baseId(id)).toBe(meta.id);
    expect([isShared(id), isShared(meta.id)]).toEqual([true, false]);
    // Passing it on again changes nothing.
    const back = await readChartFile(await makeChartFile({ ...shared, meta: { ...meta, id } }));
    expect(back.meta.id).toBe(meta.id);
    expect(variantId(back)).toBe(id);
    expect(variantId({ ...shared, tune: { notes: 1, holds: 0, chords: 0 } })).not.toBe(id);
    expect(variantId(parseChart(await changed((r) => r.charts.hard.pop())))).not.toBe(id);
  });
});

describe('a chart that follows the vocals', () => {
  const tune = { notes: 0, holds: 1, chords: 0, follow: 'vocals' as const };
  const vocals = { ...beatmap.charts, expert: beatmap.charts.hard };
  const sung: SharedChart = { meta, beatmap: { ...beatmap, follow: { vocals: { version: 1, charts: vocals } } }, tune };

  it('comes with its notes', async () => {
    const back = await readChartFile(await makeChartFile(sung));
    expect(back.tune).toEqual(tune);
    expect(back.beatmap.charts.expert.notes).toEqual(beatmap.charts.expert.notes);
    expect(back.beatmap.follow?.vocals?.charts?.expert.notes).toEqual(vocals.expert.notes);
    expect(variantId(back)).toBe(variantId(sung));
    expect(variantId(back)).not.toBe(variantId({ ...sung, tune: { notes: 0, holds: 1, chords: 0 } }));
  });

  it('is only sent along when it is the one that is played', async () => {
    expect(Object.keys(await plain({ ...sung, tune: null }))).not.toContain('followed');
    expect(Object.keys(await plain(sung))).toContain('followed');
  });

  it('is checked like the others', async () => {
    const raw = await plain(sung);
    raw.followed.hard[0][1] = 7;
    expect(() => parseChart(JSON.stringify(raw))).toThrow(/damaged/);
    raw.followed = { easy: [], normal: [], hard: [], expert: [] };
    expect(() => parseChart(JSON.stringify(raw))).toThrow(/damaged/);
    delete raw.followed;
    expect(parseChart(JSON.stringify(raw)).tune).toEqual({ notes: 0, holds: 1, chords: 0 });
  });

  it('leaves the ids of charts from version 1.1.0 as they were', () => {
    expect([variantId(shared), variantId({ ...shared, tune: { notes: 1, holds: 0, chords: -2 } })]).toEqual(['yt:aqz-KE-bpKQ#fc0a763e', 'yt:aqz-KE-bpKQ#81c583a3']);
  });
});

describe('a file that is not right', () => {
  const nope = /not a Rhythm chart file/;
  it('is told apart from other files', async () => {
    expect(() => parseChart('hello')).toThrow(nope);
    expect(() => parseChart('null')).toThrow(nope);
    expect(() => parseChart('[]')).toThrow(nope);
    expect(() => parseChart('{"rhythm":"settings"}')).toThrow(nope);
    await expect(readChartFile(new Blob([new Uint8Array([0xff, 0xfb, 0x90, 0])]))).rejects.toThrow(nope);
    await expect(readChartFile(new Blob([]))).rejects.toThrow(nope);
    await expect(readChartFile(new Blob([new Uint8Array(5 * 1024 * 1024)]))).rejects.toThrow(nope);
    expect(CHART_FILE.test('Song.rhythm')).toBe(true);
    expect(CHART_FILE.test('Song.rhythm.txt')).toBe(true);
    expect(CHART_FILE.test('My rhythm.mp3')).toBe(false);
  });

  it('does not unpack for ever', async () => {
    const bomb = await gzip(' '.repeat(40 * 1024 * 1024));
    expect(bomb.size).toBeLessThan(100_000);
    await expect(readChartFile(bomb)).rejects.toThrow(nope);
  });

  it('says when only half of it arrived', async () => {
    const file = await makeChartFile(shared);
    await expect(readChartFile(file.slice(0, file.size >> 1))).rejects.toThrow(/damaged: a part of it is missing/);
  });

  it('asks for an update when it is from the future', async () => {
    const text = await changed((r) => (r.format = 2));
    expect(() => parseChart(text)).toThrow(/newer version/);
  });

  const broken: [string, (r: Loose) => void][] = [
    ['no format', (r) => delete r.format],
    ['no song', (r) => delete r.song],
    ['a strange song id', (r) => (r.song.id = 'yt:../../../x')],
    ['the id of a shared chart', (r) => (r.song.id = 'demo#12345678')],
    ['a song without length', (r) => (r.song.durationMs = 0)],
    ['a song of a week', (r) => (r.song.durationMs = 6e8)],
    ['text for a number', (r) => (r.map.bpm = '120')],
    ['no tempo', (r) => (r.map.bpm = 0)],
    ['no beats', (r) => (r.map.beats = [])],
    ['beats that stand still', (r) => (r.map.beats[5] = r.map.beats[4])],
    ['a beat that is null', (r) => (r.map.beats[5] = null)],
    ['a million beats per minute', (r) => (r.map.beats = [0, 0.06, 0.12])],
    ['too many beats', (r) => (r.map.beats = Array.from({ length: 20_001 }, (_, i) => i))],
    ['half a downbeat', (r) => (r.map.downbeat = 0.5)],
    ['loudness above 1', (r) => (r.map.energy[3] = 2)],
    ['a preview after the end', (r) => (r.map.previewAt = 1e9)],
    ['no charts', (r) => delete r.charts],
    ['a missing chart', (r) => delete r.charts.hard],
    ['no notes at all', (r) => (r.charts = { easy: [], normal: [], hard: [], expert: [] })],
    ['a note that is no note', (r) => (r.charts.easy[3] = 'note')],
    ['a note before the song', (r) => (r.charts.easy[0][0] = -5)],
    ['a note after the song', (r) => (r.charts.easy.at(-1)[0] = 1e8)],
    ['a fifth lane', (r) => (r.charts.easy[3][1] = 4)],
    ['half a lane', (r) => (r.charts.easy[3][1] = 1.5)],
    ['a negative long note', (r) => (r.charts.easy[3][2] = -1)],
    ['a long note beyond the end', (r) => (r.charts.easy[3][2] = 1e8)],
    ['notes out of order', (r) => r.charts.easy.reverse()],
    ['the same note twice', (r) => r.charts.easy.splice(3, 0, r.charts.easy[3])],
    ['a note inside a long one', (r) => (r.charts.easy = [[100, 0, 500], [300, 0, 0]])],
    ['too many notes', (r) => (r.charts.easy = Array.from({ length: 20_001 }, (_, i) => [i * 3, i % 4, 0]))],
  ];
  it.each(broken)('is refused with %s', async (_, work) => {
    const text = await changed(work);
    expect(() => parseChart(text)).toThrow(/^This chart file is damaged: .+\. Ask for it again\.$/);
  });

  it('is cleaned up where that does no harm', async () => {
    const back = parseChart(await changed((r) => {
      r.song.title = ` <b>Hi</b>\n\u202ethere\u0000 ${'x'.repeat(5000)}`;
      r.song.artist = 42;
      r.song.art = 'https://example.com/spy.png';
      r.tune = { notes: 50, holds: 'x' };
      r.extra = {};
    }));
    expect(back.meta.title).toMatch(/^<b>Hi<\/b> there x+$/);
    expect(back.meta.title).toHaveLength(200);
    expect(back.meta).toMatchObject({ artist: '', art: null });
    expect(back.tune).toEqual({ notes: 2, holds: 0, chords: 0 });
  });
});

it('file names suit every system', () => {
  expect(fileName('AC/DC: "Live"?')).toBe('AC DC Live');
  expect(fileName('../..')).toBe('Song');
  expect(fileName('   ')).toBe('Song');
  expect(fileName('x'.repeat(300))).toHaveLength(80);
});
