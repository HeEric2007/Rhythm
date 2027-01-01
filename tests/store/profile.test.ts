import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStorage, result } from './fake.ts';

let saved: Map<string, string>;
beforeEach(() => void (saved = freshStorage()));
afterEach(() => vi.unstubAllGlobals());
const load = async () => ({ ...(await import('../../src/store/profile.ts')), ...(await import('../../src/store/scores.ts')), ...(await import('../../src/store/song-facts.ts')) });

const facts = (id: string, stars: number) => [id, { title: id, artist: '', art: null, stars: { easy: stars, normal: stars, hard: stars, expert: stars } }];

describe('the profile', () => {
  it('starts with a look that stays, and no name', async () => {
    const { getProfile } = await load();
    const first = getProfile();
    expect(first).toMatchObject({ name: '', about: '', bests: null });
    expect(getProfile()).toEqual(first);
  });

  it('survives damaged storage', async () => {
    saved.set('rhythm.profile', JSON.stringify({ name: 'x', about: 7, accent: 'url(x)', picture: '<b>', banner: null, bests: ['a', 'a', 3, 'b'] }));
    const { getProfile } = await load();
    expect(getProfile()).toEqual({ name: '', about: '', accent: '#ffb938', picture: 'note', banner: 'sunrise', bests: ['a', 'b'] });
  });

  it('shows the runs that are worth most, until the player chooses', async () => {
    const { bestScores, getProfile, recordResult, shownScores, updateProfile } = await load();
    saved.set('rhythm.songs', JSON.stringify(Object.fromEntries([facts('yt:a', 2), facts('yt:b', 4), facts('yt:c', 3)])));
    recordResult(result({ trackId: 'yt:a', accuracy: 0.99 }));
    recordResult(result({ trackId: 'yt:b', accuracy: 0.6 }));
    recordResult(result({ trackId: 'yt:c', accuracy: 0.95 }));
    // Nobody knows its name any more.
    recordResult(result({ trackId: 'yt:gone' }));
    recordResult(result({ trackId: 'demo', accuracy: 0.5 }));
    const all = bestScores();
    expect(all.map((s) => s.result.trackId)).toEqual(['yt:c', 'yt:a', 'yt:b', 'demo']);
    expect(all[3].song.title).toBe('First Light');
    updateProfile({ bests: ['yt:b|normal', 'yt:missing|easy', 'yt:a|normal'] });
    expect(shownScores(all, getProfile()).map((s) => s.result.trackId)).toEqual(['yt:b', 'yt:a']);
    updateProfile({ bests: [] });
    expect(shownScores(all, getProfile())).toEqual([]);
  });

  it('a new best remembers what its song is called', async () => {
    const { rememberSong, songFacts } = await load();
    const charts = Object.fromEntries(['easy', 'normal', 'hard', 'expert'].map((d, i) => [d, { stars: i + 1 }]));
    rememberSong({ id: 'yt:x', title: 'Song', artist: 'Band', art: 'https://elsewhere/x.jpg', durationMs: 1 }, { charts } as never);
    expect(songFacts().get('yt:x')).toEqual({ title: 'Song', artist: 'Band', art: null, stars: { easy: 1, normal: 2, hard: 3, expert: 4 } });
  });
});
