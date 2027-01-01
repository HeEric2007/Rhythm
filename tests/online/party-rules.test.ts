import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_PLAYERS, START_MS, type PartyState, type RunReport } from '../../src/online/party-protocol.ts';
import { cleanCode, CODE_LETTERS, finish, HOST_MS, join, leave, lose, newParty, nextDue, pickSong, playersNow, quit, ranked, readMessage, report, SEAT_MS, seatOf, setMode, settleTime, start, undecided } from '../../src/online/party-rules.ts';
import type { PlayMode } from '../../src/types.ts';

const PLAIN: PlayMode = { mods: [], rate: 1, seed: 0, tune: null };
const result = (score: number, more: Partial<RunReport> = {}): RunReport => ({ score, accuracy: 0.9, maxCombo: 50, out: false, ...more });
let party: PartyState;
const come = (...ids: string[]): boolean[] => ids.map((id) => join(party, { id, name: id, site: false, difficulty: 'normal' }));
const states = (state: 'ready' | 'choosing' | 'sitting', ...ids: string[]): void => ids.forEach((id) => void report(party, id, { t: 'seat', songNo: party.songNo, state }));

beforeEach(() => void (party = newParty('K7M4Q')));

describe('a code', () => {
  it('may be typed in any way, or come with its link', () => {
    for (const raw of ['K7M4Q', ' k7m 4q\n', 'K7M-4Q', 'https://heeric2007.github.io/Rhythm/#party=k7m4q']) expect(cleanCode(raw)).toBe('K7M4Q');
    for (const raw of ['', 'K7M4', 'K7M4QQ', 'K7M4O', 'K7M4🎵', '#party=']) expect(cleanCode(raw)).toBeNull();
    expect(CODE_LETTERS).not.toMatch(/[01258BILOSUVZAE]/);
  });
});

describe('who is in and who is host', () => {
  it('takes eight, and everyone back who was here', () => {
    come('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
    expect(party.seats).toHaveLength(MAX_PLAYERS);
    expect(come('i')).toEqual([false]);
    lose(party, 'c', 1000);
    expect(come('c')).toEqual([true]);
    expect(seatOf(party, 'c')!.lostAt).toBe(0);
  });

  it('hands over to the next one who is there', () => {
    come('a', 'b', 'c');
    lose(party, 'b', 1000);
    leave(party, 'a', 1000);
    expect(party.host).toBe('c');
  });

  it('waits a little for a lost host and longer for a lost seat', () => {
    come('a', 'b');
    lose(party, 'a', 1000);
    expect(nextDue(party, 1000)).toBe(1000 + HOST_MS);
    settleTime(party, 1000 + HOST_MS - 1);
    expect(party.host).toBe('a');
    settleTime(party, 1000 + HOST_MS);
    expect(party.host).toBe('b');
    expect(nextDue(party, 1000 + HOST_MS)).toBe(1000 + SEAT_MS);
    settleTime(party, 1000 + SEAT_MS);
    expect(party.seats.map((s) => s.id)).toEqual(['b']);
    expect(nextDue(party, 1000 + SEAT_MS)).toBeNull();
  });

  it('is empty when the last one has gone', () => {
    come('a', 'b');
    lose(party, 'a', 0 + 1);
    lose(party, 'b', 5);
    settleTime(party, SEAT_MS + 5);
    expect(party.seats).toEqual([]);
    expect(party.host).toBe('');
  });
});

describe('getting ready', () => {
  beforeEach(() => {
    come('a', 'b', 'c');
    pickSong(party, { kind: 'demo' });
  });

  it('ignores news about the song before', () => {
    expect(report(party, 'b', { t: 'seat', songNo: 0, state: 'ready' })).toBe(false);
    expect(seatOf(party, 'b')!.state).toBe('waiting');
  });

  it('starts when everyone has said yes or no, and the host says yes by starting', () => {
    states('choosing', 'a', 'b', 'c');
    expect(undecided(party).map((s) => s.id)).toEqual(['b', 'c']);
    expect(start(party, false, 0, 1)).toBe(false);
    states('ready', 'b');
    states('sitting', 'c');
    expect(playersNow(party).map((s) => s.id)).toEqual(['a', 'b']);
    expect(start(party, false, 1000, 1)).toBe(true);
    expect(party.round).toMatchObject({ no: 1, startAt: 1000 + START_MS, over: false });
    expect(pickSong(party, { kind: 'demo' })).toBe(false);
    expect(setMode(party, PLAIN)).toBe(false);
  });

  it('can leave out who is not ready, but needs somebody', () => {
    expect(start(party, true, 0, 1)).toBe(false);
    states('choosing', 'a', 'b');
    expect(start(party, true, 0, 1)).toBe(true);
    expect(party.round!.runs.map((r) => r.id)).toEqual(['a']);
  });

  it('asks again when the rules change, and shuffles the same way for everyone', () => {
    states('ready', 'b', 'c');
    setMode(party, { mods: ['random'], rate: 1.2, seed: 99, tune: { notes: 2, holds: 0, chords: 0 } });
    expect(seatOf(party, 'b')!.state).toBe('choosing');
    expect(party.mode).toEqual({ mods: ['random'], rate: 1.2, seed: 0, tune: null });
    states('choosing', 'a');
    start(party, true, 0, 12345);
    expect(party.round!.mode.seed).toBe(12345);
  });
});

describe('a round', () => {
  beforeEach(() => {
    come('a', 'b', 'c');
    pickSong(party, { kind: 'demo' });
    states('choosing', 'a');
    states('ready', 'b', 'c');
    start(party, false, 0, 1);
  });
  const later = START_MS + 60_000;

  it('is over when everyone is through, and counts the win', () => {
    expect(finish(party, 'a', 1, result(500), 100)).toBe(false); // before the music
    expect(finish(party, 'a', 2, result(500), later)).toBe(false);
    expect(finish(party, 'a', 1, result(500_000), later)).toBe(true);
    expect(finish(party, 'a', 1, result(900_000), later)).toBe(false);
    finish(party, 'b', 1, result(700_000, { out: true }), later);
    expect(party.round!.over).toBe(false);
    quit(party, 'c', later);
    expect(party.round).toMatchObject({ over: true, winners: ['b'] });
    expect(party.wins).toEqual({ b: 1 });
    expect(ranked(party.round!.runs).map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });

  it('does not wait for ever for somebody who is gone, but takes their result later', () => {
    finish(party, 'a', 1, result(500), later);
    finish(party, 'b', 1, result(400), later);
    lose(party, 'c', later);
    settleTime(party, later + HOST_MS - 1);
    expect(party.round!.over).toBe(false);
    settleTime(party, later + HOST_MS);
    expect(party.round).toMatchObject({ over: true, winners: ['a'] });
    expect(finish(party, 'c', 1, result(900), later + HOST_MS + 1)).toBe(true);
    expect(party.wins).toEqual({ a: 1 });
  });

  it('can end in a draw', () => {
    for (const id of ['a', 'b', 'c']) finish(party, id, 1, result(1_000_000), later);
    expect(party.round!.winners).toEqual(['a', 'b', 'c']);
  });
});

describe('a message', () => {
  const read = (m: unknown): unknown => readMessage(JSON.stringify(m));

  it('keeps only what it should have, in range', () => {
    expect(read({ t: 'done', no: 3, extra: 'x', result: { score: 9e9, accuracy: -1, maxCombo: 'many', out: 1 } })).toEqual({ t: 'done', no: 3, result: { score: 1_000_000, accuracy: 0, maxCombo: 0, out: false } });
    expect(read({ t: 'seat', songNo: 1, state: 'loading', ratio: 7, problem: '<b>hi</b>' })).toEqual({ t: 'seat', songNo: 1, state: 'loading', ratio: 1, problem: undefined });
    expect(read({ t: 'mode', mode: { mods: ['mirror', 'cheat'], rate: 99 } })).toEqual({ t: 'mode', mode: { mods: ['mirror'], rate: 1.5, seed: 0, tune: null } });
    expect(read({ t: 'song', song: { kind: 'youtube', id: 'aqz-KE-bpKQ', title: 'rude words' } })).toEqual({ t: 'song', song: { kind: 'youtube', id: 'aqz-KE-bpKQ' } });
  });

  it('is refused when it makes no sense', () => {
    for (const m of [null, 7, [], {}, { t: 'chat', text: 'hi' }, { t: 'seat', state: 'flying' }, { t: 'song', song: { kind: 'file' } }, { t: 'song', song: { kind: 'youtube', id: '../../x' } }, { t: 'react', no: 6 }, { t: 'react', no: 0.5 }, { t: 'difficulty', difficulty: 'toString' }]) {
      expect(read(m)).toBeNull();
    }
    expect(readMessage('{')).toBeNull();
  });
});
