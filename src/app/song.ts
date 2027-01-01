import { analyseInWorker, followInWorker } from '../analysis/client.ts';
import { FOLLOW_VERSION } from '../analysis/follow.ts';
import { BEATMAP_VERSION } from '../analysis/index.ts';
import { AudioEngine } from '../audio/engine.ts';
import { loadFile, loadYouTube } from '../audio/source.ts';
import { getFile, putFile } from '../store/files.ts';
import { getTrack, saveTrack, touchTrack, updateBeatmap } from '../store/library.ts';
import { baseId, isShared } from '../store/track-id.ts';
import { getTune, setTune } from '../store/tunes.ts';
import type { Beatmap, Follow, TrackMeta } from '../types.ts';

export const engine = new AudioEngine();

export interface Song {
  meta: TrackMeta;
  buffer: AudioBuffer;
  beatmap: Beatmap;
  /** Something to know before playing. */
  notice?: string;
}

export type Source = { kind: 'youtube'; id: string } | { kind: 'file'; file: File } | { kind: 'saved'; id: string } | { kind: 'demo' };

/** `ratio` null means the length of this step is unknown. */
export type LoadProgress = (step: LoadStep, ratio: number | null) => void;
export const LOAD_STEPS = ['find', 'download', 'listen', 'chart'] as const;
export type LoadStep = (typeof LOAD_STEPS)[number];

export const DEMO_META: TrackMeta = { id: 'demo', title: 'First Light', artist: 'Rhythm', durationMs: 0, art: null };

export async function loadSong(source: Source, onProgress: LoadProgress, signal: AbortSignal): Promise<Song> {
  const song = await findSong(source, onProgress, signal);
  const follow = getTune(song.meta.id)?.follow;
  if (!follow || hasFollowed(song, follow)) return song;
  // The player chose this chart before, but it is not there any more: the song was analysed anew, for example.
  try {
    if (await followSong(song, follow, (ratio) => onProgress('chart', ratio), signal)) return song;
  } catch (err) {
    signal.throwIfAborted();
    console.warn('The chosen chart could not be made', err);
  }
  setTune(song.meta.id, { ...getTune(song.meta.id)!, follow: undefined });
  return { ...song, notice: `The chart that follows the ${follow} could not be made again, so the notes follow everything.` };
}

/** Whether the charts for a part of the music were made, even if it turned out that there is nothing to follow. */
export function hasFollowed({ meta, beatmap }: Song, follow: Follow): boolean {
  const made = beatmap.follow?.[follow];
  // Those in a shared chart are as their sender played them.
  return !!made && (made.version === FOLLOW_VERSION || (isShared(meta.id) && !!made.charts));
}

/** Makes the charts that follow one part of the music and keeps them with the song. False = there is nothing like it in the song. */
export async function followSong({ meta, buffer, beatmap }: Song, follow: Follow, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<boolean> {
  onProgress(0);
  const channels = await engine.toAnalysisStereo(buffer);
  signal.throwIfAborted();
  const made = await followInWorker(channels, beatmap, follow, onProgress, signal);
  // In place: the screens that show this song hold on to its beatmap.
  beatmap.follow = { ...beatmap.follow, [follow]: made };
  if (meta.id === 'demo') void putFile(DEMO_FOLLOW, beatmap.follow);
  else void updateBeatmap(meta.id, beatmap);
  return !!made.charts;
}

/** The demo song is never saved, so the charts that were made for it are put away by themselves. */
const DEMO_FOLLOW = 'follow:demo';

async function findSong(source: Source, onProgress: LoadProgress, signal: AbortSignal): Promise<Song> {
  onProgress('find', null);
  if (source.kind === 'demo') return loadDemo(onProgress, signal);

  const savedId = source.kind === 'youtube' ? `yt:${source.id}` : source.kind === 'saved' ? source.id : null;
  const saved = savedId ? await getTrack(savedId) : null;
  if (saved) void touchTrack(saved.meta.id);
  if (!saved && source.kind === 'saved') throw new Error('That song is no longer saved on this device. Add it again to play it.');

  let { meta, blob } =
    saved ??
    (source.kind === 'file'
      ? await loadFile(source.file)
      : await loadYouTube(
          (source as { id: string }).id,
          (e) => {
            if (e.type === 'progress') onProgress(e.phase === 'lookup' ? 'find' : 'download', e.phase === 'lookup' ? null : e.ratio);
          },
          signal,
        ));
  signal.throwIfAborted();

  // The demo song is never saved, so a chart for it comes without audio.
  const buffer = baseId(meta.id) === 'demo' ? (await loadDemo(onProgress, signal)).buffer : await decode(blob);
  signal.throwIfAborted();
  if (saved && (saved.beatmap.version === BEATMAP_VERSION || isShared(meta.id))) return { meta, buffer, beatmap: saved.beatmap };

  const beatmap = await analyseBuffer(buffer, onProgress, signal);
  meta = { ...meta, durationMs: buffer.duration * 1000 };
  void saveTrack({ meta, blob, beatmap });
  return { meta, buffer, beatmap };
}

export async function decode(blob: Blob): Promise<AudioBuffer> {
  try {
    return await engine.decode(blob);
  } catch {
    throw new Error("This browser can't read that audio file. Try an MP3, M4A or WAV.");
  }
}

async function analyseBuffer(buffer: AudioBuffer, onProgress: LoadProgress, signal: AbortSignal): Promise<Beatmap> {
  onProgress('listen', 0);
  const mono = await engine.toAnalysisMono(buffer);
  signal.throwIfAborted();
  try {
    return await analyseInWorker(mono, 22050, (stage, ratio) => onProgress(stage === 'charting' ? 'chart' : 'listen', stage === 'tempo' ? 1 : ratio), signal);
  } catch (err) {
    if (err instanceof Error && err.message.includes('no_beat')) throw new Error("We couldn't find a beat in this one. Songs with drums or a clear pulse work best.");
    throw err;
  }
}

let demo: Promise<Song> | null = null;

function loadDemo(onProgress: LoadProgress, signal: AbortSignal): Promise<Song> {
  onProgress('listen', null);
  demo ??= renderDemoSong().catch((err) => {
    demo = null;
    throw err;
  });
  return demo.then((song) => {
    signal.throwIfAborted();
    return song;
  });
}

async function renderDemoSong(): Promise<Song> {
  const [{ left, right, sampleRate }, beatmap, follow] = await Promise.all([renderInWorker(), demoBeatmap(), getFile(DEMO_FOLLOW)]);
  beatmap.follow ??= (follow as Beatmap['follow'] | null) ?? undefined;
  const buffer = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate });
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  return { meta: { ...DEMO_META, durationMs: buffer.duration * 1000 }, buffer, beatmap };
}

function renderInWorker(): Promise<{ left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; sampleRate: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./demo.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("The demo song couldn't be made in this browser."));
    };
    worker.postMessage(44100);
  });
}

/** Charted ahead of time by scripts/demo-chart.ts, so the home screen can play it at once. */
export const demoBeatmap = async (): Promise<Beatmap> => (await import('./demo-beatmap.json')).default as unknown as Beatmap;
