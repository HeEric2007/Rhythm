import { starRating } from '../analysis/stars.ts';
import { followed } from '../analysis/tune.ts';
import { sanitizeTune } from '../game/mode.ts';
import { DIFFICULTIES, LANES } from '../types.ts';
import type { Beatmap, Chart, ChartTune, DifficultyId, Lane, Note, TrackMeta } from '../types.ts';
import { baseId } from './track-id.ts';

/**
 * Chart files (`.rhythm`) hold the beatmap of a song and which song it is, but never its audio.
 * JSON, packed with gzip where the browser can. They come from strangers, so every value is checked on the way in.
 */
const FORMAT = 1;
export const CHART_FILE = /\.rhythm\b|\.json$/i;

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_UNPACKED = 16 * 1024 * 1024;
const MIN_LENGTH_MS = 1000;
const MAX_LENGTH_MS = 3 * 60 * 60 * 1000;
const MAX_NOTES = 20_000;
const MAX_BEATS = 20_000;
const MAX_TEXT = 200;
/** Notes of one lane closer than this can't be hit one by one. */
const MIN_LANE_GAP_MS = 20;
const MIN_BEAT_MS = 50;
/** Audio decoders disagree about where a file ends. */
const SLACK_MS = 2000;
const SONG_ID = /^(demo|yt:[\w-]{11}|file:[0-9a-f]{16})$/;

export interface SharedChart {
  /** Of the song, not of this chart of it. Without artwork. */
  meta: TrackMeta;
  beatmap: Beatmap;
  /** What the sender had changed. */
  tune: ChartTune | null;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

const notesOf = ({ notes }: Chart): number[][] => notes.map(({ t, lane, d }) => [round2(t), lane, round2(d)]);
const allNotes = (charts: Beatmap['charts']) => DIFFICULTIES.map((d) => notesOf(charts[d]));
const byDifficulty = (charts: Beatmap['charts']) => Object.fromEntries(DIFFICULTIES.map((d) => [d, notesOf(charts[d])]));

function pack({ meta, beatmap: map, tune }: SharedChart): string {
  const extra = tune?.follow && followed(map, tune);
  return JSON.stringify({
    rhythm: 'chart',
    format: FORMAT,
    song: { id: baseId(meta.id), title: meta.title, artist: meta.artist, durationMs: round2(map.durationMs) },
    tune,
    map: { bpm: map.bpm, beats: map.beats.map(round2), downbeat: map.downbeat, steady: map.steady, energy: map.energy.map((e) => Math.round(e * 1000) / 1000), previewAt: map.previewAt },
    charts: byDifficulty(map.charts),
    // Older versions of the game do not look for these, and play the normal charts.
    ...(extra && { followed: byDifficulty(extra) }),
  });
}

/** Tells this chart and the changes to it apart from every other chart of the same song. */
export function variantId({ meta, beatmap, tune }: SharedChart): string {
  const extra = tune?.follow && followed(beatmap, tune);
  const text = JSON.stringify([allNotes(beatmap.charts), tune && [tune.notes, tune.holds, tune.chords, ...(extra ? [tune.follow, allNotes(extra)] : [])]]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${baseId(meta.id)}#${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/** A name that every system accepts for a file. */
export const fileName = (name: string): string =>
  name.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').slice(0, 80).replace(/[. ]+$/, '') || 'Song';

export async function makeChartFile(shared: SharedChart): Promise<File> {
  const text = pack(shared);
  let blob = new Blob([text]);
  // Whatever can't be opened again should not be sent.
  try {
    if (blob.size > MAX_UNPACKED) throw new Error('too big');
    parseChart(text);
  } catch {
    throw new Error('This chart is too long to share.');
  }
  if (globalThis.CompressionStream) blob = await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return new File([blob], `${fileName(shared.meta.title)}.rhythm`, { type: 'application/octet-stream' });
}

const NOT_ONE = 'That is not a Rhythm chart file. They end in .rhythm.';
const broken = (why: string): Error => new Error(`This chart file is damaged: ${why}. Ask for it again.`);

export async function readChartFile(file: Blob): Promise<SharedChart> {
  if (file.size > MAX_BYTES) throw new Error(NOT_ONE);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error("That file can't be read. Try choosing it again.");
  }
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await unpack(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(NOT_ONE);
  }
  return parseChart(text);
}

/** Stops at the limit: a tiny file can unpack to gigabytes. */
async function unpack(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (!globalThis.DecompressionStream) throw new Error('This browser is too old to open chart files. Update it and try again.');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const part = await reader.read().catch(() => {
      throw broken('a part of it is missing');
    });
    if (part.done) break;
    parts.push(part.value);
    size += part.value.byteLength;
    if (size <= MAX_UNPACKED) continue;
    void reader.cancel().catch(() => {});
    throw new Error(NOT_ONE);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

type Raw = Record<string, unknown>;
const object = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const isNumber = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;

/** One line, without the characters that hide or turn around what stands next to them. */
const line = (v: unknown): string =>
  typeof v === 'string'
    ? [...v.slice(0, 4 * MAX_TEXT).replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()].slice(0, MAX_TEXT).join('')
    : '';

/** Throws an Error with a message for the player. */
export function parseChart(text: string): SharedChart {
  let raw: Raw;
  try {
    raw = object(JSON.parse(text));
  } catch {
    throw new Error(NOT_ONE);
  }
  if (raw.rhythm !== 'chart') throw new Error(NOT_ONE);
  if (!isNumber(raw.format, 1, Infinity)) throw broken('it does not say how it was made');
  if (raw.format > FORMAT) throw new Error('This chart file comes from a newer version of Rhythm. Update the game to open it.');

  const song = object(raw.song);
  if (typeof song.id !== 'string' || !SONG_ID.test(song.id)) throw broken('it does not say which song it is for');
  const { durationMs } = song;
  if (!isNumber(durationMs, MIN_LENGTH_MS, MAX_LENGTH_MS)) throw broken('the length of the song makes no sense');

  const map = object(raw.map);
  const { bpm, beats, downbeat, energy, previewAt } = map;
  if (!isNumber(bpm, 20, 1000)) throw broken('the tempo makes no sense');
  if (!Array.isArray(beats) || beats.length < 2 || beats.length > MAX_BEATS) throw broken('its beats are missing');
  beats.forEach((t: unknown, i) => {
    if (!isNumber(t, -SLACK_MS, durationMs + SLACK_MS) || (i > 0 && t < beats[i - 1] + MIN_BEAT_MS)) throw broken('its beats are out of order');
  });
  if (!isNumber(downbeat, 0, 3) || !Number.isInteger(downbeat) || downbeat >= beats.length) throw broken('its bars are missing');
  if (!Array.isArray(energy) || energy.length < 2 || energy.length > 1000 || !energy.every((e) => isNumber(e, 0, 1))) throw broken('the loudness of the song is missing');
  if (!isNumber(previewAt, 0, durationMs)) throw broken('the preview is outside of the song');

  const charts = parseCharts(object(raw.charts), durationMs + SLACK_MS);

  const beatmap: Beatmap = { version: 0, bpm, beats: [...(beats as number[])], downbeat, steady: map.steady === true, energy: [...(energy as number[])], previewAt, durationMs, charts };
  let tune = sanitizeTune(raw.tune);
  if (tune?.follow) {
    if (raw.followed) beatmap.follow = { [tune.follow]: { version: 0, charts: parseCharts(object(raw.followed), durationMs + SLACK_MS) } };
    else tune = sanitizeTune({ ...tune, follow: null });
  }

  return {
    meta: { id: song.id, title: line(song.title) || 'Untitled', artist: line(song.artist), durationMs, art: null },
    beatmap,
    tune,
  };
}

function parseCharts(all: Raw, end: number): Beatmap['charts'] {
  const charts = {} as Beatmap['charts'];
  let floor = 0;
  for (const difficulty of DIFFICULTIES) {
    const notes = parseNotes(all[difficulty], end);
    const seconds = notes.length ? (notes[notes.length - 1].t - notes[0].t) / 1000 : 0;
    // As the generator does it: a harder chart never gets fewer stars.
    const stars = Math.max(round2(starRating(notes)), round2(floor + 0.1));
    charts[difficulty] = { difficulty, notes, stars, nps: round2(notes.length / Math.max(1, seconds)) } satisfies Chart & { difficulty: DifficultyId };
    floor = stars;
  }
  if (!charts.expert.notes.length) throw broken('it has no notes');
  return charts;
}

function parseNotes(raw: unknown, end: number): Note[] {
  if (!Array.isArray(raw)) throw broken('one of its four charts is missing');
  if (raw.length > MAX_NOTES) throw broken('it has too many notes');
  const free = new Array<number>(LANES).fill(-Infinity);
  let before: Note | null = null;
  return raw.map((n: unknown) => {
    const [t, lane, d] = Array.isArray(n) ? (n as unknown[]) : [];
    if (!isNumber(t, 0, end) || !isNumber(lane, 0, LANES - 1) || !Number.isInteger(lane) || !isNumber(d, 0, end - t)) throw broken('it has notes that are not in the song');
    if (before && (t < before.t || (t === before.t && lane <= before.lane))) throw broken('its notes are out of order');
    if (t < free[lane]) throw broken('some of its notes lie on top of each other');
    free[lane] = t + d + MIN_LANE_GAP_MS;
    return (before = { t, lane: lane as Lane, d });
  });
}
