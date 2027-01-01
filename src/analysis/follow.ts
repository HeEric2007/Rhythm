import type { Beatmap, Follow, FollowedCharts } from '../types.ts';
import { buildCharts } from './chart.ts';
import { AS_MADE, type Style } from './rhythm.ts';
import { drumHits } from './drums.ts';
import { ANALYSIS_RATE, detectOnsets, extractFeatures, frameAt, type Features, type Onset } from './onsets.ts';
import type { BeatGrid } from './tempo.ts';
import { clamp, hashAudio } from './util.ts';
import { followVoice, onlySung, syllables, type Sung } from './voice.ts';

/** Charts of an older version are made again. */
export const FOLLOW_VERSION = 1;

/** What has to be found per second of the song, or there is nothing to follow. */
const ENOUGH: Record<Follow, number> = { vocals: 0.3, drums: 0.6 };
/** Singers hold far more notes than the whole band does, and like to come in between the beats, even in easy songs. */
const STYLE: Record<Follow, Style> = { vocals: { held: 2.2, between: 0.85 }, drums: AS_MADE };
/** Beats without a note, from where on the rest of the music fills in, and the room it leaves around the part. */
const LONG_GAP = 8, ROOM = 2;
/** Of the music in a gap, the clear sounds on the beat, and only the strongest between two beats. */
const ON_BEAT = 0.3, OFF_BEAT = 0.85;

/**
 * Four charts for one part of the music, through the same mapper as the normal ones. Both channels are at
 * ANALYSIS_RATE. The beats are those of the song's own beatmap, so that all of its charts share one grid.
 */
export function followCharts(
  left: Float32Array, right: Float32Array, map: Pick<Beatmap, 'beats' | 'downbeat' | 'steady' | 'bpm'>, follow: Follow, onProgress?: (ratio: number) => void,
): FollowedCharts {
  const nothing: FollowedCharts = { version: FOLLOW_VERSION, charts: null };
  const duration = left.length / ANALYSIS_RATE;
  const mono = left.map((v, i) => (v + right[i]) / 2);
  const line = followVoice(left, right, (r) => onProgress?.(r * (follow === 'vocals' ? 0.7 : 0.35)));
  const sung = onlySung(line, syllables(line));
  const features = extractFeatures(mono);
  const part = follow === 'vocals'
    ? sung.map((s) => asOnset(s, features))
    : drumHits(mono, sung.map((s) => s.time), (r) => onProgress?.(0.4 + r * 0.45));
  onProgress?.(0.85);
  if (part.length < Math.max(8, ENOUGH[follow] * duration)) return nothing;

  const grid: BeatGrid = { bpm: map.bpm, beats: Float64Array.from(map.beats, (t) => t / 1000), downbeat: map.downbeat, steady: map.steady };
  const onsets = [...part, ...fillGaps(part, detectOnsets(mono, features), grid, duration)].sort((a, b) => a.time - b.time);
  onProgress?.(0.95);
  const charts = buildCharts(features, onsets, grid, duration, hashAudio(mono), STYLE[follow]);
  return charts.expert.notes.length ? { version: FOLLOW_VERSION, charts } : nothing;
}

/** The mapper takes its chords from the drums, so a syllable carries what the band does at that moment. */
function asOnset({ time, strength, midi, length }: Sung, f: Features): Onset {
  const frame = clamp(Math.round(frameAt(time)), 2, f.frames - 3);
  const near = (env: Float32Array) => Math.max(env[frame - 2], env[frame - 1], env[frame], env[frame + 1], env[frame + 2]);
  return { time, strength, heard: 1, raw: strength, low: near(f.low), mid: near(f.mid), high: near(f.high), pitch: midi, tonal: 1, sustain: length };
}

/**
 * A long rest of the singer is not a rest for the hands, but it should feel like one: there the chart keeps the
 * pulse of the music and little else. Short rests stay empty.
 */
export function fillGaps(part: Onset[], all: Onset[], { beats }: BeatGrid, duration: number): Onset[] {
  const out: Onset[] = [];
  let b = 0, next = 0;
  for (const o of all) {
    while (b + 2 < beats.length && beats[b + 1] <= o.time) b++;
    while (next < part.length && part[next].time <= o.time) next++;
    const beat = beats[b + 1] - beats[b];
    const before = part[next - 1], after = part[next];
    const from = before ? before.time + before.sustain : 0, to = after ? after.time : duration;
    if (to - (before?.time ?? 0) < LONG_GAP * beat) continue;
    if ((before && o.time < from + ROOM * beat) || (after && o.time > to - ROOM * beat)) continue;
    const u = ((o.time - beats[b]) / beat) * 2, near = Math.round(u);
    if ((Math.abs(u - near) * beat) / 2 > 0.04) continue;
    if (o.strength >= (near % 2 === 0 ? ON_BEAT : OFF_BEAT)) out.push(o);
  }
  return out;
}
