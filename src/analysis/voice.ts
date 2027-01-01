import { RealFFT, hann } from './fft.ts';
import { ANALYSIS_RATE } from './onsets.ts';
import { clamp, percentile } from './util.ts';

/**
 * Finds a singer without having learnt what one sounds like. Three things are known about a lead voice: it is
 * mixed to the middle, it is a single line with harmonics up to a few kHz, and its syllables change the pitch,
 * the loudness or the vowel. So the middle is taken out of the stereo picture, one line of pitch is followed
 * through it, and the strength of its harmonics alone says where syllables begin.
 */
const HOP = 128;
const RATE = ANALYSIS_RATE / HOP;
/** The pitch needs a long window, the syllables a short one. */
const PITCH_WINDOW = 2048, VOICE_WINDOW = 1024;
/** One pitch for this many frames. */
const EVERY = 2;

const LOWEST_HZ = 98;
/** Steps per semitone. */
const FINE = 5;
/** 98 Hz to 1050 Hz. */
const STEPS = 41 * FINE;
const TOP_HZ = 5000;
const HARMONICS = 14;
const BANDS = 10;

/** What is left of a bin that is as loud on the sides is not the singer. */
const SIDES = 1.5;

export interface VoiceLine {
  frames: number;
  /** MIDI number, 0 where nobody sings. */
  midi: Float32Array;
  /** Loudness of the harmonics alone, dB. */
  level: Float32Array;
  /** Shape of the spectrum over BANDS bands, dB around its own mean: the vowel. */
  shape: Float32Array;
}

/** Magnitudes of the middle, without what is as loud on the sides. */
class Middle {
  readonly out: Float32Array;
  readonly binHz: number;
  private readonly fft: RealFFT;
  private readonly win: Float32Array;
  private readonly buf: Float32Array;
  private readonly mid: Float32Array;
  private readonly side: Float32Array;
  private readonly left: Float32Array;
  private readonly right: Float32Array;

  constructor(left: Float32Array, right: Float32Array, size: number) {
    this.left = left;
    this.right = right;
    this.fft = new RealFFT(size);
    this.win = hann(size);
    this.buf = new Float32Array(size);
    this.mid = new Float32Array(this.fft.bins);
    this.side = new Float32Array(this.fft.bins);
    this.out = new Float32Array(this.fft.bins);
    this.binHz = ANALYSIS_RATE / size;
  }

  /** Centred on sample `at`. */
  read(at: number): Float32Array {
    const { left, right, win, buf, fft, mid, side, out } = this;
    const from = at - win.length / 2, n = win.length;
    for (let k = 0; k < n; k++) {
      const i = from + k;
      buf[k] = i >= 0 && i < left.length ? (left[i] + right[i]) * win[k] : 0;
    }
    fft.power(buf, mid);
    for (let k = 0; k < n; k++) {
      const i = from + k;
      buf[k] = i >= 0 && i < left.length ? (left[i] - right[i]) * win[k] : 0;
    }
    fft.power(buf, side);
    for (let k = 0; k < out.length; k++) out[k] = Math.max(0, Math.sqrt(mid[k]) - SIDES * Math.sqrt(side[k]));
    return out;
  }
}

const hzOf = (step: number) => LOWEST_HZ * 2 ** (step / (12 * FINE));
const midiOf = (step: number) => 69 + 12 * Math.log2(hzOf(step) / 440);
const between = (x: Float32Array, at: number) => {
  const i = Math.floor(at);
  return i + 1 < x.length ? x[i] + (x[i + 1] - x[i]) * (at - i) : 0;
};

/** Bass and drums are loudest below the formants, where a voice says little. */
const weightAt = (hz: number) => clamp((hz - 150) / 350, 0, 1) * (hz < 3500 ? 1 : 1 - (0.5 * (hz - 3500)) / 1500);

export function followVoice(left: Float32Array, right: Float32Array, onProgress?: (ratio: number) => void): VoiceLine {
  const frames = Math.floor(left.length / HOP) + 1;
  const count = Math.ceil(frames / EVERY);
  const path = pitchLine(left, right, count, (r) => onProgress?.(r * 0.6));

  const middle = new Middle(left, right, VOICE_WINDOW);
  const midi = new Float32Array(frames), level = new Float32Array(frames).fill(-120);
  const shape = new Float32Array(frames * BANDS);
  const edges = Array.from({ length: BANDS }, (_, b) => 250 * (4200 / 250) ** (b / (BANDS - 1)));
  const db = new Float32Array(HARMONICS * 3);
  for (let i = 0; i < frames; i++) {
    const near = Math.min(count - 1, Math.round(i / EVERY)), pitch = path[near];
    if (pitch === 0) continue;
    midi[i] = pitch;
    const hz = 440 * 2 ** ((pitch - 69) / 12);
    const spectrum = middle.read(i * HOP);
    const at = hz / middle.binHz, top = Math.min(db.length, Math.floor(TOP_HZ / hz));
    let energy = 0;
    for (let h = 1; h <= top; h++) {
      // Noise fills the room between two harmonics as well; a voice does not.
      const floor = (between(spectrum, (h - 0.5) * at) + between(spectrum, (h + 0.5) * at)) / 2;
      const peak = Math.max(between(spectrum, h * at), between(spectrum, h * at - 0.7), between(spectrum, h * at + 0.7));
      const v = Math.max(0, peak - floor);
      if (h * at * middle.binHz > 200) energy += v * v;
      db[h - 1] = 20 * Math.log10(v + 1e-3);
    }
    level[i] = 10 * Math.log10(energy + 1e-6);
    let mean = 0;
    for (let b = 0; b < BANDS; b++) {
      const h = clamp(edges[b] / hz - 1, 0, top - 1), k = Math.min(top - 2, Math.floor(h));
      const v = Math.max(level[i] - 26, k < 0 ? db[0] : db[k] + (db[k + 1] - db[k]) * (h - k));
      shape[i * BANDS + b] = v;
      mean += v / BANDS;
    }
    for (let b = 0; b < BANDS; b++) shape[i * BANDS + b] -= mean;
    if (onProgress && (i & 4095) === 0) onProgress(0.6 + (0.4 * i) / frames);
  }
  return { frames, midi, level, shape };
}

/** The line of pitch that explains most of the middle with the fewest jumps (Viterbi), as MIDI numbers; 0 where there is none. */
function pitchLine(left: Float32Array, right: Float32Array, count: number, onProgress: (ratio: number) => void): Float32Array {
  const middle = new Middle(left, right, PITCH_WINDOW);
  const top = Math.floor(TOP_HZ / middle.binHz);
  const weights = Float32Array.from({ length: top + 2 }, (_, k) => weightAt(k * middle.binHz));
  const a = new Float32Array(top + 2);
  const salience = new Float32Array(count * STEPS);
  for (let i = 0; i < count; i++) {
    const spectrum = middle.read(i * HOP * EVERY);
    // Compressed, so that one loud formant does not decide alone.
    for (let k = 0; k < a.length; k++) a[k] = Math.sqrt(spectrum[k] * weights[k]);
    for (let s = 0; s < STEPS; s++) {
      const at = hzOf(s) / middle.binHz;
      let v = 0, w = 1;
      for (let h = 1; h <= HARMONICS && (h + 0.5) * at < top; h++, w *= 0.86) {
        v += w * (between(a, h * at) - 0.5 * (between(a, (h - 0.5) * at) + between(a, (h + 0.5) * at)));
      }
      salience[i * STEPS + s] = Math.max(0, v);
    }
    if ((i & 1023) === 0) onProgress((i / count) * 0.9);
  }

  // What a clear voice reaches in this song.
  const tops = new Float32Array(count);
  for (let i = 0; i < count; i++) for (let s = 0; s < STEPS; s++) tops[i] = Math.max(tops[i], salience[i * STEPS + s]);
  const ref = percentile(tops, 0.9) || 1;
  const step = trace(salience, count, ref);
  // The long window sees a voice late when it starts; how loud it is there shows when it really did.
  for (let i = 1; i < count; i++) {
    if (step[i] < 0 || step[i - 1] >= 0) continue;
    for (let k = i - 1; k >= Math.max(0, i - 5) && step[k] < 0; k--) step[k] = step[i];
  }
  return Float32Array.from(step, (s, i) => {
    if (s < 0) return 0;
    // Between two steps, by the parabola through the peak.
    const at = i * STEPS + s, v = salience[at], l = s > 0 ? salience[at - 1] : v, r = s + 1 < STEPS ? salience[at + 1] : v;
    const curve = l - 2 * v + r;
    return midiOf(s + (curve < 0 ? clamp((0.5 * (l - r)) / curve, -0.5, 0.5) : 0));
  });
}

/** Score of a frame without a voice: below this share of a clear voice, silence is the better answer. */
const NOBODY = 0.34;
/** Price of a change by one semitone, of any jump, and of starting or ending. */
const SLIDE = 0.06, JUMP = 0.5, TURN = 0.55;

function trace(salience: Float32Array, count: number, ref: number): Int16Array {
  const none = STEPS, from = new Int16Array(count * (STEPS + 1));
  let score = new Float32Array(STEPS + 1), next = new Float32Array(STEPS + 1);
  const REACH = 2 * FINE;
  for (let i = 0; i < count; i++) {
    let best = 0;
    for (let s = 1; s < STEPS; s++) if (score[s] > score[best]) best = s;
    for (let s = 0; s < STEPS; s++) {
      let v = score[best] - JUMP, at = best;
      for (let q = Math.max(0, s - REACH); q <= Math.min(STEPS - 1, s + REACH); q++) {
        const w = score[q] - (SLIDE * Math.abs(q - s)) / FINE;
        if (w > v) { v = w; at = q; }
      }
      if (score[none] - TURN > v) { v = score[none] - TURN; at = none; }
      next[s] = v + Math.min(1.5, salience[i * STEPS + s] / ref);
      from[i * (STEPS + 1) + s] = at;
    }
    const end = score[best] - TURN;
    next[none] = Math.max(score[none], end) + NOBODY;
    from[i * (STEPS + 1) + none] = end > score[none] ? best : none;
    [score, next] = [next, score];
  }
  const out = new Int16Array(count);
  let s = 0;
  for (let q = 1; q <= STEPS; q++) if (score[q] > score[s]) s = q;
  for (let i = count - 1; i >= 0; i--) {
    out[i] = s === none ? -1 : s;
    s = from[i * (STEPS + 1) + s];
  }
  return out;
}

export interface Sung {
  /** Seconds. */
  time: number;
  /** About 1 for a clear syllable. */
  strength: number;
  midi: number;
  /** Seconds until the next syllable or the end of the breath. */
  length: number;
}

const ms = (x: number) => Math.round((x / 1000) * RATE);
/** What a syllable may change: loudness (dB), vowel (dB between the shapes) and pitch (semitones). */
const FULL_RISE = 12, FULL_SHAPE = 7, FULL_PITCH = 1.6;
const LEAST = 1;
const LEAST_GAP = 0.1;

export function syllables(v: VoiceLine): Sung[] {
  const { frames, midi, level, shape } = v;
  const loud = percentile(Array.from(level).filter((_, i) => midi[i] > 0), 0.9);
  const sung = (i: number) => i >= 0 && i < frames && midi[i] > 0 && level[i] > loud - 30;
  const near = ms(12), far = ms(52);
  const quiet = loud - 30;

  const change = new Float32Array(frames);
  const was = new Float32Array(BANDS), is = new Float32Array(BANDS);
  for (let i = 0; i < frames; i++) {
    let before = 0, after = 0, n = 0, m = 0, low = Infinity, p = 0, q = 0;
    was.fill(0);
    is.fill(0);
    for (let k = near; k <= far; k++) {
      const a = i - k, b = i + k;
      if (sung(a)) { n++; before += level[a]; p += midi[a]; for (let c = 0; c < BANDS; c++) was[c] += shape[a * BANDS + c]; low = Math.min(low, level[a]); } else low = Math.min(low, quiet);
      if (sung(b)) { m++; after += level[b]; q += midi[b]; for (let c = 0; c < BANDS; c++) is[c] += shape[b * BANDS + c]; }
    }
    const size = far - near + 1;
    if (m < size * 0.6) continue;
    after /= m;
    const rise = after - (before + (size - n) * quiet) / size;
    let value = clamp(rise / FULL_RISE, 0, 1.2);
    if (n > size * 0.5) {
      let d = 0;
      for (let c = 0; c < BANDS; c++) d += (is[c] / m - was[c] / n) ** 2;
      value += 0.7 * clamp(Math.sqrt(d / BANDS) / FULL_SHAPE, 0, 1.2) + 0.6 * clamp(Math.abs(q / m - p / n) / FULL_PITCH, 0, 1.1);
    }
    change[i] = value;
  }

  const starts: { i: number; v: number }[] = [];
  const gap = Math.round(LEAST_GAP * RATE);
  for (let i = 1; i < frames - 1; i++) {
    const c = change[i];
    if (c < LEAST || c < change[i - 1] || c <= change[i + 1]) continue;
    const last = starts[starts.length - 1];
    if (last && i - last.i < gap) { if (c > last.v) starts[starts.length - 1] = { i, v: c }; }
    else starts.push({ i, v: c });
  }
  /** Where the voice grows, the moment it passes half of its new loudness; else the middle of the change. */
  const opening = (i: number): number => {
    let after = 0, n = 0;
    for (let k = i + near; k <= i + far; k++) if (sung(k)) { after += level[k]; n++; }
    const half = after / Math.max(1, n) - 7;
    let k = i + ms(20);
    while (k > i - ms(45) && !(level[k - 1] < half)) k--;
    return k > i - ms(45) ? Math.max(0, k) : i;
  };
  return starts.map(({ i, v: value }, n) => {
    const stop = starts[n + 1]?.i ?? frames;
    let peak = -Infinity;
    for (let k = i; k < Math.min(stop, i + ms(150)); k++) peak = Math.max(peak, level[k]);
    let end = i;
    for (let k = i; k < stop; k++) {
      if (sung(k) && level[k] > peak - 14) end = k;
      else if (k - end > ms(70)) break;
    }
    const pitch = percentile(Array.from(midi.subarray(i + near, Math.min(stop, i + ms(160)))).filter((m) => m > 0), 0.5);
    return { time: (opening(i) * HOP) / ANALYSIS_RATE, strength: clamp(0.55 + 0.5 * value, 0.5, 1.3), midi: pitch, length: (end - i) / RATE };
  });
}

/** Shortest note that shows whether its pitch lives, seconds. */
const TELLING = 0.17;
/** Semitones. A throat is never steadier than this, and an instrument with fixed notes always is. */
const STEADY = 0.045;
/** A jump inside of a note means that two sounds were taken for one. */
const BREAK = 0.9;
const AROUND = 6;
/** Share of the notes around that have to live, for a steady note and for one that lives itself. */
const ALIVE = 0.45, ITSELF = 0.3;

/**
 * Without learning, a voice is only told from other lines in the middle by how it moves: the pitch of a singer
 * sways, slides and trembles, the pitch of a keyboard or a programmed bass does not. Notes among steady ones go.
 */
export function onlySung(v: VoiceLine, notes: Sung[]): Sung[] {
  const living = notes.map(({ time, length }) => {
    const from = Math.round((time + 0.05) * RATE), to = Math.round((time + Math.min(length, 1.2) - 0.04) * RATE);
    if (length < TELLING) return -1;
    let sum = 0, squares = 0, n = 0, last = 0;
    for (let i = from; i < to; i += EVERY) {
      const m = v.midi[i];
      if (!(m > 0)) continue;
      if (last && Math.abs(m - last) > BREAK) return 0;
      last = m;
      sum += m;
      squares += m * m;
      n++;
    }
    return n > 3 && Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) > STEADY ? 1 : 0;
  });
  return notes.filter((note, n) => {
    let alive = 0, told = 0;
    notes.forEach((o, i) => {
      const far = Math.abs(o.time - note.time);
      if (far > AROUND || living[i] < 0) return;
      const w = 1 - far / (AROUND + 1);
      alive += w * living[i];
      told += w;
    });
    return told > 0 && alive / told >= (living[n] > 0 ? ITSELF : ALIVE);
  });
}
