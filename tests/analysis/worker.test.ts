import { afterEach, expect, test, vi } from 'vitest';
import type { AnalyseReply } from '../../src/analysis/worker.ts';
import { analyseInWorker } from '../../src/analysis/client.ts';
import { SR, track } from './synth.ts';

/** Runs the real worker module behind a minimal stand-in for the browser's Worker. */
class FakeWorker {
  static live = 0;
  onmessage: ((e: { data: AnalyseReply }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  private dead = false;

  constructor() {
    FakeWorker.live++;
  }

  async postMessage(data: unknown): Promise<void> {
    await Promise.resolve();
    if (this.dead) return;
    const scope = {
      onmessage: null as ((e: { data: unknown }) => void) | null,
      postMessage: (reply: AnalyseReply) => { if (!this.dead) this.onmessage?.({ data: reply }); },
    };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('../../src/analysis/worker.ts');
    if (!this.dead) scope.onmessage?.({ data });
  }

  terminate(): void {
    this.dead = true;
    FakeWorker.live--;
  }
}

afterEach(() => vi.unstubAllGlobals());

test('returns a beatmap with progress and stops the worker', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const progress = vi.fn();
  const map = await analyseInWorker(track({ bpm: 120, offset: 0.2, seconds: 12 }), SR, progress);
  expect(map.bpm).toBe(120);
  expect(progress).toHaveBeenLastCalledWith('charting', 1);
  expect(FakeWorker.live).toBe(0);
});

test('passes no_beat on', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  await expect(analyseInWorker(new Float32Array(SR), SR)).rejects.toThrow('no_beat');
  expect(FakeWorker.live).toBe(0);
});

test('can be aborted before and during the analysis', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const audio = () => track({ bpm: 120, offset: 0.2, seconds: 6 });
  await expect(analyseInWorker(audio(), SR, undefined, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  const control = new AbortController();
  const pending = analyseInWorker(audio(), SR, undefined, control.signal);
  control.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(FakeWorker.live).toBe(0);
});
