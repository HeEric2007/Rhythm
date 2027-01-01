import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayResult } from '../../src/types.ts';

let saved: Map<string, string>;
let full = false;

beforeEach(() => {
  saved = new Map();
  full = false;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      saved.set(key, value);
    },
  });
  vi.resetModules();
});

const loadSettings = () => import('../../src/store/settings.ts');
const loadScores = () => import('../../src/store/scores.ts');

describe('settings', () => {
  it('moves settings of the first version to the new camera and its speed', async () => {
    saved.set('rhythm.settings', JSON.stringify({ view: '3d', approachMs: 900, musicVolume: 0.3 }));
    expect((await loadSettings()).getSettings()).toMatchObject({ view: 'stage', approachMs: 750, musicVolume: 0.3 });
    vi.resetModules();
    saved.set('rhythm.settings', JSON.stringify({ view: '3d', approachMs: 820 }));
    expect((await loadSettings()).getSettings()).toMatchObject({ view: 'stage', approachMs: 820 });
  });

  it('starts with the defaults', async () => {
    const { getSettings, DEFAULT_SETTINGS } = await loadSettings();
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(getSettings()).toBe(getSettings());
  });

  it('clamps numbers and drops nonsense from storage', async () => {
    saved.set(
      'rhythm.settings',
      JSON.stringify({
        keys: ['KeyA', 'KeyA', 'KeyB', 'KeyC'],
        approachMs: 5,
        audioOffsetMs: 9999,
        visualOffsetMs: null,
        musicVolume: 3,
        hitVolume: '1',
        scroll: 'sideways',
        reducedMotion: true,
        showFps: 1,
        extra: 'x',
      }),
    );
    const { getSettings, DEFAULT_SETTINGS } = await loadSettings();
    expect(getSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      approachMs: 300,
      audioOffsetMs: 500,
      musicVolume: 1,
      reducedMotion: true,
    });
  });

  it('turns a speed into time on screen and back', async () => {
    const { approachFor, speedOf, sanitizeSettings } = await loadSettings();
    expect([approachFor(1), approachFor(2), approachFor(0.5)]).toEqual([750, 375, 1500]);
    for (let step = 8; step <= 50; step++) {
      const approachMs = approachFor(step / 20);
      expect(Math.round(speedOf(approachMs) * 20)).toBe(step);
      expect(sanitizeSettings({ approachMs }).approachMs).toBe(approachMs);
    }
  });

  it('keeps usable colours and replaces the others', async () => {
    saved.set('rhythm.settings', JSON.stringify({ colors: { lanes: ['#FF0000', 'red', 7], holds: '#00ff00', floor: '#12', judgements: 'x' } }));
    const { getSettings, updateSettings, DEFAULT_SETTINGS } = await loadSettings();
    const { lanes } = DEFAULT_SETTINGS.colors;
    expect(getSettings().colors).toEqual({ ...DEFAULT_SETTINGS.colors, lanes: ['#ff0000', lanes[1], lanes[2], lanes[3]], holds: '#00ff00' });
    updateSettings({ colors: { ...getSettings().colors, holds: null, rims: 'javascript:' } });
    expect(getSettings().colors).toMatchObject({ holds: null, rims: '#ffffff' });
  });

  it('has themes that survive saving and differ from each other', async () => {
    const { getSettings, updateSettings } = await loadSettings();
    const { THEMES, usesTheme } = await import('../../src/store/colors.ts');
    expect(usesTheme(getSettings().colors, THEMES[0].colors)).toBe(true);
    for (const { colors } of THEMES) {
      updateSettings({ colors: { ...getSettings().colors, ...colors } });
      expect(THEMES.filter((t) => usesTheme(getSettings().colors, t.colors)).map((t) => t.colors)).toEqual([colors]);
    }
  });

  it.each(['not json', 'null', '[]', '"text"'])('survives %s', async (text) => {
    saved.set('rhythm.settings', text);
    const { getSettings, DEFAULT_SETTINGS } = await loadSettings();
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('saves updates, tells listeners and ignores bad patches', async () => {
    const { getSettings, updateSettings, onSettings } = await loadSettings();
    const seen = vi.fn();
    const off = onSettings(seen);
    updateSettings({ approachMs: 700, scroll: 'up' });
    updateSettings({ approachMs: NaN, keys: ['a', 'a', 'a', 'a'] });
    expect(getSettings()).toMatchObject({ approachMs: 700, scroll: 'up', keys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] });
    expect(JSON.parse(saved.get('rhythm.settings')!)).toMatchObject({ approachMs: 700 });
    off();
    updateSettings({ showFps: true });
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe('scores', () => {
  const play = (score: number, extra: Partial<PlayResult> = {}): PlayResult => ({
    trackId: 'yt:aqz-KE-bpKQ',
    difficulty: 'hard',
    score,
    accuracy: 0.9,
    maxCombo: 10,
    counts: [10, 0, 0, 0, 0],
    errors: [1, -2, 3],
    fullCombo: true,
    grade: 'A',
    playedAt: score,
    ...extra,
  });

  it('keeps the best per track and difficulty', async () => {
    const { recordResult, bestFor } = await loadScores();
    expect(recordResult(play(100))).toEqual({ isBest: true, previous: null });
    expect(recordResult(play(50))).toMatchObject({ isBest: false, previous: { score: 100 } });
    expect(recordResult(play(100))).toMatchObject({ isBest: false });
    expect(recordResult(play(200))).toMatchObject({ isBest: true, previous: { score: 100, errors: [] } });
    expect(bestFor('yt:aqz-KE-bpKQ', 'hard')?.score).toBe(200);
    expect(bestFor('yt:aqz-KE-bpKQ', 'easy')).toBeNull();
    expect(bestFor('demo', 'hard')).toBeNull();
  });

  it('keeps runs that were made easier out of the bests', async () => {
    const { recordResult, bestFor, recentResults } = await loadScores();
    const mode = { mods: [], rate: 0.75, seed: 0, tune: null };
    expect(recordResult(play(900, { mode }))).toEqual({ isBest: false, previous: null });
    expect(bestFor('yt:aqz-KE-bpKQ', 'hard')).toBeNull();
    expect(recentResults(1)[0].mode).toEqual(mode);
  });

  it('does not store the errors, and caps the history', async () => {
    const { recordResult, recentResults } = await loadScores();
    for (let i = 1; i <= 60; i++) recordResult(play(i));
    expect(saved.get('rhythm.scores')).not.toContain('errors');
    expect(recentResults()).toHaveLength(50);
    expect(recentResults(1)[0].score).toBe(60);
  });

  it('drops damaged entries', async () => {
    saved.set('rhythm.scores', JSON.stringify({ best: { a: null, b: { score: 'x' } }, recent: 'no' }));
    const { bestFor, recentResults } = await loadScores();
    expect(bestFor('b', 'hard')).toBeNull();
    expect(recentResults()).toEqual([]);
  });

  it('still works for the session when storage is full', async () => {
    full = true;
    const { recordResult, bestFor } = await loadScores();
    recordResult(play(100));
    expect(bestFor('yt:aqz-KE-bpKQ', 'hard')?.score).toBe(100);
  });
});

// Node has no IndexedDB, which is the private mode case.
describe('library without IndexedDB', () => {
  const track = (id: string) => ({
    meta: { id, title: id, artist: '', durationMs: 1000, art: null },
    blob: new Blob(['audio'], { type: 'audio/mp4' }),
    beatmap: {
      version: 3,
      bpm: 120,
      previewAt: 5,
      energy: [0, 1],
      charts: { easy: { stars: 1 }, normal: { stars: 2 }, hard: { stars: 3 }, expert: { stars: 4 } },
    } as never,
  });

  it('keeps tracks in memory, latest first, up to the limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const { saveTrack, getTrack, listTracks, touchTrack, removeTrack, MAX_TRACKS } = await import('../../src/store/library.ts');
    for (let i = 0; i < MAX_TRACKS + 2; i++) {
      vi.setSystemTime(2000 + i);
      await saveTrack(track(`t${i}`));
    }
    expect(await getTrack('t0')).toBeNull();
    expect(await listTracks()).toHaveLength(MAX_TRACKS);
    vi.setSystemTime(9000);
    await touchTrack('t5');
    expect((await listTracks())[0]).toMatchObject({ meta: { id: 't5' }, mapVersion: 3, playedAt: 9000, stars: { hard: 3 } });
    expect(await (await getTrack('t5'))!.blob.text()).toBe('audio');
    await removeTrack('t5');
    expect(await getTrack('t5')).toBeNull();
    vi.useRealTimers();
  });
});
