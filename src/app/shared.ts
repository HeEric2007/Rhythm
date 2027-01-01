import { loadFile, loadYouTube } from '../audio/source.ts';
import { variantId, type SharedChart } from '../store/chart-file.ts';
import { getTrack, listTracks, saveTrack } from '../store/library.ts';
import { baseId } from '../store/track-id.ts';
import { getTune, setTune } from '../store/tunes.ts';
import { time } from '../ui/dom.ts';
import { ON_SITE } from './platform.ts';
import { decode, demoBeatmap, loadSong, type LoadProgress, type Song } from './song.ts';

/** The chart is fine, but only the player can say where the music is. */
export class NeedsAudio extends Error {}

/** More than this between two recordings is more than padding. */
const SAME_LENGTH_MS = 1500;

interface Audio {
  /** Empty for the demo song. */
  blob: Blob;
  buffer: AudioBuffer;
  art: string | null;
  exact: boolean;
}

/**
 * Opens a chart from someone else as a song of its own (see track-id.ts). The player's chart of the same song stays
 * as it is; only when both are the same is there nothing to add.
 */
export async function openShared(chart: SharedChart, file: File | null, onProgress: LoadProgress, signal: AbortSignal): Promise<Song> {
  onProgress('find', null);
  const song = chart.meta.id;
  const own = song === 'demo' ? { beatmap: await demoBeatmap() } : await getTrack(song);
  if (own && variantId({ ...chart, beatmap: own.beatmap }) === variantId(chart) && !chart.tune) {
    return { ...(await loadSong(song === 'demo' ? { kind: 'demo' } : { kind: 'saved', id: song }, onProgress, signal)), notice: 'This is the same chart as your own.' };
  }

  const id = variantId(chart);
  if (await getTrack(id)) return loadSong({ kind: 'saved', id }, onProgress, signal);

  const { blob, buffer, art, exact } = await findAudio(song, file, onProgress, signal);
  signal.throwIfAborted();
  const length = buffer.duration * 1000;
  if (Math.abs(length - chart.meta.durationMs) > SAME_LENGTH_MS) {
    throw new NeedsAudio(`That recording is ${time(length)} long, and the chart is made for one of ${time(chart.meta.durationMs)}. Choose the same version of the song.`);
  }
  const meta = { ...chart.meta, id, durationMs: length, art };
  const beatmap = { ...chart.beatmap, durationMs: length };
  await saveTrack({ meta, blob, beatmap });
  if (!getTune(id)) setTune(id, chart.tune);
  return {
    meta, buffer, beatmap,
    notice: exact ? undefined : 'This is another copy of the song than the chart was made for. If the notes feel early or late, try the original one.',
  };
}

async function findAudio(song: string, file: File | null, onProgress: LoadProgress, signal: AbortSignal): Promise<Audio> {
  if (song === 'demo') return { blob: new Blob(), buffer: (await loadSong({ kind: 'demo' }, onProgress, signal)).buffer, art: null, exact: true };
  if (file) {
    const { meta, blob } = await loadFile(file);
    return { blob, buffer: await decode(blob), art: null, exact: meta.id === song };
  }
  // Any chart of this song has its audio.
  const entry = (await listTracks()).find((t) => baseId(t.meta.id) === song);
  const saved = entry && (await getTrack(entry.meta.id));
  if (saved) return { blob: saved.blob, buffer: await decode(saved.blob), art: saved.meta.art, exact: true };
  if (ON_SITE || !song.startsWith('yt:')) throw new NeedsAudio();
  const { meta, blob } = await loadYouTube(
    song.slice(3),
    (e) => {
      if (e.type === 'progress') onProgress(e.phase === 'lookup' ? 'find' : 'download', e.phase === 'lookup' ? null : e.ratio);
    },
    signal,
  );
  return { blob, buffer: await decode(blob), art: meta.art, exact: true };
}
