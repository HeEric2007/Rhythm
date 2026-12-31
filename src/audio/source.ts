import type { TrackErrorCode, TrackEvent, TrackMeta } from '../types.ts';
import { titleFromFilename } from '../store/title.ts';
import { isVideoId } from '../store/youtube.ts';

export interface LoadedTrack {
  meta: TrackMeta;
  blob: Blob;
}

export class TrackError extends Error {
  readonly code: TrackErrorCode;
  constructor(code: TrackErrorCode, message: string) {
    super(message);
    this.name = 'TrackError';
    this.code = code;
  }
}

const MAX_FILE_BYTES = 200 * 1024 * 1024;
const MAX_RECONNECTS = 3;
/** Share of the download bar that belongs to the server's own download. */
const SERVER_SHARE = 0.75;

/**
 * Has the server fetch a YouTube track, then downloads it from the server.
 *
 * `onEvent` gets progress whose download ratio covers both transfers and never goes backwards,
 * then one `ready` just before the promise resolves. Failures reject with a TrackError and are not
 * sent to `onEvent`; aborting rejects with the signal's reason (an AbortError by default).
 */
export async function loadYouTube(
  id: string,
  onEvent: (e: TrackEvent) => void,
  signal?: AbortSignal,
): Promise<LoadedTrack> {
  signal?.throwIfAborted();
  if (!isVideoId(id)) throw new TrackError('bad_link', "That doesn't look like a YouTube link.");

  let shown = 0;
  const download = (ratio: number) => {
    shown = Math.max(shown, Math.min(1, ratio));
    onEvent({ type: 'progress', phase: 'download', ratio: shown });
  };

  const ready = await waitForServer(
    id,
    (e) => (e.phase === 'download' ? download(e.ratio * SERVER_SHARE) : onEvent(e)),
    signal,
  );
  const base = shown;
  const blob = await fetchBlob(ready.audioUrl, (ratio) => download(base + (1 - base) * ratio), signal);
  onEvent(ready);
  return { meta: ready.meta, blob };
}

type Progress = Extract<TrackEvent, { type: 'progress' }>;
type Ready = Extract<TrackEvent, { type: 'ready' }>;

function waitForServer(id: string, onProgress: (e: Progress) => void, signal?: AbortSignal): Promise<Ready> {
  return new Promise((resolve, reject) => {
    const events = new EventSource(`/api/tracks/${id}/events`);
    let failures = 0;

    const finish = (settle: () => void) => {
      events.close();
      signal?.removeEventListener('abort', onAbort);
      settle();
    };
    const onAbort = () => finish(() => reject(signal!.reason));
    signal?.addEventListener('abort', onAbort, { once: true });

    events.onmessage = (message: MessageEvent<string>) => {
      failures = 0;
      const event = JSON.parse(message.data) as TrackEvent;
      if (event.type === 'progress') onProgress(event);
      else if (event.type === 'ready') finish(() => resolve(event));
      else finish(() => reject(new TrackError(event.code, event.message)));
    };
    // EventSource reconnects by itself, and the server lets it join the running download again.
    events.onerror = () => {
      failures++;
      if (events.readyState === EventSource.CLOSED || failures > MAX_RECONNECTS) {
        finish(() => reject(new TrackError('failed', "Can't reach the server. Check your connection and try again.")));
      }
    };
  });
}

async function fetchBlob(url: string, onRatio: (ratio: number) => void, signal?: AbortSignal): Promise<Blob> {
  try {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length')) || 0;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let received = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (total) onRatio(received / total);
    }
    onRatio(1);
    return new Blob(chunks, { type: response.headers.get('content-type') ?? 'audio/mp4' });
  } catch {
    signal?.throwIfAborted();
    throw new TrackError('failed', 'The song stopped downloading halfway. Try again.');
  }
}

/** A local audio file. `durationMs` is 0 until the caller has decoded it. */
export async function loadFile(file: File): Promise<LoadedTrack> {
  if (file.size === 0) throw new TrackError('failed', 'That file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new TrackError('too_long', 'That file is over 200 MB. Try a shorter song.');
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new TrackError('failed', "That file can't be read. Try choosing it again.");
  }
  const { title, artist } = titleFromFilename(file.name);
  return {
    meta: { id: `file:${await fingerprint(bytes)}`, title, artist, durationMs: 0, art: null },
    blob: new Blob([bytes], { type: file.type }),
  };
}

async function fingerprint(bytes: ArrayBuffer): Promise<string> {
  // crypto.subtle only exists on https and localhost; elsewhere two FNV-1a passes are unique enough.
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (const byte of new Uint8Array(bytes)) {
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul(b ^ byte, 0x01000197);
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}
